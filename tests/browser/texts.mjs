// Texts shared by the browser check files.

const PARAGRAPH = "The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. " +
  "At the top he lit the great lamp, and its slow beam swept across the dark water, guiding the fishing boats safely home through the cold autumn fog.";

/** The English test narration: three paragraphs. */
export const TEST_TEXT = [PARAGRAPH, PARAGRAPH, PARAGRAPH].join("\n\n");

/** The shelf's title of TEST_TEXT: the first 40 characters, then "…". */
export const TEST_TITLE = TEST_TEXT.replace(/\s+/g, " ").slice(0, 40) + "…";
