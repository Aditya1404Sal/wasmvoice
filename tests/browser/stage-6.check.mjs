// Stage 6 (the voice chooser as model cards) as browser checks. The parts live in modules and run from this one
// file, so they share one Chrome.
import { chooserChecks } from "./stage-6-chooser.mjs";
import { hardenChecks } from "./stage-6-harden.mjs";
import { lookChecks } from "./stage-6-look.mjs";

export const checks = [...chooserChecks, ...lookChecks, ...hardenChecks];
