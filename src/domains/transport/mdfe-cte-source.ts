import { cteNamespace } from "./cte-mg.ts";
import type { MdfeSource } from "./mdfe-mg.ts";
import { cteChild, cteValue, parseCteXml } from "../../lib/integrations/cte-sefaz-mg.ts";

export function readMdfeCteSource(xml: string, key: string, protocol: string) : MdfeSource & { originZip: string; destinationZip: string } {
  const root = parseCteXml(xml);
  const cte = cteChild(cteChild(root, "CTe"), "infCte");
  const prot = cteChild(cteChild(root, "protCTe"), "infProt");
  const ide = cteChild(cte, "ide");
  const issuer = cteChild(cte, "emit");
  const address = cteChild(issuer, "enderEmit");
  const sender = cteChild(cte, "rem");
  const recipient = cteChild(cte, "dest");
  const payerCode = cteValue(cteChild(ide, "toma3"), "toma");
  const payer = payerCode === "0" ? sender : payerCode === "3" ? recipient : undefined;
  const normal = cteChild(cte, "infCTeNorm");
  const cargo = cteChild(normal, "infCarga");
  const weights = cargo?.getElementsByTagNameNS(cteNamespace, "infQ");
  const weight = weights && Array.from(weights).find((q) => cteValue(q, "cUnid") === "01" && cteValue(q, "tpMed") === "PESO BRUTO");
  if (root.localName !== "cteProc" || root.namespaceURI !== cteNamespace || root.getAttribute("versao") !== "4.00" || cte?.getAttribute("Id") !== `CTe${key}` || !/^31\d{18}57\d{22}$/.test(key) || !protocol
    || cteValue(prot, "chCTe") !== key || cteValue(prot, "nProt") !== protocol || !["100", "150"].includes(cteValue(prot, "cStat")) || cteValue(prot, "tpAmb") !== "2"
    || cteValue(ide, "tpAmb") !== "2" || cteValue(ide, "modal") !== "01" || cteValue(ide, "tpCTe") !== "0" || cteValue(ide, "tpServ") !== "0" || !payer || !weight) throw new Error("O CT-e não é compatível com o piloto de MDF-e.");
  return {
    cteKey: key, rntrc: cteValue(cteChild(cteChild(normal, "infModal"), "rodo"), "RNTRC"),
    origin: { city: cteValue(ide, "xMunIni"), state: cteValue(ide, "UFIni"), cityCode: cteValue(ide, "cMunIni") },
    destination: { city: cteValue(ide, "xMunFim"), state: cteValue(ide, "UFFim"), cityCode: cteValue(ide, "cMunFim") },
    issuer: { document: cteValue(issuer, "CNPJ"), ie: cteValue(issuer, "IE"), name: cteValue(issuer, "xNome"), address: {
      street: cteValue(address, "xLgr"), number: cteValue(address, "nro"), complement: cteValue(address, "xCpl"), district: cteValue(address, "xBairro"),
      city: cteValue(address, "xMun"), cityCode: cteValue(address, "cMun"), zipCode: cteValue(address, "CEP"), state: cteValue(address, "UF")
    } },
    payer: cteValue(payer, "CNPJ") || cteValue(payer, "CPF"), freight: Number(cteValue(cteChild(cte, "vPrest"), "vTPrest")),
    cargo: { description: cteValue(cargo, "proPred"), value: Number(cteValue(cargo, "vCarga")), weightKg: Number(cteValue(weight, "qCarga")) },
    originZip: cteValue(cteChild(sender, "enderReme"), "CEP"), destinationZip: cteValue(cteChild(recipient, "enderDest"), "CEP")
  };
}
