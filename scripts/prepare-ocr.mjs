import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const worker = require.resolve("tesseract.js/dist/worker.min.js");
const coreDir = dirname(createRequire(worker).resolve("tesseract.js-core"));
const languageDir = dirname(require.resolve("@tesseract.js-data/eng"));
const target = new URL("../public/ocr-v7/", import.meta.url);
await mkdir(target, { recursive: true });

const files = [
  ["worker.min.js", worker],
  ["eng.traineddata.gz", join(languageDir, "4.0.0_best_int", "eng.traineddata.gz")],
  ...["lstm", "simd-lstm", "relaxedsimd-lstm"].map((variant) => {
    const name = `tesseract-core-${variant}.wasm.js`;
    return [name, join(coreDir, name)];
  })
];
await Promise.all(files.map(([name, source]) => copyFile(source, new URL(name, target))));
