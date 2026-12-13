// "Add your voice" (spec 6.10): a clip recorded with the microphone or dropped, or a description (OmniVoice), a name
// and the consent tick. Without the tick the voice cannot be saved. The page asks for the microphone only on Record.
import { recordClip, clipFromBytes, CLIP_SECONDS } from "../voices/clip.js";
import { readAloudFor } from "../text/samples.js";
import { messageFor } from "./messages.js";

const $ = (id) => document.getElementById(id);
const RECORD = `Record ${CLIP_SECONDS} seconds`;
const DEFAULT_NAME = "My voice";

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
  const description = $("own-description");
  const name = $("own-name");
  const consent = $("own-consent");
  const saveButton = $("own-save");
  const status = $("own-status");

  /**
   * The open form, null while it is hidden; a recording or a file read of an older form comes to nothing.
   * @type {{ kind: "clip" | "description", readText: string, clip: { wav: Uint8Array, recorded: boolean } | null,
   *   recording: AbortController | null, saving: boolean, onDone: (voice: Voice | null) => void } | null}
   */
  let form = null;

  const say = (line, message, error = false) => {
    line.textContent = message;
    line.classList.toggle("error", error);
  };

  /** Save works only with a clip (or a description) and the tick, and not while a recording or a save runs. */
  function update() {
    if (!form) return;
    const has = form.kind === "clip" ? form.clip !== null : description.value.trim() !== "";
    saveButton.disabled = !has || !consent.checked || form.recording !== null || form.saving;
  }
  consent.onchange = update;
  description.oninput = update;

  /** A recorded clip says the text to read aloud; a dropped clip may get its words in #own-transcript. */
  function useClip(mine, { wav, seconds }, recorded) {
    mine.clip = { wav, recorded };
    transcriptLine.hidden = recorded;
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
    const countdown = (recorded) => say(clipStatus, `Recording. ${CLIP_SECONDS - recorded} seconds left.`);
    countdown(0);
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
  // A clip dropped here is not a book: the page's drop handler (books-tool.js) does not get it.
  const carriesFiles = (event) => event.dataTransfer?.types.includes("Files") === true;
  drop.addEventListener("dragover", (event) => carriesFiles(event) && drop.classList.add("over"));
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (event) => {
    drop.classList.remove("over");
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const [file] = event.dataTransfer.files;
    if (file) useFile(file);
  });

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
          ? { clipWav: mine.clip.wav, transcript: mine.clip.recorded ? mine.readText : transcript.value }
          : { description: description.value }),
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
     * read aloud is in `language`. Save or Cancel hides it and calls `onDone` with the saved voice or null.
     * @param {{ language: string, kind: "clip" | "description", onDone: (voice: Voice | null) => void }} options
     */
    open({ language, kind, onDone }) {
      hide();
      form = { kind, readText: readAloudFor(language), clip: null, recording: null, saving: false, onDone };
      $("own-title").textContent = kind === "clip" ? "Add your voice" : "Describe a voice";
      $("own-clip").hidden = kind !== "clip";
      $("own-describe").hidden = kind !== "description";
      $("own-read").textContent = form.readText;
      record.textContent = RECORD;
      record.disabled = false;
      transcriptLine.hidden = true;
      transcript.value = "";
      description.value = "";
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
