import { BinaryBitmap, Code128Reader, DecodeHintType, HybridBinarizer, NotFoundException, RGBLuminanceSource } from "@zxing/library";
import { normalizeNfeKey } from "./nfe-key.ts";

export type NfeBarcodeResult =
  | { status: "ok"; key: string }
  | { status: "not_found" | "invalid_key" };

export function readNfeBarcode(pixels: Uint8ClampedArray, width: number, height: number): NfeBarcodeResult {
  const luminance = new RGBLuminanceSource(pixels, width, height);
  const hints = new Map([[DecodeHintType.TRY_HARDER, true]]);
  try {
    const raw = new Code128Reader().decode(new BinaryBitmap(new HybridBinarizer(luminance)), hints).getText();
    const key = normalizeNfeKey(raw);
    return key ? { status: "ok", key } : { status: "invalid_key" };
  } catch (error) {
    if (error instanceof NotFoundException) return { status: "not_found" };
    throw error;
  }
}
