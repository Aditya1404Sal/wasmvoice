// Thin C layer over FFmpeg's native AAC encoder (AAC-LC, mono) for site/js/audio/aac-encoder.js.
#include <stdint.h>
#include <stdlib.h>

#include <emscripten/emscripten.h>

#include "libavcodec/avcodec.h"
#include "libavutil/channel_layout.h"
#include "libavutil/frame.h"
#include "libavutil/log.h"

typedef struct AacEnc {
  AVCodecContext *ctx;
  AVFrame *frame;
  AVPacket *pkt;
  int64_t pts;
} AacEnc;

EMSCRIPTEN_KEEPALIVE void aac_close(AacEnc *e) {
  if (!e) return;
  avcodec_free_context(&e->ctx);
  av_frame_free(&e->frame);
  av_packet_free(&e->pkt);
  free(e);
}

// Returns a handle, or 0 when the encoder does not open with these settings.
EMSCRIPTEN_KEEPALIVE AacEnc *aac_open(int sample_rate, int bit_rate) {
  const AVCodec *codec = avcodec_find_encoder_by_name("aac");
  AacEnc *e = calloc(1, sizeof(*e));
  if (!codec || !e) {
    free(e);
    return 0;
  }
  av_log_set_level(AV_LOG_ERROR);
  e->ctx = avcodec_alloc_context3(codec);
  e->frame = av_frame_alloc();
  e->pkt = av_packet_alloc();
  if (!e->ctx || !e->frame || !e->pkt) goto fail;

  e->ctx->sample_fmt = AV_SAMPLE_FMT_FLTP;
  e->ctx->sample_rate = sample_rate;
  e->ctx->bit_rate = bit_rate;
  e->ctx->time_base = (AVRational){1, sample_rate};
  e->ctx->ch_layout = (AVChannelLayout)AV_CHANNEL_LAYOUT_MONO;
  if (avcodec_open2(e->ctx, codec, NULL) < 0) goto fail;

  e->frame->format = AV_SAMPLE_FMT_FLTP;
  e->frame->sample_rate = sample_rate;
  e->frame->nb_samples = e->ctx->frame_size;
  if (av_channel_layout_copy(&e->frame->ch_layout, &e->ctx->ch_layout) < 0) goto fail;
  if (av_frame_get_buffer(e->frame, 0) < 0) goto fail;
  return e;

fail:
  aac_close(e);
  return 0;
}

// The AudioSpecificConfig.
EMSCRIPTEN_KEEPALIVE const uint8_t *aac_extradata(AacEnc *e) { return e->ctx->extradata; }
EMSCRIPTEN_KEEPALIVE int aac_extradata_size(AacEnc *e) { return e->ctx->extradata_size; }

// Sends n (1 to 1024) samples; fewer than 1024 only as the last frame. Returns 0 or an AVERROR.
EMSCRIPTEN_KEEPALIVE int aac_encode(AacEnc *e, const int16_t *pcm, int n) {
  int ret = av_frame_make_writable(e->frame);
  if (ret < 0) return ret;
  float *out = (float *)e->frame->data[0];
  for (int i = 0; i < n; i++) out[i] = pcm[i] / 32768.0f;
  e->frame->nb_samples = n;
  e->frame->pts = e->pts;
  e->pts += n;
  return avcodec_send_frame(e->ctx, e->frame);
}

// Ends the input; aac_receive then gives the delayed packets and 2 at the end.
EMSCRIPTEN_KEEPALIVE int aac_flush(AacEnc *e) { return avcodec_send_frame(e->ctx, NULL); }

// 1: a packet is ready, 0: the encoder needs more input, 2: the stream has ended, < 0: an AVERROR.
EMSCRIPTEN_KEEPALIVE int aac_receive(AacEnc *e) {
  int ret = avcodec_receive_packet(e->ctx, e->pkt);
  if (ret == AVERROR(EAGAIN)) return 0;
  if (ret == AVERROR_EOF) return 2;
  return ret < 0 ? ret : 1;
}

// The packet of the last aac_receive that returned 1; valid until the next aac_receive.
EMSCRIPTEN_KEEPALIVE const uint8_t *aac_packet_data(AacEnc *e) { return e->pkt->data; }
EMSCRIPTEN_KEEPALIVE int aac_packet_size(AacEnc *e) { return e->pkt->size; }
// Samples one raw frame decodes to (1024); pkt->duration would trim the last frame instead.
EMSCRIPTEN_KEEPALIVE int aac_packet_duration(AacEnc *e) { return e->ctx->frame_size; }
