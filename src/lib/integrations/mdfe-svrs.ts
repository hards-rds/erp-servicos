import https from "node:https";
import { gzipSync } from "node:zlib";
import { XMLSerializer } from "@xmldom/xmldom";
import { SignedXml } from "xml-crypto";
import { mdfeClosureType, mdfeNamespace as ns, validMdfeKey } from "../../domains/transport/mdfe-mg.ts";
import { cteChild, cteValue, parseCteXml } from "./cte-sefaz-mg.ts";
import type { NfseRuntimeCertificate } from "./nfse-transport.ts";

const soap = "http://www.w3.org/2003/05/soap-envelope";
const signature = "http://www.w3.org/2000/09/xmldsig#";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const services = {
  send: ["MDFeRecepcaoSinc", "mdfeRecepcao", "retMDFe"],
  consult: ["MDFeConsulta", "mdfeConsultaMDF", "retConsSitMDFe"],
  close: ["MDFeRecepcaoEvento", "mdfeRecepcaoEvento", "retEventoMDFe"]
} as const;
export type MdfeOperation = keyof typeof services;

const child = (node: Element | undefined, name: string) => cteChild(node, name, ns);
const value = (node: Element | undefined, name: string) => cteValue(node, name, ns);
const serialize = (node: Element) => new XMLSerializer().serializeToString(node);
const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
const invalid = () => new Error("A resposta da SVRS não corresponde ao MDF-e de homologação.");

export function signMdfe(operation: "send" | "close", xml: string, cert: Pick<NfseRuntimeCertificate, "certificatePem" | "privateKeyPem">) {
  const signer = new SignedXml({ privateKey: cert.privateKeyPem, publicCert: cert.certificatePem, signatureAlgorithm: `${signature}rsa-sha1`, canonicalizationAlgorithm: c14n });
  const reference = operation === "send" ? "infMDFe" : "infEvento";
  signer.addReference({ xpath: `//*[local-name(.)='${reference}']`, digestAlgorithm: `${signature}sha1`, transforms: [`${signature}enveloped-signature`, c14n] });
  signer.computeSignature(xml, { location: { reference: operation === "send" ? "//*[local-name(.)='infMDFeSupl']" : "//*[local-name(.)='infEvento']", action: "after" } });
  return signer.getSignedXml();
}

export function buildMdfeSoap(operation: MdfeOperation, content: string) {
  const [service, method] = services[operation];
  const wsdl = `${ns}/wsdl/${service}`;
  let data: string;
  if (operation === "consult") {
    if (!validMdfeKey(content)) throw invalid();
    data = `<consSitMDFe xmlns="${ns}" versao="3.00"><tpAmb>2</tpAmb><xServ>CONSULTAR</xServ><chMDFe>${content}</chMDFe></consSitMDFe>`;
  } else {
    const root = parseCteXml(content);
    const event = operation === "close";
    const info = child(root, event ? "infEvento" : "infMDFe");
    const key = event ? value(info, "chMDFe") : info?.getAttribute("Id")?.slice(4) || "";
    if (root.namespaceURI !== ns || root.localName !== (event ? "eventoMDFe" : "MDFe") || !validMdfeKey(key)
      || value(event ? info : child(info, "ide"), "tpAmb") !== "2" || !cteChild(root, "Signature", signature)
      || (event && value(info, "tpEvento") !== mdfeClosureType)) throw invalid();
    data = event ? serialize(root) : gzipSync(content).toString("base64");
  }
  return {
    url: `https://mdfe-homologacao.svrs.rs.gov.br/ws/${service}/${service}.asmx`, action: `${wsdl}/${method}`,
    body: `${declaration}<soap:Envelope xmlns:soap="${soap}"><soap:Body><mdfeDadosMsg xmlns="${wsdl}">${data}</mdfeDadosMsg></soap:Body></soap:Envelope>`
  };
}

type Authorized = { protocol: string; authorizedXml: string };
type Closure = { protocol: string; xml: string | null };
export type MdfeReply = { code: string; reason: string; authorization?: Authorized; closure?: Closure; canceled?: boolean };

const ambiguousIssue = new Set(["204", "205", "216", "217", "218", "539", "600", "609", "999"]);
const ambiguousClosure = new Set(["204", "217", "218", "222", "609", "631", "999"]);

export function mdfeResultState(operation: MdfeOperation, pending: "enviando" | "encerrando", reply: MdfeReply) {
  if (reply.closure) return { status: "encerrado", retry_allowed: false } as const;
  if (reply.canceled && reply.authorization) return { status: "cancelado", retry_allowed: false } as const;
  if (reply.code === "132") return { status: pending, retry_allowed: false } as const;
  if (operation === "consult" && pending === "encerrando") return { status: pending, retry_allowed: reply.code === "100" && Boolean(reply.authorization) } as const;
  if (reply.authorization) return { status: "autorizado", retry_allowed: false } as const;
  if (operation === "consult") return { status: pending, retry_allowed: reply.code === "217" } as const;
  if (Number(reply.code) >= 200) {
    if (operation === "send" && !ambiguousIssue.has(reply.code)) return { status: "rejeitado", retry_allowed: false } as const;
    if (operation === "close" && !ambiguousClosure.has(reply.code)) return { status: "autorizado", retry_allowed: false } as const;
  }
  return { status: pending, retry_allowed: false } as const;
}

