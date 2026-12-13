// Stage 4 (a person's own voice) as browser checks. Like stages 2 and 3, the parts live in modules and run from
// this one file, so they share one Chrome.
import { cloneChecks } from "./stage-4-clone.mjs";
import { clipChecks } from "./stage-4-clip.mjs";
import { formChecks } from "./stage-4-form.mjs";
import { dropChecks } from "./stage-4-drop.mjs";
import { manageVoiceChecks } from "./stage-4-manage.mjs";

export const checks = [...cloneChecks, ...clipChecks, ...formChecks, ...dropChecks, ...manageVoiceChecks];
