// "Add your voice" (spec 6.10): a clip recorded with the microphone or dropped, or a description (OmniVoice), a name
// and the consent tick. Without the tick the voice cannot be saved. The page asks for the microphone only on Record.
// OmniVoice needs the words of the clip; PocketTTS takes a clip without them.
import { recordClip, clipFromBytes, clipCoversText, CLIP_SECONDS } from "../voices/clip.js";
import { DESCRIBE_CHOICES, describeVoice } from "../voices/description.js";
import { readAloudFor } from "../text/samples.js";
import { messageFor } from "./messages.js";

const $ = (id) => document.getElementById(id);
const RECORD = `Record ${CLIP_SECONDS} seconds`;
const DEFAULT_NAME = "My voice";
const NEEDS_WORDS = "OmniVoice needs the words of the clip. Read the whole text before you stop, or type what the clip says.";
const NEEDS_TYPED = "OmniVoice needs the words of the clip. Type what the clip says.";
const SHORTER = "This clip is shorter than the text, so only PocketTTS can use it.";
const WAITING = "Waiting for the microphone. Allow it if the browser asks.";

/**
 * @typedef {import("../voices/voice-store.js").Voice} Voice
 * @param {{ save: (input: { name: string, kind: "clip" | "description", clipWav?: Uint8Array, transcript?: string,
 *   description?: string, consent: boolean }) => Promise<Voice> }} options `save` adds the voice to the voice store
 */
