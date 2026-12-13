// Stage 3 (device test, recommendation, languages) as browser checks. Like stage 2, the parts live in modules
// and run from this one file, so they share one Chrome.
import { deviceChecks } from "./stage-3-device.mjs";

export const checks = [...deviceChecks];
