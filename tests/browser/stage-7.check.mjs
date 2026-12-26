// Stage 7 (Transcribe) as browser checks. The parts live in modules and run from this one file, so they share one
// Chrome. Each check names its module as `part`, so `--only stage-7-decode` runs one module.
import { decodeChecks } from "./stage-7-decode.mjs";
import { helperChecks } from "./stage-7-helper.mjs";
import { measureChecks } from "./stage-7-measure.mjs";
import { realChecks } from "./stage-7-real.mjs";
import { tabChecks } from "./stage-7-tab.mjs";

const part = (name, checks) => checks.map((check) => ({ ...check, part: name }));

export const checks = [
  ...part("stage-7-helper", helperChecks), ...part("stage-7-decode", decodeChecks), ...part("stage-7-tab", tabChecks),
  ...part("stage-7-measure", measureChecks), ...part("stage-7-real", realChecks),
];
