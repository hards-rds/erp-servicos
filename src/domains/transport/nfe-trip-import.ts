import { DOMParser } from "@xmldom/xmldom";
import { findMgMunicipality } from "./municipalities-mg.ts";
import { validNfeKey } from "./nfe-key.ts";
import { isValidState } from "./validation.ts";

const namespace = "http://www.portalfiscal.inf.br/nfe";
export const maxNfeXmlBytes = 5 * 1024 * 1024;

function children(node: Element | undefined, name: string) {
  return Array.from(node?.childNodes ?? []).filter((candidate): candidate is Element =>
    candidate.nodeType === 1 && (candidate as Element).namespaceURI === namespace && (candidate as Element).localName === name
  );
}

function child(node: Element | undefined, name: string) {
  const matches = children(node, name);
  return matches.length === 1 ? matches[0] : undefined;
}
const value = (node: Element | undefined, name: string) => child(node, name)?.textContent?.trim() ?? "";

function partyDocument(node: Element | undefined) {
  const document = value(node, "CNPJ") || value(node, "CPF");
  return /^(?:\d{11}|\d{14})$/.test(document) ? document : null;
}

function location(address: Element | undefined) {
  const city = value(address, "xMun");
  const code = value(address, "cMun");
  const state = value(address, "UF");
  return city.length >= 2 && city.length <= 60 && /^\d{7}$/.test(code) && isValidState(state) ? { city, code, state } : null;
}

function decimal(raw: string) {
  if (!/^\d+(?:\.\d{1,4})?$/.test(raw)) return null;
  const amount = Number(raw);
  return amount >= 0 && amount < 1e11 ? amount : null;
}

export function readNfeTripImport(xml: string) {
  const malformed = { data: undefined, error: "Selecione o XML processado da NF-e, com protocolo de autorização." } as const;
  if (!xml || xml.length > maxNfeXmlBytes || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) return malformed;
  let invalid = false;
  const mark = () => { invalid = true; };
  const doc = new DOMParser({ errorHandler: { warning: mark, error: mark, fatalError: mark } }).parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  if (invalid || root?.namespaceURI !== namespace || root.localName !== "nfeProc") return malformed;

  const info = child(child(root, "NFe"), "infNFe");
  const id = info?.getAttribute("Id") ?? "";
  const key = id.slice(3);
  const protocol = child(child(root, "protNFe"), "infProt");
  if (!id.startsWith("NFe") || !validNfeKey(key) || value(child(info, "ide"), "mod") !== "55") {
    return { data: undefined, error: "Este arquivo não contém uma NF-e modelo 55 com chave válida." } as const;
  }
  if (value(protocol, "chNFe") !== key || !["100", "150"].includes(value(protocol, "cStat")) || !/^\d{15,17}$/.test(value(protocol, "nProt"))) return malformed;

  const emit = child(info, "emit");
  const dest = child(info, "dest");
  const pickup = location(child(info, "retirada") ?? child(emit, "enderEmit"));
  const destination = location(child(info, "entrega") ?? child(dest, "enderDest"));
  const origin = pickup?.state === "MG" ? findMgMunicipality(pickup.city) : undefined;
  const products = children(info, "det").map((item) => value(child(item, "prod"), "xProd").replace(/\s+/g, " "));
  const volumeWeights = children(child(info, "transp"), "vol").map((volume) => decimal(value(volume, "pesoB")));
  const cargoValue = decimal(value(child(child(info, "total"), "ICMSTot"), "vProd"));
  const weight = volumeWeights.length && volumeWeights.every((amount) => amount !== null)
    ? volumeWeights.reduce<number>((sum, amount) => sum + (amount ?? 0), 0) : 0;

  return { data: {
    key,
    senderDocument: partyDocument(emit),
    recipientDocument: partyDocument(dest),
    originCity: origin && origin.code === pickup?.code ? origin.name : null,
    destination,
    cargo: products.length && products.every((name) => name === products[0]) ? products[0].slice(0, 60) : "",
    cargoValue: cargoValue ? String(cargoValue) : "",
    weight: weight > 0 && weight < 1e11 ? String(Math.round(weight * 10_000) / 10_000) : ""
  } } as const;
}
