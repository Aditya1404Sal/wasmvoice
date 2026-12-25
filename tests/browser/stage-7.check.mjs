// Stage 7 (Transcribe) as browser checks. The parts live in modules and run from this one file, so they share one
// Chrome.
import { helperChecks } from "./stage-7-helper.mjs";

export const checks = [...helperChecks];
