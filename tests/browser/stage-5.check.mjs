// Stage 5 (the Bookshelf look and choosing a voice) as browser checks. The parts live in modules and run from
// this one file, so they share one Chrome.
import { chooseChecks } from "./stage-5-choose.mjs";
import { hardenChecks } from "./stage-5-harden.mjs";
import { lookChecks } from "./stage-5-look.mjs";
import { paneChecks } from "./stage-5-pane.mjs";
import { pdfChecks } from "./stage-5-pdf.mjs";
import { phoneChecks } from "./stage-5-phone.mjs";
import { storeChecks } from "./stage-5-store.mjs";
import { wakeChecks } from "./stage-5-wake.mjs";

export const checks = [
  ...chooseChecks, ...paneChecks, ...pdfChecks, ...wakeChecks, ...lookChecks, ...phoneChecks, ...hardenChecks, ...storeChecks,
];
