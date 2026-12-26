// Thin C layer over FFmpeg's demuxers, audio decoders and swresample for site/js/transcribe/decode-worker.js:
// one input at a time, read through the page's readInput(ptr, size, pos), out as mono 16-bit PCM in pieces.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include <emscripten/emscripten.h>

#include "libavcodec/avcodec.h"
#include "libavformat/avformat.h"
#include "libavutil/channel_layout.h"
#include "libavutil/log.h"
#include "libswresample/swresample.h"

#define IO_BUFFER 65536

enum { OPEN_OK = 0, UNREADABLE = 1, NO_AUDIO = 2 };

// Copies up to size bytes at pos of the input to buf; returns the count, 0 at the end, -1 on a read error.
EM_JS(int, js_read, (uint8_t *buf, int size, double pos), { return Module["readInput"](buf, size, pos); });

static struct {
  AVFormatContext *fmt;
  AVIOContext *io;
  AVCodecContext *dec;
  SwrContext *swr;
  AVPacket *pkt;
  AVFrame *frame;
  int stream, rate, piece, ended, read_failed;
  int64_t pos, size;
  // The input the resampler is set up for.
  int in_format, in_rate, in_channels;
  int16_t *out;
  int out_len, out_cap, handed;
} d;

static int read_cb(void *opaque, uint8_t *buf, int size) {
  (void)opaque;
  int n = js_read(buf, size, (double)d.pos);
  if (n < 0) {
    d.read_failed = 1;
    return AVERROR(EIO);
  }
  if (n == 0) return AVERROR_EOF;
  d.pos += n;
  return n;
}

static int64_t seek_cb(void *opaque, int64_t offset, int whence) {
  (void)opaque;
  if (whence & AVSEEK_SIZE) return d.size;
  int64_t to;
  switch (whence & ~AVSEEK_FORCE) {
    case SEEK_SET: to = offset; break;
    case SEEK_CUR: to = d.pos + offset; break;
    case SEEK_END: to = d.size + offset; break;
    default: return AVERROR(EINVAL);
  }
  if (to < 0 || to > d.size) return AVERROR(EINVAL);
  d.pos = to;
  return to;
}

EMSCRIPTEN_KEEPALIVE void decode_close(void) {
  avcodec_free_context(&d.dec);
  swr_free(&d.swr);
  av_packet_free(&d.pkt);
  av_frame_free(&d.frame);
  avformat_close_input(&d.fmt);
  if (d.io) av_freep(&d.io->buffer);
  avio_context_free(&d.io);
  free(d.out);
  memset(&d, 0, sizeof(d));
}

// Opens an input of size bytes for mono output at rate. Returns OPEN_OK, UNREADABLE or NO_AUDIO.
EMSCRIPTEN_KEEPALIVE int decode_open(double size, int rate) {
  decode_close();
  av_log_set_level(AV_LOG_ERROR);
  d.size = (int64_t)size;
  d.rate = rate;
  d.piece = 10 * rate;
  uint8_t *buffer = av_malloc(IO_BUFFER);
  if (!buffer) return UNREADABLE;
  d.io = avio_alloc_context(buffer, IO_BUFFER, 0, NULL, read_cb, NULL, seek_cb);
  d.fmt = avformat_alloc_context();
  if (!d.io || !d.fmt) {
    if (!d.io) av_free(buffer);
    decode_close();
    return UNREADABLE;
  }
  d.fmt->pb = d.io;
  d.fmt->flags |= AVFMT_FLAG_CUSTOM_IO;
  // avformat_open_input frees the context when it fails.
  if (avformat_open_input(&d.fmt, NULL, NULL, NULL) < 0 || avformat_find_stream_info(d.fmt, NULL) < 0) {
    decode_close();
    return UNREADABLE;
  }
  const AVCodec *codec = NULL;
  d.stream = av_find_best_stream(d.fmt, AVMEDIA_TYPE_AUDIO, -1, -1, &codec, 0);
  if (d.stream < 0) {
    int code = d.stream == AVERROR_STREAM_NOT_FOUND ? NO_AUDIO : UNREADABLE;
    decode_close();
    return code;
  }
  for (unsigned i = 0; i < d.fmt->nb_streams; i++)
    if ((int)i != d.stream) d.fmt->streams[i]->discard = AVDISCARD_ALL;
  d.dec = avcodec_alloc_context3(codec);
  d.pkt = av_packet_alloc();
  d.frame = av_frame_alloc();
  if (!d.dec || !d.pkt || !d.frame ||
      avcodec_parameters_to_context(d.dec, d.fmt->streams[d.stream]->codecpar) < 0 ||
      avcodec_open2(d.dec, codec, NULL) < 0) {
    decode_close();
    return UNREADABLE;
  }
  return OPEN_OK;
}

