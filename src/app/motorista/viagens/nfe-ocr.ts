import { createWorker, OEM, PSM, type Worker as OcrWorker } from "tesseract.js";
import { nfeKeyFromPrintedText } from "@/domains/transport/nfe-key";

const assets = "/ocr-v7";
const deadlineMs = 30_000;

export async function readPrintedNfeKey(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  let worker: OcrWorker | undefined;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("OCR deadline exceeded")), deadlineMs);
    });
    let reportError: (reason: unknown) => void = () => {};
    const engineError = new Promise<never>((_, reject) => { reportError = reject; });
    const recognition = async () => {
      const instance = await createWorker("eng", OEM.LSTM_ONLY, {
        workerBlobURL: false,
        workerPath: `${assets}/worker.min.js`,
        corePath: assets,
        langPath: assets,
        errorHandler: reportError
      });
      if (closed) { await instance.terminate(); return null; }
      worker = instance;
      await worker.setParameters({
        tessedit_char_whitelist: "0123456789",
        tessedit_pageseg_mode: canvas.width >= canvas.height * 3 ? PSM.SINGLE_LINE : PSM.SPARSE_TEXT
      });
      const { data } = await worker.recognize(canvas);
      return nfeKeyFromPrintedText(data.text);
    };
    return await Promise.race([recognition(), deadline, engineError]);
  } finally {
    closed = true;
    clearTimeout(timer);
    await worker?.terminate();
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}
