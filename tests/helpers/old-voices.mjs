// A voice made from a recording, as an older version of the site stored it in voices/<id>/: meta.json, clip.wav and
// a PocketTTS voice file with its marker. The site no longer makes such voices; it only lists and removes them.

/** @param {string} id @returns {{ id: string, name: string, kind: "clip", transcript: string, clipSeconds: number, createdAt: string }} */
export const oldClipMeta = (id, name = "Recorded") =>
  ({ id, name, kind: "clip", transcript: "Hello there.", clipSeconds: 4, createdAt: "2026-12-13T10:00:00.000Z" });

/** Writes the files of an old clip voice into `storage`; answers its meta. */
export async function writeOldClipVoice(storage, id, name) {
  const meta = oldClipMeta(id, name);
  await storage.append(`voices/${id}/clip.wav`, new Uint8Array(1000));
  await storage.append(`voices/${id}/state-pocket-tts-en-q8.safetensors`, new Uint8Array(3000));
  await storage.writeJson(`voices/${id}/state-pocket-tts-en-q8.json`, { bytes: 3000 });
  await storage.writeJson(`voices/${id}/meta.json`, meta);
  return meta;
}