static int reserve(int more) {
  if (d.out_len + more <= d.out_cap) return 0;
  int cap = d.out_cap ? d.out_cap : d.piece + 8192;
  while (cap < d.out_len + more) cap *= 2;
  int16_t *grown = realloc(d.out, (size_t)cap * sizeof(int16_t));
  if (!grown) return AVERROR(ENOMEM);
  d.out = grown;
  d.out_cap = cap;
  return 0;
}

// Resamples in (or, with NULL, the resampler's delayed samples) to the end of the output.
static int convert(const AVFrame *in) {
  int count = in ? in->nb_samples : 0;
  int max = swr_get_out_samples(d.swr, count);
  if (max < 0) return max;
  int ret = reserve(max);
  if (ret < 0) return ret;
  uint8_t *dst = (uint8_t *)(d.out + d.out_len);
  int n = swr_convert(d.swr, &dst, max, in ? (const uint8_t **)in->extended_data : NULL, count);
  if (n < 0) return n;
  d.out_len += n;
  return 0;
}

// Sets up the resampler for this frame's format; a change mid-stream first drains the old one.
static int setup_swr(const AVFrame *f) {
  if (d.swr && f->format == d.in_format && f->sample_rate == d.in_rate && f->ch_layout.nb_channels == d.in_channels)
    return 0;
  if (d.swr) {
    int ret = convert(NULL);
    if (ret < 0) return ret;
    swr_free(&d.swr);
  }
  AVChannelLayout in = {0}, mono = AV_CHANNEL_LAYOUT_MONO;
  int ret = f->ch_layout.order == AV_CHANNEL_ORDER_UNSPEC
    ? (av_channel_layout_default(&in, f->ch_layout.nb_channels), 0)
    : av_channel_layout_copy(&in, &f->ch_layout);
  if (ret >= 0) ret = swr_alloc_set_opts2(&d.swr, &mono, AV_SAMPLE_FMT_S16, d.rate, &in, f->format, f->sample_rate, 0, NULL);
  av_channel_layout_uninit(&in);
  if (ret >= 0) ret = swr_init(d.swr);
  if (ret < 0) return ret;
  d.in_format = f->format;
  d.in_rate = f->sample_rate;
  d.in_channels = f->ch_layout.nb_channels;
  return 0;
}

// Takes every frame the decoder has ready. A broken frame is skipped, as the ffmpeg tool does.
static int receive_frames(void) {
  for (;;) {
    int ret = avcodec_receive_frame(d.dec, d.frame);
    if (ret == AVERROR(EAGAIN) || ret == AVERROR_EOF) return 0;
    if (ret == AVERROR(ENOMEM)) return ret;
    if (ret < 0) return 0;
    ret = setup_swr(d.frame);
    if (ret >= 0) ret = convert(d.frame);
    av_frame_unref(d.frame);
    if (ret < 0) return ret;
  }
}

// Reads one packet and decodes it; at the end of the input it drains the decoder and the resampler.
static int step(void) {
  int ret = av_read_frame(d.fmt, d.pkt);
  if (ret < 0) {
    // A damaged or cut file ends where it can no longer be read; only a failed read of the Blob is an error.
    if (d.read_failed) return AVERROR(EIO);
    avcodec_send_packet(d.dec, NULL);
    ret = receive_frames();
    if (ret >= 0 && d.swr) ret = convert(NULL);
    d.ended = 1;
    return ret;
  }
  if (d.pkt->stream_index == d.stream) {
    ret = avcodec_send_packet(d.dec, d.pkt);
    // A packet the decoder refuses is skipped; its frames are lost.
    ret = ret == AVERROR(ENOMEM) ? ret : receive_frames();
  } else {
    ret = 0;
  }
  av_packet_unref(d.pkt);
  return ret;
}

// Decodes the next piece: returns its sample count (at most 10 s), 0 when the input has ended, or < 0 on an error.
// The piece is at decode_out() until the next call.
EMSCRIPTEN_KEEPALIVE int decode_pull(void) {
  if (d.handed) {
    memmove(d.out, d.out + d.handed, (size_t)(d.out_len - d.handed) * sizeof(int16_t));
    d.out_len -= d.handed;
    d.handed = 0;
  }
  while (d.out_len < d.piece && !d.ended) {
    int ret = step();
    if (ret < 0) return ret;
  }
  d.handed = d.out_len < d.piece ? d.out_len : d.piece;
  return d.handed;
}

EMSCRIPTEN_KEEPALIVE const int16_t *decode_out(void) { return d.out; }
