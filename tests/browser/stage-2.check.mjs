// Stage 2 (audiobooks) as browser checks. The checks run in order on one page and build on each other:
// the player check makes the narration and stores the model; the book checks share "The Test Machine".
// The runner gives each check file a fresh Chrome, so the parts live in modules and run from this one file.
import { audioChecks } from "./stage-2-audio.mjs";
import { bookChecks, realEpubCheck } from "./stage-2-books.mjs";
import { playerChecks } from "./stage-2-player.mjs";
import { jobChecks } from "./stage-2-jobs.mjs";
import { manageChecks } from "./stage-2-manage.mjs";

export const checks = [...audioChecks, ...bookChecks, ...playerChecks, ...jobChecks, ...manageChecks, realEpubCheck];
