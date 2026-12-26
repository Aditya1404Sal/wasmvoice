// The build files the deploy folder serves under /source/. The notices page links to these served paths.
export const SOURCE_FILES = [
  { from: "engine/build.sh", as: "source/build.sh" },
  { from: "engine/families.json", as: "source/families.json" },
  { from: "engine/aac/build.sh", as: "source/aac-build.sh" },
  { from: "engine/aac/aac_shim.c", as: "source/aac_shim.c" },
  { from: "engine/aac/ffmpeg.json", as: "source/ffmpeg.json" },
  { from: "engine/decode/build.sh", as: "source/decode-build.sh" },
  { from: "engine/decode/decode_shim.c", as: "source/decode_shim.c" },
];
// The page that lists every file under /source/: these build files and the upstream source archives
// (deploy/source-archives.mjs), each with its size and SHA-256. stage-site writes it.
export const SOURCE_INDEX = "source/index.html";
