// An entry's voices (built in and the person's own) and the files and arguments of a run with one of them.
import { voicesFor, engineArgs } from "../catalogue/catalogue.js";
import { VoiceError } from "./voice-store.js";

const OWN = "own:";
const OWN_NAME = "voice";

export const isOwnVoice = (voiceId) => typeof voiceId === "string" && voiceId.startsWith(OWN);
export const ownVoiceId = (voiceId) => voiceId.slice(OWN.length);

/**
 * True when a clip voice needs the clip's words for this entry: OmniVoice clones from the clip and its words, and
 * refuses a clip without them (prompt_builder.cpp:805-808 at 5c3becb); PocketTTS makes a voice file from the clip alone.
 */
export const clipNeedsWords = (entry) => entry.family !== "pocket_tts";

const MISFIT = {
  model: "This model cannot use this voice.",
  words: "OmniVoice needs the words of the clip.",
};

/**
 * Why the entry cannot speak with the voice: "model" (the model takes no voice of this kind), "words" (a clip
 * without its words, for OmniVoice), else null.
 * @param {any} entry @param {{ kind: string, transcript?: string }} voice @returns {"model" | "words" | null}
 */
function misfit(entry, voice) {
  const fits = voice.kind === "clip" ? !!entry.features?.clone : voice.kind === "description" && !!entry.features?.design;
  if (!fits) return "model";
  return voice.kind === "clip" && clipNeedsWords(entry) && !voice.transcript ? "words" : null;
}

/**
 * @param {any} entry @param {string} language
 * @param {{ id: string, name: string, kind: "clip" | "description", transcript?: string }[]} ownVoices
 * @returns {{ builtIn: any[], own: { id: string, label: string, kind: string }[] }}
 */
export function voiceOptions(entry, language, ownVoices) {
  return {
    builtIn: voicesFor(entry, language),
    own: ownVoices.filter((v) => misfit(entry, v) === null).map((v) => ({ id: OWN + v.id, label: v.name, kind: v.kind })),
  };
}

/**
 * The files to mount and the engine arguments for a voice. A PocketTTS voice file is made once for each entry
 * (`prepare` runs the engine) and kept in the voice store.
 * @param {{ entry: any, language: string, voiceId: string, files: { mount: string, blob: Blob }[], voiceStore?: any,
 *   prepare?: (input: { entry: any, files: any[], clip: Blob, signal?: AbortSignal }) => Promise<Uint8Array>, signal?: AbortSignal }} input
 * @returns {Promise<{ files: { mount: string, blob: Blob }[], args: string[] }>}
 */
export async function voiceRun({ entry, language, voiceId, files, voiceStore, prepare, signal }) {
  if (!isOwnVoice(voiceId)) return { files, args: engineArgs(entry, { language, voice: voiceId }) };

  const id = ownVoiceId(voiceId);
  const voice = await voiceStore?.get(id);
  if (!voice) throw new VoiceError("gone", `No such voice: ${id}`);
  const why = misfit(entry, voice);
  if (why) throw new VoiceError(why, MISFIT[why]);
  const args = engineArgs(entry, { language, voice: OWN_NAME, own: true });

  if (entry.family === "pocket_tts") {
    if (!(await voiceStore.hasState(id, entry.id))) {
      const bytes = await prepare({ entry, files, clip: await voiceStore.clipOf(id), signal });
      // saveState refuses a voice that was removed during the long run (another tab): no file is left.
      await voiceStore.saveState(id, entry.id, bytes);
    }
    const state = await voiceStore.readState(id, entry.id);
    return { files: [...files, { mount: `/${OWN_NAME}.safetensors`, blob: state }], args };
  }
  if (voice.kind === "description") return { files, args: [...args, "--instruct", voice.description] };
  return {
    files: [...files, { mount: "/ref.wav", blob: await voiceStore.clipOf(id) }],
    args: [...args, "--voice-ref", "/ref.wav", "--request-option", `reference_text=${voice.transcript}`],
  };
}

/** The real `prepare` of `voiceRun`: the clon run of a PocketTTS voice. */
export function createPrepareVoice({ runEngineSingle, engineUrlFor }) {
  return async ({ entry, files, clip, signal }) => {
    const done = await runEngineSingle({
      engineUrl: engineUrlFor(entry), env: entry.env ?? {}, signal,
      files: [...files, { mount: "/ref.wav", blob: clip }],
      args: ["--task", "clon", "--family", entry.family, "--model", "/model.gguf", "--backend", "webgpu", "--threads", "1",
        "--voice-ref", "/ref.wav", "--voice-state-out", "/voice.safetensors"],
      collect: ["/voice.safetensors"],
    });
    const file = done.files.find((f) => f.path === "/voice.safetensors");
    if (!file) throw new Error("the run gave no /voice.safetensors");
    return file.bytes;
  };
}
