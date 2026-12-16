import https from "node:https";
import { gunzipSync } from "node:zlib";
import { validNfeKey } from "../../domains/transport/nfe-key.ts";
import { maxNfeXmlBytes, readNfeTripImport, type NfeTripImport } from "../../domains/transport/nfe-trip-import.ts";
import { nfeNamespace, nfeXmlChild, nfeXmlChildren, nfeXmlValue, parseNfeXml } from "../../domains/transport/nfe-xml.ts";
import type { NfseRuntimeCertificate } from "./nfse-transport.ts";

const soap = "http://schemas.xmlsoap.org/soap/envelope/";
const service = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe";
const method = "nfeDistDFeInteresse";
const endpoint = {
  1: "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
  2: "https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx"
} as const;
const maxResponseBytes = 8 * 1024 * 1024;

export type NfeDfeLookup = { key: string; cnpj: string; environment: 1 | 2 };
export type NfeDfeResult =
  | { status: "found"; data: NfeTripImport }
  | { status: "summary" | "not_found" | "forbidden" | "expired" | "unavailable" | "blocked" | "certificate" | "error"; code: string };

export function buildNfeDfeRequest({ key, cnpj, environment }: NfeDfeLookup) {
  if (!validNfeKey(key) || !/^\d{14}$/.test(cnpj) || (environment !== 1 && environment !== 2)) {
    throw new Error("Consulta NF-e invalida.");
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="${soap}"><soap:Body><${method} xmlns="${service}"><nfeDadosMsg><distDFeInt xmlns="${nfeNamespace}" versao="1.01"><tpAmb>${environment}</tpAmb><CNPJ>${cnpj}</CNPJ><consChNFe><chNFe>${key}</chNFe></consChNFe></distDFeInt></nfeDadosMsg></${method}></soap:Body></soap:Envelope>`;
  return { url: endpoint[environment], action: `${service}/${method}`, body };
}

const rejectionStatus = {
  "137": "not_found",
  "217": "not_found",
  "593": "certificate",
  "632": "expired",
  "640": "forbidden",
  "641": "unavailable",
  "653": "unavailable",
  "654": "unavailable",
  "656": "blocked"
} as const;

export function readNfeDfeResponse(xml: string, query: NfeDfeLookup): NfeDfeResult {
  if (xml.length > maxResponseBytes) return { status: "error", code: "" };
  const root = parseNfeXml(xml);
  const body = root?.localName === "Envelope" && root.namespaceURI === soap ? nfeXmlChild(root, "Body", soap) : undefined;
  const response = nfeXmlChild(body, `${method}Response`, service);
  const result = nfeXmlChild(nfeXmlChild(response, `${method}Result`, service), "retDistDFeInt");
  const code = nfeXmlValue(result, "cStat");
  if (result?.getAttribute("versao") !== "1.01" || nfeXmlValue(result, "tpAmb") !== String(query.environment) || !/^\d{3}$/.test(code)) {
    return { status: "error", code: "" };
  }
  if (code !== "138") return { status: rejectionStatus[code as keyof typeof rejectionStatus] || "error", code };

  const docs = nfeXmlChildren(nfeXmlChild(result, "loteDistDFeInt"), "docZip");
  const processed = docs.filter((item) => /^procNFe_v\d\.\d{2}\.xsd$/.test(item.getAttribute("schema") ?? ""));
  if (!processed.length && docs.some((item) => /^resNFe_v\d\.\d{2}\.xsd$/.test(item.getAttribute("schema") ?? ""))) {
    return { status: "summary", code };
  }
  if (processed.length !== 1) return { status: "error", code };
  const packed = processed[0].textContent?.replace(/\s/g, "") || "";
  if (!packed || packed.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(packed)) return { status: "error", code };
  try {
    const unpacked = gunzipSync(Buffer.from(packed, "base64"), { maxOutputLength: maxNfeXmlBytes }).toString("utf8");
    const imported = readNfeTripImport(unpacked, query);
    if (imported.data) return { status: "found", data: imported.data };
  } catch {
    // A malformed or oversized document is not usable as a source of trip data.
  }
  return { status: "error", code };
}

export function requestNfeDfe(query: NfeDfeLookup, certificate: NfseRuntimeCertificate) {
  const { url, action, body } = buildNfeDfeRequest(query);
  return new Promise<NfeDfeResult>((resolve, reject) => {
    const request = https.request(url, {
      method: "POST",
      pfx: certificate.pfx,
      passphrase: certificate.password,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${action}"`, "Content-Length": Buffer.byteLength(body) }
    }, (response) => {
      const chunks: Buffer[] = [];
      let received = 0;
      response.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > maxResponseBytes) request.destroy(new Error("Resposta NF-e excede o limite."));
        else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => {
        if (response.statusCode !== 200) { reject(new Error("Servico DF-e indisponivel.")); return; }
        try { resolve(readNfeDfeResponse(Buffer.concat(chunks).toString("utf8"), query)); }
        catch (error) { reject(error); }
      });
    });
    const timer = setTimeout(() => request.destroy(new Error("Tempo limite na consulta NF-e.")), 18_000);
    request.on("close", () => clearTimeout(timer));
    request.on("error", reject);
    request.end(body);
  });
}
