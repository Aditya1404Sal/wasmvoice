// Stage 5 browser check of the OPFS storage (site/js/store/opfs.js) under a write that overtakes a read.
import { closeIntro } from "./helpers.mjs";

/**
 * Page code: reads a JSON file while a write of it commits between getFile() and the read, as a converting book
 * writes its meta.json while the page lists the shelf. Gives the value read, or the error's name.
 */
const OVERTAKEN_READ = `(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  const storage = await createOpfsStorage();
  const path = "store-check/meta.json";
  await storage.writeJson(path, { n: 1 });
  const getFile = FileSystemFileHandle.prototype.getFile;
  let armed = true;
  FileSystemFileHandle.prototype.getFile = async function () {
    const file = await getFile.call(this);
    if (armed && this.name === "meta.json") {
      armed = false;
      await storage.writeJson(path, { n: 2 });
    }
    return file;
  };
  try {
    return { value: await storage.readJson(path) };
  } catch (e) {
    return { error: e.name };
  } finally {
    FileSystemFileHandle.prototype.getFile = getFile;
    await storage.remove("store-check");
  }
})()`;

export const storeChecks = [
  {
    name: "a JSON read that a write overtakes reads the new file",
    timeout: 30_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      assert.deepEqual(await page.eval(OVERTAKEN_READ), { value: { n: 2 } });
    },
  },
];
