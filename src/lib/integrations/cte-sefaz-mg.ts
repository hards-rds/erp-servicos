import https from "node:https";
import { gzipSync } from "node:zlib";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { SignedXml } from "xml-crypto";
import { cteNamespace } from "../../domains/transport/cte-mg.ts";
import type { NfseRuntimeCertificate } from "./nfse-transport.ts";

const soapNs = "http://www.w3.org/2003/05/soap-envelope";
const ds = "http://www.w3.org/2000/09/xmldsig#";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const services = {
  send: { name: "CTeRecepcaoSincV4", method: "cteRecepcao", result: "retCTe" },
  consult: { name: "CTeConsultaV4", method: "cteConsultaCT", result: "retConsSitCTe" }
} as const;
type Operation = keyof typeof services;

export function signCte(xml: string, certificate: Pick<NfseRuntimeCertificate, "privateKeyPem" | "certificatePem">) {
  const signer = new SignedXml({ privateKey: certificate.privateKeyPem, publicCert: certificate.certificatePem, signatureAlgorithm: `${ds}rsa-sha1`, canonicalizationAlgorithm: c14n });
  signer.addReference({ xpath: "//*[local-name(.)='infCte']", digestAlgorithm: `${ds}sha1`, transforms: [`${ds}enveloped-signature`, c14n] });
  signer.computeSignature(xml, { location: { reference: "//*[local-name(.)='infCTeSupl']", action: "after" } });
  return signer.getSignedXml();
}

export function parseCteXml(xml: string) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new Error("XML CT-e invalido.");
  let problem = false;
  const markProblem = () => { problem = true; };
  const document = new DOMParser({ errorHandler: { warning: markProblem, error: markProblem, fatalError: markProblem } }).parseFromString(xml, "application/xml");
  if (problem || !document.documentElement) throw new Error("XML CT-e invalido.");
  return document.documentElement;
}

export function cteChild(node: Element | undefined, name: string, ns = cteNamespace) {
  if (!node) return undefined;
  return Array.from(node.childNodes).find((item): item is Element => item.nodeType === 1 && (item as Element).localName === name && (item as Element).namespaceURI === ns);
}

export function cteValue(node: Element | undefined, name: string, ns = cteNamespace) {
  return cteChild(node, name, ns)?.textContent?.trim() || "";
}

export function buildCteSoap(operation: Operation, value: string) {
  const service = services[operation];
  const namespace = `${cteNamespace}/wsdl/${service.name}`;
  if (operation === "consult" && !/^31\d{42}$/.test(value)) throw new Error("Chave CT-e invalida para consulta em MG.");
  const payload = operation === "send" ? gzipSync(value).toString("base64") : `<consSitCTe versao="4.00" xmlns="${cteNamespace}"><tpAmb>2</tpAmb><xServ>CONSULTAR</xServ><chCTe>${value}</chCTe></consSitCTe>`;
  return { url: `https://hcte.fazenda.mg.gov.br/cte/services/${service.name}`, action: `${namespace}/${service.method}`, body: `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="${soapNs}"><soap:Body><cteDadosMsg xmlns="${namespace}">${payload}</cteDadosMsg></soap:Body></soap:Envelope>` };
}

type CteAuthorization = { status: "authorized"; code: string; reason: string; protocol: string; authorizedXml: string } | { status: "pending" | "rejected"; code: string; reason: string };

export function readCteResponse(operation: Operation, raw: string, expectedKey: string, signedXml: string): CteAuthorization {
  const root = parseCteXml(raw);
  const body = root.namespaceURI === soapNs && root.localName === "Envelope" ? cteChild(root, "Body", soapNs) : undefined;
  const nodes = body?.getElementsByTagNameNS(cteNamespace, services[operation].result);
  const result = nodes?.length === 1 ? nodes.item(0) as Element : undefined;
  const code = cteValue(result, "cStat");
  const reason = cteValue(result, "xMotivo").slice(0, 255);
  if (result?.getAttribute("versao") !== "4.00" || cteValue(result, "tpAmb") !== "2" || cteValue(result, "cUF") !== "31" || !/^\d{3}$/.test(code) || !reason) throw new Error("Resposta de homologacao da SEFAZ-MG invalida ou indisponivel.");

  const prot = cteChild(result, "protCTe");
  const info = cteChild(prot, "infProt");
  const innerCode = cteValue(info, "cStat");
  if (["100", "150"].includes(code) || (["104"].includes(code) && ["100", "150"].includes(innerCode))) {
    const sent = parseCteXml(signedXml);
    const digest = cteValue(cteChild(cteChild(cteChild(sent, "Signature", ds), "SignedInfo", ds), "Reference", ds), "DigestValue", ds);
    const protocol = cteValue(info, "nProt");
    if (prot?.getAttribute("versao") !== "4.00" || !["100", "150"].includes(innerCode) || cteValue(info, "tpAmb") !== "2" || cteValue(info, "chCTe") !== expectedKey || cteChild(sent, "infCte")?.getAttribute("Id") !== `CTe${expectedKey}` || !digest || digest !== cteValue(info, "digVal") || !/^\d{15,17}$/.test(protocol)) throw new Error("O protocolo retornado nao corresponde ao CT-e enviado.");
    const protocolXml = new XMLSerializer().serializeToString(prot);
    return { status: "authorized", code: innerCode, reason: cteValue(info, "xMotivo") || reason, protocol, authorizedXml: `<?xml version="1.0" encoding="UTF-8"?><cteProc versao="4.00" xmlns="${cteNamespace}">${signedXml}${protocolXml}</cteProc>` };
  }

  const effectiveCode = innerCode || code;
  const effectiveReason = cteValue(info, "xMotivo").slice(0, 255) || reason;
  // Consultas e resultados ambiguos nunca liberam a numeracao para outro XML.
  const ambiguous = ["101", "103", "104", "105", "106", "108", "109", "110", "204", "205", "217", "301", "302", "539", "999"].includes(effectiveCode);
  return { status: operation === "consult" || ambiguous || Number(effectiveCode) < 200 ? "pending" : "rejected", code: effectiveCode, reason: effectiveReason };
}

export function callCteMg(operation: Operation, value: string, certificate: NfseRuntimeCertificate) {
  const { url, action, body } = buildCteSoap(operation, value);
  return new Promise<string>((resolve, reject) => {
    const req = https.request(url, {
      method: "POST", pfx: certificate.pfx, passphrase: certificate.password, minVersion: "TLSv1.2", rejectUnauthorized: true,
      headers: { "content-type": `application/soap+xml; charset=utf-8; action="${action}"`, "content-length": Buffer.byteLength(body) }
    }, (res) => {
      const chunks: Buffer[] = [];
      let length = 0;
      res.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > 1024 * 1024) req.destroy(new Error("Resposta SEFAZ excedeu o tamanho permitido."));
        else chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) reject(new Error(`SEFAZ-MG respondeu HTTP ${res.statusCode || "desconhecido"}.`));
        else resolve(Buffer.concat(chunks).toString("utf8"));
      });
    });
    const timer = setTimeout(() => req.destroy(new Error("Tempo limite na comunicacao com a SEFAZ-MG.")), 20_000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end(body);
  });
}
