import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import QRCode from "qrcode";
import { accessKeyDigit, accessKeyFromQrText } from "../src/domains/transport/nfe-key.ts";
import { readNfeBarcode } from "../src/domains/transport/nfe-barcode.ts";
import { readNfeTripImport } from "../src/domains/transport/nfe-trip-import.ts";

const xml = readFileSync(new URL("./fixtures/nfe-driver-test.xml", import.meta.url), "utf8");
const key = "31261204252011000110550010000000011000000007";
const nfceBase = `${key.slice(0, 20)}65${key.slice(22, -1)}`;
const nfce = `${nfceBase}${accessKeyDigit(nfceBase)}`;

function scanQr(text: string) {
  const { modules } = QRCode.create(text);
  const scale = 4;
  const margin = 4;
  const width = (modules.size + margin * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width).fill(255);
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (!modules.get(y, x)) continue;
      const start = (margin + x) * scale;
      for (let line = 0; line < scale; line++) {
        const offset = ((margin + y) * scale + line) * width;
        pixels.fill(0, offset + start, offset + start + scale);
      }
    }
  }
  return readNfeBarcode(pixels, width, width);
}

test("reads QR images containing a valid NF-e key and distinguishes NFC-e", () => {
  assert.deepEqual(scanQr(key), { status: "ok", key });
  assert.deepEqual(scanQr(`https://example.invalid/consulta?p=${key}%7C3%7C2`), { status: "ok", key });
  assert.deepEqual(scanQr(`https://example.invalid/consulta?p=${nfce}%7C3%7C2`), { status: "nfce" });
  assert.deepEqual(scanQr(`https://example.invalid/consulta?outro=${key}`), { status: "invalid_key" });
  assert.equal(accessKeyFromQrText(`https://example.invalid/?chNFe=${key}&p=${nfce}%7C3`), null);
  assert.equal(accessKeyFromQrText(`https://example.invalid/?chNFe=${key.slice(0, -1)}0`), null);
});

test("prefills cargo using the processed XML, explicit pickup/delivery and gross weight", () => {
  assert.deepEqual(readNfeTripImport(xml).data, {
    key,
    senderDocument: "04252011000110",
    recipientDocument: "11222333000181",
    originCity: "Patos de Minas",
    destination: { city: "Campinas", code: "3509502", state: "SP" },
    cargo: "Caixa de teste",
    cargoValue: "1250.5",
    weight: "15.725"
  });
});

test("rejects mismatched protocols and external entities; leaves missing or ambiguous data blank", () => {
  assert.ok(readNfeTripImport(xml.replace(`<chNFe>${key}</chNFe>`, `<chNFe>${nfce}</chNFe>`)).error);
  assert.ok(readNfeTripImport(xml.replace("<cStat>100</cStat>", "<cStat>110</cStat>")).error);
  assert.ok(readNfeTripImport('<!DOCTYPE nfeProc SYSTEM "https://example.invalid/entity">' + xml).error);
  const partial = xml.replace("<pesoB>5.225</pesoB>", "").replace("</det>", "</det><det><prod><xProd>Outro item</xProd></prod></det>");
  assert.equal(readNfeTripImport(partial).data?.weight, "");
  assert.equal(readNfeTripImport(partial).data?.cargo, "");
});
