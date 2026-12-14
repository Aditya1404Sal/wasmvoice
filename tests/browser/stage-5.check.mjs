// Stage 5 (the Bookshelf look and choosing a voice) as browser checks. The parts live in modules and run from
// this one file, so they share one Chrome.
import { chooseChecks } from "./stage-5-choose.mjs";

export const checks = [...chooseChecks];
