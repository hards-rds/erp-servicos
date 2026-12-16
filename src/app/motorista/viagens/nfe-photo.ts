import { readNfeBarcode, type NfeBarcodeResult } from "@/domains/transport/nfe-barcode";

type Crop = readonly [left: number, top: number, width: number, height: number];
const maxEdge = 2300;
const fullFrame = [0, 0, 1, 1] as const;

function photoLuminance(canvas: HTMLCanvasElement, image: HTMLImageElement, crop: Crop, angle: number) {
  const [left, top, width, height] = crop;
  const sourceWidth = image.naturalWidth * width;
  const sourceHeight = image.naturalHeight * height;
  const radians = angle * Math.PI / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const rotatedWidth = sourceWidth * cos + sourceHeight * sin;
  const rotatedHeight = sourceWidth * sin + sourceHeight * cos;
  const scale = Math.min(1, maxEdge / Math.max(rotatedWidth, rotatedHeight));
  canvas.width = Math.max(1, Math.round(rotatedWidth * scale));
  canvas.height = Math.max(1, Math.round(rotatedHeight * scale));

  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.drawImage(image, left * image.naturalWidth, top * image.naturalHeight, sourceWidth, sourceHeight,
    -sourceWidth * scale / 2, -sourceHeight * scale / 2, sourceWidth * scale, sourceHeight * scale);

  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const pixels = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0; i < pixels.length; i++) {
    const p = 4 * i;
    pixels[i] = (rgba[p] + 2 * rgba[p + 1] + rgba[p + 2]) >> 2;
  }
  return pixels;
}

export async function readNfePhoto(file: File): Promise<NfeBarcodeResult> {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    // Retain more barcode detail when the photo includes the entire DANFE.
    const header = [0.25, 0, 0.75, 0.45] as const;
    const headerOnRight = [0.55, 0.25, 0.45, 0.75] as const;
    const headerOnLeft = [0, 0, 0.45, 0.75] as const;
    const deskewAngles = [-8, 8, -16, 16] as const;
    const angledCrops = image.naturalWidth > 1.8 * image.naturalHeight ? [fullFrame] : [header, fullFrame];
    const attempts: ReadonlyArray<readonly [Crop, number]> = [
      [fullFrame, 0], [fullFrame, -90], [fullFrame, 90],
      [header, 0], [headerOnRight, -90], [headerOnLeft, 90],
      ...angledCrops.flatMap((crop) => deskewAngles.map((angle) => [crop, angle] as const))
    ];
    let status: "not_found" | "invalid_key" | "nfce" = "not_found";
    for (const [crop, angle] of attempts) {
      const pixels = photoLuminance(canvas, image, crop, angle);
      const result = readNfeBarcode(pixels, canvas.width, canvas.height, angle === 0);
      if (result.status === "ok") return result;
      if (result.status === "nfce" || (status === "not_found" && result.status === "invalid_key")) status = result.status;
    }
    return { status };
  } finally {
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}
