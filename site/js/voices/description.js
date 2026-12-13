// "Describe a voice" for OmniVoice: the engine takes only its own words in a description (`--instruct`), at most one
// from each category, and refuses any other word. The page builds the description from selects of those words.

/**
 * Every word the engine takes, by category: copied from audio.cpp `src/models/omnivoice/prompt_builder.cpp`,
 * `mutually_exclusive_categories()`, at commit 5c3becb (the words of `instruct_en_to_zh()` are all in it).
 * The Chinese forms and the Chinese dialects are kept for the comparison; the selects use the English words.
 */
export const ENGINE_WORDS = [
  ["male", "female", "男", "女"],
  ["child", "teenager", "young adult", "middle-aged", "elderly", "儿童", "少年", "青年", "中年", "老年"],
  ["very low pitch", "low pitch", "moderate pitch", "high pitch", "very high pitch",
    "极低音调", "低音调", "中音调", "高音调", "极高音调"],
  ["whisper", "耳语"],
  ["american accent", "british accent", "australian accent", "chinese accent", "canadian accent",
    "indian accent", "korean accent", "portuguese accent", "russian accent", "japanese accent"],
  ["河南话", "陕西话", "四川话", "贵州话", "云南话", "桂林话", "济南话", "石家庄话", "甘肃话", "宁夏话", "青岛话", "东北话"],
];

const option = (value, label) => ({ value, label });

/**
 * The selects of "Describe a voice", one for each category; `value` is the first choice (the spec's example
 * "female, young adult, moderate pitch"); an empty value adds nothing to the description.
 * @type {{ id: string, label: string, value: string, options: { value: string, label: string }[] }[]}
 */
export const DESCRIBE_CHOICES = [
  { id: "gender", label: "Gender", value: "female", options: [option("female", "Female"), option("male", "Male")] },
  {
    id: "age", label: "Age", value: "young adult",
    options: [option("child", "Child"), option("teenager", "Teenager"), option("young adult", "Young adult"),
      option("middle-aged", "Middle-aged"), option("elderly", "Elderly")],
  },
  {
    id: "pitch", label: "Pitch", value: "moderate pitch",
    options: [option("very low pitch", "Very low"), option("low pitch", "Low"), option("moderate pitch", "Moderate"),
      option("high pitch", "High"), option("very high pitch", "Very high")],
  },
  { id: "style", label: "Style", value: "", options: [option("", "Normal"), option("whisper", "Whisper")] },
  {
    id: "accent", label: "Accent", value: "",
    options: [option("", "None"), option("american accent", "American"), option("british accent", "British"),
      option("australian accent", "Australian"), option("canadian accent", "Canadian"), option("indian accent", "Indian"),
      option("chinese accent", "Chinese"), option("japanese accent", "Japanese"), option("korean accent", "Korean"),
      option("portuguese accent", "Portuguese"), option("russian accent", "Russian")],
  },
];

/**
 * @param {Record<string, string>} chosen the value of each select by its id; a missing one is its first choice
 * @returns {string} the description, for example "female, young adult, moderate pitch"
 */
export const describeVoice = (chosen) =>
  DESCRIBE_CHOICES.map((c) => chosen[c.id] ?? c.value).filter(Boolean).join(", ");
