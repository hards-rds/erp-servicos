import { DOMParser } from "@xmldom/xmldom";

export const nfeNamespace = "http://www.portalfiscal.inf.br/nfe";

export function parseNfeXml(xml: string) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) return null;
  let invalid = false;
  const mark = () => { invalid = true; };
  const doc = new DOMParser({ errorHandler: { warning: mark, error: mark, fatalError: mark } }).parseFromString(xml, "application/xml");
  return invalid ? null : doc.documentElement;
}

export function nfeXmlChildren(node: Element | undefined | null, name: string, namespace = nfeNamespace) {
  return Array.from(node?.childNodes ?? []).filter((candidate): candidate is Element =>
    candidate.nodeType === 1 && (candidate as Element).namespaceURI === namespace && (candidate as Element).localName === name
  );
}

export function nfeXmlChild(node: Element | undefined | null, name: string, namespace = nfeNamespace) {
  const matches = nfeXmlChildren(node, name, namespace);
  return matches.length === 1 ? matches[0] : undefined;
}

export function nfeXmlValue(node: Element | undefined, name: string) {
  return nfeXmlChild(node, name)?.textContent?.trim() ?? "";
}
