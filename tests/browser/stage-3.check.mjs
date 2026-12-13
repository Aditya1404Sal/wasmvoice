// Stage 3 (device test, recommendation, languages) as browser checks. Like stage 2, the parts live in modules
// and run from this one file, so they share one Chrome.
import { deviceChecks } from "./stage-3-device.mjs";
import { introChecks } from "./stage-3-intro.mjs";
import { voiceChecks } from "./stage-3-voices.mjs";
import { bookChecks } from "./stage-3-books.mjs";
import { languageChecks } from "./stage-3-language.mjs";

export const checks = [...introChecks, ...deviceChecks, ...voiceChecks, ...bookChecks, ...languageChecks];
