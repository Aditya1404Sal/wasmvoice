// Ready voice clips: the manifest at /clips/clips.json lists the clip of each model, language and voice.
import { primary, voicesFor } from "../catalogue/catalogue.js";

export const CLIPS_URL = "/clips/clips.json";
/** OmniVoice has no clips: its voice comes from the description. */
export const CLIP_SKIP_FAMILIES = new Set(["omnivoice"]);

export const clipPath = (modelId, language, voiceId) => `/clips/${modelId}/${primary(language)}/${voiceId}.m4a`;

/** @returns {{ modelId: string, language: string, voiceId: string }[]} the clips to make, sorted */
export function clipList(catalogue) {
  const list = [];
  for (const entry of catalogue.models) {
    if (CLIP_SKIP_FAMILIES.has(entry.family)) continue;
    for (const language of Object.keys(entry.languages)) {
      for (const voice of voicesFor(entry, language)) list.push({ modelId: entry.id, language, voiceId: voice.id });
    }
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return list.sort((a, b) => cmp(a.modelId, b.modelId) || cmp(a.language, b.language) || cmp(a.voiceId, b.voiceId));
}

const EMPTY = { urlFor: () => null };

/** @returns {{ urlFor: (modelId: string, language: string, voiceId: string) => string | null }} */
export function parseClips(json) {
  if (json?.version !== 1 || typeof json.clips !== "object" || json.clips === null) return EMPTY;
  return {
    urlFor: (modelId, language, voiceId) =>
      (json.clips[modelId]?.[primary(language)]?.[voiceId] ? clipPath(modelId, language, voiceId) : null),
  };
}

export async function loadClips(fetchFn = fetch) {
  try {
    const response = await fetchFn(CLIPS_URL);
    if (!response.ok) throw new Error(`clips: ${response.status}`);
    return parseClips(await response.json());
  } catch (e) {
    console.warn("The ready clips are not available.", e);
    return EMPTY;
  }
}