export function createOwnVoiceForm({ save }) {
  const pane = $("own-voice");
  const record = $("own-record");
  const fileInput = $("own-file");
  const drop = $("own-drop");
  const clipStatus = $("own-clip-status");
  const transcriptLine = $("own-transcript-line");
  const transcript = $("own-transcript");
  const wordsNote = $("own-words");
  const cutNote = $("own-cut");
  const description = $("own-description");
  const name = $("own-name");
  const consent = $("own-consent");
  const saveButton = $("own-save");
  const status = $("own-status");

  /**
   * The open form, null while it is hidden; a recording or a file read of an older form comes to nothing.
   * `needsWords`: the row's model needs the clip's words (OmniVoice). A clip's `words` are the text read aloud when
   * the recording holds all of it; otherwise its words are what the person types in #own-transcript.
   * @type {{ kind: "clip" | "description", needsWords: boolean, readText: string,
   *   clip: { wav: Uint8Array, recorded: boolean, words: string | null } | null,
   *   recording: AbortController | null, saving: boolean, onDone: (voice: Voice | null) => void } | null}
   */
  let form = null;

  // "Describe a voice": one select for each category of OmniVoice's words (voices/description.js).
  const selects = DESCRIBE_CHOICES.map((choice) => {
    const select = document.createElement("select");
    select.id = `own-${choice.id}`;
    select.append(...choice.options.map((o) => new Option(o.label, o.value)));
    const label = document.createElement("label");
    label.append(`${choice.label} `, select);
    $("own-describe-choices").append(label);
    return { choice, select };
  });
  const chosenDescription = () => describeVoice(Object.fromEntries(selects.map(({ choice, select }) => [choice.id, select.value])));
  for (const { select } of selects) select.onchange = () => { description.textContent = chosenDescription(); };

  const say = (line, message, error = false) => {
    line.textContent = message;
    line.classList.toggle("error", error);
  };

  /** The clip's words: the text read aloud, else what the person typed ("" for none). */
  const wordsOf = (clip) => clip.words ?? transcript.value.trim();

  /**
   * Save works only with the tick and a description, or a clip (with its words when the model needs them); never
   * while a recording or a save runs. The note says why a clip without words is not enough, or is for PocketTTS only.
   */
  function update() {
    if (!form) return;
    const { clip } = form;
    const words = clip !== null && wordsOf(clip) !== "";
    const has = form.kind === "description" || (clip !== null && (words || !form.needsWords));
    saveButton.disabled = !has || !consent.checked || form.recording !== null || form.saving;
    const note = form.needsWords ? (clip?.recorded ? NEEDS_WORDS : NEEDS_TYPED) : clip?.recorded ? SHORTER : "";
    wordsNote.textContent = form.kind === "clip" && clip !== null && !words ? note : "";
  }
  consent.onchange = update;
  transcript.oninput = update;

  /**
   * A recording that holds the whole text read aloud has those words; any other clip may get them in #own-transcript.
   * A dropped clip that was cut asks for the words of the part that is kept.
   */
  function useClip(mine, { wav, seconds, cut }, recorded) {
    const words = recorded && clipCoversText(seconds, mine.readText) ? mine.readText : null;
    mine.clip = { wav, recorded, words };
    transcriptLine.hidden = words !== null;
    cutNote.hidden = recorded || !cut;
    say(clipStatus, `Your clip is ready: ${Math.round(seconds)} seconds.`);
  }

  // Record, then Stop: a stop in the first 3 seconds still records 3 seconds (recordClip).
  record.onclick = async () => {
    const mine = form;
    if (!mine) return;
    if (mine.recording) {
      mine.recording.abort();
      record.disabled = true;
      return;
    }
    const controller = new AbortController();
    mine.recording = controller;
    mine.clip = null;
    transcriptLine.hidden = true;
    record.textContent = "Stop";
    // The countdown starts with the recording (the first tick), after the browser has given the microphone.
    say(clipStatus, WAITING);
    const countdown = (recorded) => say(clipStatus, `Recording. ${CLIP_SECONDS - recorded} seconds left.`);
    update();
    try {
      const clip = await recordClip({ seconds: CLIP_SECONDS, signal: controller.signal, onTick: (s) => form === mine && countdown(s) });
      if (form === mine) useClip(mine, clip, true);
    } catch (e) {
      if (form === mine) say(clipStatus, messageFor(e), true);
    } finally {
      mine.recording = null;
      if (form === mine) {
        record.textContent = RECORD;
        record.disabled = false;
        update();
      }
    }
  };

  async function useFile(file) {
    const mine = form;
    if (!mine || mine.recording) return;
    mine.clip = null;
    update();
    say(clipStatus, "Reading the clip.");
    try {
      const clip = await clipFromBytes(await file.arrayBuffer());
      if (form === mine) useClip(mine, clip, false);
    } catch (e) {
      if (form === mine) say(clipStatus, messageFor(e), true);
    }
    update();
  }
  $("own-choose").onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (file) useFile(file);
  };
  // While the form is shown, a file dropped anywhere on the page is never a book: the page's drop handler
  // (books-tool.js) does not get it. The drop zone takes any file; the rest of the page takes audio and ignores others.
  const carriesFiles = (event) => event.dataTransfer?.types.includes("Files") === true;
  drop.addEventListener("dragover", (event) => carriesFiles(event) && drop.classList.add("over"));
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  document.addEventListener("drop", (event) => {
    if (pane.hidden || !carriesFiles(event)) return;
    drop.classList.remove("over");
    event.preventDefault();
    event.stopPropagation();
    const [file] = event.dataTransfer.files;
    if (file && (drop.contains(event.target) || file.type.startsWith("audio/"))) useFile(file);
  }, { capture: true });

  saveButton.onclick = async () => {
    const mine = form;
    if (!mine) return;
    mine.saving = true;
    update();
    say(status, "");
    try {
      const voice = await save({
        name: name.value, kind: mine.kind, consent: consent.checked,
        ...(mine.kind === "clip"
          ? { clipWav: mine.clip.wav, transcript: wordsOf(mine.clip) }
          : { description: chosenDescription() }),
      });
      if (form === mine) close(voice);
    } catch (e) {
      console.error(e);
      if (form === mine) say(status, messageFor(e), true);
    } finally {
      mine.saving = false;
      update();
    }
  };
  $("own-cancel").onclick = () => close(null);

  /** Hides the form; a recording in work stops and its clip is dropped. */
  function hide() {
    form?.recording?.abort();
    form = null;
    pane.hidden = true;
  }

  /** @param {Voice | null} voice the saved voice, or null for Cancel */
  function close(voice) {
    const { onDone } = form;
    hide();
    onDone(voice);
  }

  return {
    /**
     * Shows the form for a clip voice (`Add your voice`) or a description voice (`Describe a voice`); the text to
     * read aloud is in `language`; with `needsWords` (OmniVoice) a clip is saved only with its words. Save or Cancel
     * hides it and calls `onDone` with the saved voice or null.
     * @param {{ language: string, kind: "clip" | "description", needsWords: boolean,
     *   onDone: (voice: Voice | null) => void }} options
     */
    open({ language, kind, needsWords, onDone }) {
      hide();
      form = { kind, needsWords, readText: readAloudFor(language), clip: null, recording: null, saving: false, onDone };
      $("own-title").textContent = kind === "clip" ? "Add your voice" : "Describe a voice";
      $("own-clip").hidden = kind !== "clip";
      $("own-describe").hidden = kind !== "description";
      $("own-read").textContent = form.readText;
      record.textContent = RECORD;
      record.disabled = false;
      transcriptLine.hidden = true;
      cutNote.hidden = true;
      transcript.value = "";
      $("own-transcript-optional").hidden = needsWords;
      for (const { choice, select } of selects) select.value = choice.value;
      description.textContent = chosenDescription();
      name.value = DEFAULT_NAME;
      consent.checked = false;
      say(clipStatus, "");
      say(status, "");
      update();
      pane.hidden = false;
    },
    hide,
  };
}
