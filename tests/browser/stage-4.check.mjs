// Stage 4 (a person's own voice, described in words) as browser checks. Like stages 2 and 3, the parts live in
// modules and run from this one file, so they share one Chrome.
import { engineChecks } from "./stage-4-engine.mjs";
import { formChecks } from "./stage-4-form.mjs";
import { manageVoiceChecks } from "./stage-4-manage.mjs";

export const checks = [...engineChecks, ...formChecks, ...manageVoiceChecks];
