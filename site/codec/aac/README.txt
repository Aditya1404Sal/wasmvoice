aac.js and aac.wasm in this folder are FFmpeg's native AAC encoder (libavcodec and libavutil),
compiled to WebAssembly with Emscripten.

FFmpeg version: n9.1 (commit 74e4393595cf2b5857f0da925c4e0dd74ea306e5), unmodified source.
Source:         on this site: /source/ffmpeg-n9.1.tar.gz (git archive of that commit). /source/index.html lists
                every source file with its size and SHA-256.
Upstream:       https://github.com/FFmpeg/FFmpeg/tree/n9.1
Licence:        GNU Lesser General Public License, version 2.1 or later (LGPL-2.1-or-later).
                The licence text is in LICENSE.LGPL-2.1.txt next to this file.
Build:          /source/aac-build.sh on this site (with /source/aac_shim.c and /source/ffmpeg.json). It configures FFmpeg with only the aac
                encoder (no --enable-gpl, no --enable-nonfree) and links it with aac_shim.c.
