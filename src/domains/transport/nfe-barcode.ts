import { BinaryBitmap, ChecksumException, Code128Reader, DecodeHintType, FormatException, HybridBinarizer, NotFoundException, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { accessKeyFromQrText, normalizeNfeKey, validNfceKey } from "./nfe-key.ts";

export type NfeBarcodeResult =
  | { status: "ok"; key: string }
  | { status: "not_found" | "invalid_key" | "nfce" };

function tryDecode(decode: () => string) {
  try {
    return decode();
  } catch (error) {
    if (error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException) return null;
    throw error;
  }
}

export function readNfeBarcode(pixels: Uint8ClampedArray, width: number, height: number, includeQr = true): NfeBarcodeResult {
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, width, height)));
  const hints = new Map([[DecodeHintType.TRY_HARDER, true]]);
  const bars = tryDecode(() => new Code128Reader().decode(bitmap, hints).getText());
  const barKey = bars ? normalizeNfeKey(bars) : null;
  if (barKey) return { status: "ok", key: barKey };

  const qr = includeQr ? tryDecode(() => new QRCodeReader().decode(bitmap, hints).getText()) : null;
  const qrKey = qr ? accessKeyFromQrText(qr) : null;
  const key = qrKey ? normalizeNfeKey(qrKey) : null;
  if (key) return { status: "ok", key };

  if ((qrKey && validNfceKey(qrKey)) || (bars && validNfceKey(bars))) return { status: "nfce" };
  return { status: bars !== null || qr !== null ? "invalid_key" : "not_found" };
}
