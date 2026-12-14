// "Describe a voice" (spec 6.10): a voice made from OmniVoice's own words and a name. It copies no real person;
// the site makes no voice from a recording or a file.
import { DESCRIBE_CHOICES, describeVoice } from "../voices/description.js";
import { messageFor } from "./messages.js";

const $ = (id) => document.getElementById(id);
const DEFAULT_NAME = "My voice";

/**
 * @typedef {import("../voices/voice-store.js").Voice} Voice
 * @param {{ save: (input: { name: string, description: string }) => Promise<Voice> }} options `save` adds the voice
 *   to the voice store
 */
export function createOwnVoiceForm({ save }) {
  const pane = $("own-voice");
  const description = $("own-description");
  const name = $("own-name");
  const saveButton = $("own-save");
  const cancelButton = $("own-cancel");
  const status = $("own-status");

  /** The open form, null while it is hidden. @type {{ onDone: (voice: Voice | null) => void } | null} */
  let form = null;

  // One select for each category of OmniVoice's words (voices/description.js).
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

  const say = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle("error", error);
  };

  saveButton.onclick = async () => {
    const mine = form;
    if (!mine) return;
    // Cancel waits for the save: the voice is saved either way.
    saveButton.disabled = true;
    cancelButton.disabled = true;
    say("");
    try {
      const voice = await save({ name: name.value, description: chosenDescription() });
      if (form === mine) close(voice);
    } catch (e) {
      console.error(e);
      if (form === mine) say(messageFor(e), true);
    } finally {
      if (form === mine) saveButton.disabled = cancelButton.disabled = false;
    }
  };
  cancelButton.onclick = () => close(null);

  function hide() {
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
     * Shows the form with the first choice of each list. Save or Cancel hides it and calls `onDone` with the saved
     * voice or null.
     * @param {{ onDone: (voice: Voice | null) => void }} options
     */
    open({ onDone }) {
      hide();
      form = { onDone };
      for (const { choice, select } of selects) select.value = choice.value;
      description.textContent = chosenDescription();
      name.value = DEFAULT_NAME;
      saveButton.disabled = cancelButton.disabled = false;
      say("");
      pane.hidden = false;
    },
    hide,
  };
}