function readClosure(result: Element, request: Element | undefined, key: string): Closure | undefined {
  const info = child(result, "infEvento");
  if (result.getAttribute("versao") !== "3.00" || value(info, "tpAmb") !== "2" || !["135", "132"].includes(value(info, "cStat"))) return;
  const protocol = value(info, "nProt");
  if (value(info, "chMDFe") !== key || value(info, "tpEvento") !== mdfeClosureType || Number(value(info, "nSeqEvento")) !== 1 || !/^\d{15}$/.test(protocol)) return;
  const event = child(request, "infEvento");
  const matches = value(event, "chMDFe") === key && value(event, "tpAmb") === "2" && value(event, "tpEvento") === mdfeClosureType && Number(value(event, "nSeqEvento")) === 1;
  return { protocol, xml: request && matches ? `${declaration}<procEventoMDFe xmlns="${ns}" versao="3.00">${serialize(request)}${serialize(result)}</procEventoMDFe>` : null };
}

export function parseMdfeReply(operation: MdfeOperation, raw: string, key: string, signedXml: string, eventXml?: string | null): MdfeReply {
  const root = parseCteXml(raw);
  const body = root.localName === "Envelope" && root.namespaceURI === soap ? cteChild(root, "Body", soap) : undefined;
  const results = body?.getElementsByTagNameNS(ns, services[operation][2]);
  const response = results?.length === 1 ? results.item(0) : undefined;
  const info = operation === "close" ? child(response || undefined, "infEvento") : response || undefined;
  const code = value(info, "cStat");
  const reason = value(info, "xMotivo").slice(0, 255);
  if (!response || response.getAttribute("versao") !== "3.00" || value(info, "tpAmb") !== "2" || !/^\d{3,4}$/.test(code) || !reason) throw invalid();
  if (operation === "close") {
    const closure = readClosure(response, eventXml ? parseCteXml(eventXml) : undefined, key);
    if (["132", "135"].includes(code) && !closure) throw invalid();
    return { code, reason, closure };
  }

  const protocolNode = child(response, "protMDFe");
  const protocolInfo = child(protocolNode, "infProt");
  if (!["100", "101", "132"].includes(code) && !(code === "104" && value(protocolInfo, "cStat") === "100")) {
    if (code === "104" && /^\d{3,4}$/.test(value(protocolInfo, "cStat"))) return { code: value(protocolInfo, "cStat"), reason: value(protocolInfo, "xMotivo").slice(0, 255) || reason };
    return { code, reason };
  }
  const sent = parseCteXml(signedXml);
  const digest = cteValue(cteChild(cteChild(cteChild(sent, "Signature", signature), "SignedInfo", signature), "Reference", signature), "DigestValue", signature);
  const protocol = value(protocolInfo, "nProt");
  if (!protocolNode || protocolNode.getAttribute("versao") !== "3.00" || value(protocolInfo, "cStat") !== "100" || value(protocolInfo, "tpAmb") !== "2" || value(protocolInfo, "chMDFe") !== key || child(sent, "infMDFe")?.getAttribute("Id") !== `MDFe${key}` || !digest || digest !== value(protocolInfo, "digVal") || !/^\d{15}$/.test(protocol)) throw invalid();
  const authorization = { protocol, authorizedXml: `${declaration}<mdfeProc xmlns="${ns}" versao="3.00">${serialize(sent)}${serialize(protocolNode)}</mdfeProc>` };
  let closure: Closure | undefined;
  if (code === "132") {
    const records = Array.from(response.getElementsByTagNameNS(ns, "procEventoMDFe"));
    for (const record of records) {
      const evt = child(record, "retEventoMDFe");
      if (evt) closure = readClosure(evt, child(record, "eventoMDFe"), key);
      if (closure) break;
    }
  }
  return { code, reason, authorization, closure, canceled: code === "101" };
}

export function callMdfeSvrs(operation: MdfeOperation, payload: string, cert: NfseRuntimeCertificate) {
  const { url, action, body } = buildMdfeSoap(operation, payload);
  return new Promise<string>((resolve, reject) => {
    const req = https.request(url, { method: "POST", pfx: cert.pfx, passphrase: cert.password, minVersion: "TLSv1.2", rejectUnauthorized: true,
      headers: { "content-type": `application/soap+xml; charset=utf-8; action="${action}"`, "content-length": Buffer.byteLength(body) }
    }, (res) => {
      const chunks: Buffer[] = [];
      let length = 0;
      res.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > 1024 * 1024) req.destroy(new Error("Resposta MDF-e excedeu o limite."));
        else chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => res.statusCode === 200 ? resolve(Buffer.concat(chunks).toString("utf8")) : reject(new Error("SVRS indisponível.")));
    });
    const timer = setTimeout(() => req.destroy(new Error("Tempo limite na comunicação com a SVRS.")), 20_000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end(body);
  });
}
