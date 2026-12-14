// An entry's voices (built in and the person's own) and the files and arguments of a run with one of them.
import { voicesFor, engineArgs } from "../catalogue/catalogue.js";
import { VoiceError } from "./voice-store.js";

const OWN = "own:";
const OWN_NAME = "voice";

export const isOwnVoice = (voiceId) => typeof voiceId === "string" && voiceId.startsWith(OWN);
export const ownVoiceId = (voiceId) => voiceId.slice(OWN.length);

/** A voice described in words; a voice made from a recording (kind "clip") is never spoken with. */
const isDescribed = (voice) => voice?.kind === "description";

/** True for a model that speaks with a described voice (OmniVoice). */
export const takesDescription = (entry) => entry.features?.design === true;

/**
 * @param {any} entry @param {string} language
 * @param {{ id: string, name: string, kind: "clip" | "description" }[]} ownVoices
 * @returns {{ builtIn: any[], own: { id: string, label: string, kind: string }[] }} `own`: the described voices,
 *   for a model that takes a description (OmniVoice)
 */
export function voiceOptions(entry, language, ownVoices) {
  const own = takesDescription(entry) ? ownVoices.filter(isDescribed) : [];
  return {
    builtIn: voicesFor(entry, language),
    own: own.map((v) => ({ id: OWN + v.id, label: v.name, kind: v.kind })),
  };
}

/**
 * The files to mount and the engine arguments for a voice. A voice made from a recording is "gone", as a removed one.
 * @param {{ entry: any, language: string, voiceId: string, files: { mount: string, blob: Blob }[], voiceStore?: any }} input
 * @returns {Promise<{ files: { mount: string, blob: Blob }[], args: string[] }>}
 */
export async function voiceRun({ entry, language, voiceId, files, voiceStore }) {
  if (!isOwnVoice(voiceId)) return { files, args: engineArgs(entry, { language, voice: voiceId }) };

  const id = ownVoiceId(voiceId);
  const voice = await voiceStore?.get(id);
  if (!isDescribed(voice)) throw new VoiceError("gone", `No such voice: ${id}`);
  if (!takesDescription(entry)) throw new VoiceError("model", "This model cannot use this voice.");
  return { files, args: [...engineArgs(entry, { language, voice: OWN_NAME, own: true }), "--instruct", voice.description] };
}
