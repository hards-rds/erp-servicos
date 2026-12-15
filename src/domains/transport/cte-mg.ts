import { randomInt } from "node:crypto";
import { calculateCteIbsCbs, type CteIbsCbsData } from "../fiscal/ibs-cbs.ts";
import { isValidCnpj, isValidCpfOrCnpj } from "../../lib/validations/br-documents.ts";

export const cteNamespace = "http://www.portalfiscal.inf.br/cte";
const testName = "CTE EMITIDO EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
const stateCodes: Record<string, string> = { RO: "11", AC: "12", AM: "13", RR: "14", PA: "15", AP: "16", TO: "17", MA: "21", PI: "22", CE: "23", RN: "24", PB: "25", PE: "26", AL: "27", SE: "28", BA: "29", MG: "31", ES: "32", RJ: "33", SP: "35", PR: "41", SC: "42", RS: "43", MS: "50", MT: "51", GO: "52", DF: "53" };

export type CteCity = { city: string; cityCode: string; state: string };
export type CteAddress = CteCity & { street: string; number: string; district: string; zipCode: string; complement: string };
export type CteParty = { name: string; document: string; ie: string; address: CteAddress };
export type CteInput = {
  environment: string; modal: string; serviceType: string; series: number; issueState: string;
  cfop: string; nature: string; issuer: CteParty; sender: CteParty; recipient: CteParty; payer: CteParty;
  payerRole: string; origin: CteCity; destination: CteCity; rntrc: string; freight: number; receivable: number;
  cargo: { description: string; weightKg: number; value: number }; nfeKeys: string[];
  tax: { crt: string; cst: string; base: number; rate: number; amount: number; ibsCbs?: Partial<CteIbsCbsData> };
};

export function accessKeyDigit(base: string) {
  const sum = [...base].reverse().reduce((total, digit, i) => total + Number(digit) * (2 + i % 8), 0);
  const digit = 11 - sum % 11;
  return digit >= 10 ? "0" : String(digit);
}

function validCity(city: CteCity) {
  return Boolean(city.city && city.city.length <= 60 && /^\d{7}$/.test(city.cityCode) && city.cityCode.startsWith(stateCodes[city.state] || "--"));
}

function validAddress(a: CteAddress) {
  return validCity(a) && a.street.length >= 2 && a.street.length <= 60 && a.number.length >= 1 && a.number.length <= 60 && a.district.length >= 2 && a.district.length <= 60 && /^\d{8}$/.test(a.zipCode) && a.complement.length <= 60;
}

const inRange = (value: number, max: number) => Number.isFinite(value) && value >= 0 && value <= max;
const moneyMax = 9_999_999_999_999.99;

export function validateCteMg(input: CteInput) {
  const { issuer, payer, sender, recipient, origin, destination, tax, cargo, freight, receivable } = input;
  const errors: string[] = [];
  if (input.environment !== "homologacao" || input.issueState !== "MG" || issuer.address.state !== "MG" || input.modal !== "rodoviario" || input.serviceType !== "normal") errors.push("O piloto aceita apenas CT-e normal rodoviario de emitente de MG, em homologacao.");
  if (!Number.isInteger(input.series) || input.series < 1 || input.series > 889) errors.push("Use uma serie de homologacao entre 1 e 889.");
  if (!isValidCnpj(issuer.document) || !/^\d{13}$/.test(issuer.ie) || issuer.name.length < 2 || issuer.name.length > 60 || !validAddress(issuer.address)) errors.push("Complete CNPJ, razao social, inscricao estadual e endereco do emitente em Configuracoes Gerais.");
  if (!validCity(origin) || !validCity(destination)) errors.push("Confira os municipios, codigos IBGE e UFs de inicio e fim da viagem.");
  if (origin.state !== "MG") errors.push("O piloto aceita prestacoes iniciadas em MG.");
  if (!new RegExp(`^${origin.state === destination.state ? "5" : "6"}35[1-7]$`).test(input.cfop)) errors.push("Informe um CFOP de transporte compativel com a rota (53xx dentro de MG ou 63xx interestadual, conforme a operacao).");
  if (!input.nature || input.nature.length > 60) errors.push("Informe a natureza da operacao com ate 60 caracteres.");
  for (const [label, party] of [["remetente", sender], ["destinatario", recipient], ["tomador", payer]] as const) {
    if (!isValidCpfOrCnpj(party.document) || !validAddress(party.address)) errors.push(`Confira CPF/CNPJ e endereco completo do ${label} no cadastro de clientes.`);
    if (party.ie && !/^(?:\d{2,14}|ISENTO)$/.test(party.ie)) errors.push(`Confira a inscricao estadual do ${label}.`);
  }
  if (input.payerRole !== "remetente" && input.payerRole !== "destinatario") errors.push("O piloto aceita remetente ou destinatario como tomador.");
  if (payer.document !== (input.payerRole === "remetente" ? sender : recipient).document) errors.push("Na viagem, o cliente tomador deve corresponder ao remetente ou destinatario selecionado.");
  if (destination.state !== "MG" && (!payer.ie || payer.ie === "ISENTO")) errors.push("O piloto nao aceita DIFAL: em rota interestadual o tomador deve ser contribuinte do ICMS.");
  if (!/^\d{8}$/.test(input.rntrc)) errors.push("Informe o RNTRC do emitente nas Configuracoes Gerais.");
  if (!inRange(freight, moneyMax) || freight <= 0 || !inRange(receivable, freight)) errors.push("O frete deve ser positivo e o valor a receber nao pode exceder o frete.");
  if (!cargo.description || cargo.description.length > 60 || !inRange(cargo.weightKg, 99_999_999_999) || cargo.weightKg <= 0 || !inRange(cargo.value, moneyMax) || cargo.value <= 0) errors.push("Informe produto predominante (ate 60 caracteres), peso e valor da carga na viagem.");
  if (!input.nfeKeys.length || input.nfeKeys.some((key) => !/^\d{44}$/.test(key) || key.slice(20, 22) !== "55" || accessKeyDigit(key.slice(0, -1)) !== key.at(-1))) errors.push("Vincule a viagem a pelo menos uma chave valida de NF-e (modelo 55).");
  if (!["1", "3"].includes(tax.crt)) errors.push("O piloto aceita CRT 1 (Simples Nacional) ou CRT 3 (regime normal).");
  if (tax.crt === "3" && (tax.cst !== "00" || !inRange(tax.base, moneyMax) || tax.base <= 0 || !inRange(tax.rate, 100) || tax.rate <= 0 || !inRange(tax.amount, moneyMax) || Math.abs(tax.amount - Math.round(tax.base * tax.rate) / 100) > 0.005)) errors.push("Para CRT 3, informe ICMS CST 00 com base, aliquota e valor coerentes.");
  const ibs = tax.ibsCbs;
  if (tax.crt === "3" || ibs?.ibsCbsCst || ibs?.ibsCbsTaxClass) {
    if (ibs?.ibsCbsCst !== "000" || ibs.ibsCbsTaxClass !== "000001" || !inRange(Number(ibs.baseAmount), moneyMax) || !ibs.baseAmount || [ibs.ibsStateRate, ibs.ibsMunicipalRate, ibs.cbsRate].some((rate) => !inRange(Number(rate), 100)) || [ibs.ibsStateReductionRate, ibs.ibsMunicipalReductionRate, ibs.cbsReductionRate].some(Boolean)) errors.push("O piloto suporta IBS/CBS integral (CST 000, classificacao 000001), sem reducoes. Confira os dados com o fiscal.");
  }
  return errors;
}

function escape(value: string | number) {
  return String(value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

const tag = (name: string, value: string | number) => `<${name}>${escape(value)}</${name}>`;
const tags = (values: Record<string, string | number>) => Object.entries(values).map(([name, value]) => tag(name, value)).join("");
const money = (n: number) => n.toFixed(2);

function addressXml(a: CteAddress) {
  return tags({ xLgr: a.street, nro: a.number, ...(a.complement ? { xCpl: a.complement } : {}), xBairro: a.district, cMun: a.cityCode, xMun: a.city, CEP: a.zipCode, UF: a.state });
}

function partyXml(group: "rem" | "dest", party: CteParty) {
  const id = party.document.length === 14 ? "CNPJ" : "CPF";
  const address = group === "rem" ? "enderReme" : "enderDest";
  return `<${group}>${tag(id, party.document)}${party.ie ? tag("IE", party.ie) : ""}${tag("xNome", testName)}<${address}>${addressXml(party.address)}${tags({ cPais: "1058", xPais: "BRASIL" })}</${address}></${group}>`;
}

export function buildCteMg(input: CteInput, number: number, now = new Date(), numericCode = String(randomInt(0, 100_000_000)).padStart(8, "0")) {
  const errors = validateCteMg(input);
  if (errors.length) throw new Error(errors.join(" "));
  if (!Number.isInteger(number) || number < 1 || number > 999_999_999 || !/^\d{8}$/.test(numericCode)) throw new Error("Numeracao do CT-e invalida.");
  const { issuer, payer, origin, destination, tax, cargo } = input;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset", hourCycle: "h23" }).formatToParts(new Date(now.getTime() - 30_000)).map(({ type, value }) => [type, value]));
  const issued = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${parts.timeZoneName.replace("GMT", "")}`;
  const keyBase = `31${parts.year.slice(-2)}${parts.month}${issuer.document}57${String(input.series).padStart(3, "0")}${String(number).padStart(9, "0")}1${numericCode}`;
  const digit = accessKeyDigit(keyBase);
  const key = `${keyBase}${digit}`;
  const qrUrl = `https://portalcte.fazenda.mg.gov.br/portalcte/sistema/qrcode.xhtml?chCTe=${key}&tpAmb=2`;
  const ibs = tax.ibsCbs?.ibsCbsCst ? calculateCteIbsCbs(tax.ibsCbs) : null;
  const documentTotal = input.freight + (Number(parts.year) >= 2027 && ibs ? ibs.ibsAmount + ibs.cbsAmount : 0);
  const icms = tax.crt === "1" ? `<ICMSSN>${tags({ CST: "90", indSN: 1 })}</ICMSSN>` : `<ICMS00>${tags({ CST: "00", vBC: money(tax.base), pICMS: money(tax.rate), vICMS: money(tax.amount) })}</ICMS00>`;
  const ibsXml = ibs ? `<IBSCBS>${tags({ CST: ibs.ibsCbsCst, cClassTrib: ibs.ibsCbsTaxClass })}<gIBSCBS>${tag("vBC", money(ibs.baseAmount))}<gIBSUF>${tags({ pIBSUF: ibs.ibsStateRate.toFixed(4), vIBSUF: money(ibs.ibsStateAmount) })}</gIBSUF><gIBSMun>${tags({ pIBSMun: ibs.ibsMunicipalRate.toFixed(4), vIBSMun: money(ibs.ibsMunicipalAmount) })}</gIBSMun>${tag("vIBS", money(ibs.ibsAmount))}<gCBS>${tags({ pCBS: ibs.cbsRate.toFixed(4), vCBS: money(ibs.cbsAmount) })}</gCBS></gIBSCBS></IBSCBS>` : "";
  const modalXml = `<rodo xmlns="${cteNamespace}">${tag("RNTRC", input.rntrc)}</rodo>`;
  const identification = tags({
    cUF: 31, cCT: numericCode, CFOP: input.cfop, natOp: input.nature, mod: 57, serie: input.series, nCT: number,
    dhEmi: issued, tpImp: 1, tpEmis: 1, cDV: digit, tpAmb: 2, tpCTe: 0, procEmi: 0, verProc: "ERP-1.0",
    cMunEnv: issuer.address.cityCode, xMunEnv: issuer.address.city, UFEnv: "MG", modal: "01", tpServ: 0,
    cMunIni: origin.cityCode, xMunIni: origin.city, UFIni: origin.state, cMunFim: destination.cityCode, xMunFim: destination.city, UFFim: destination.state,
    retira: 1, indIEToma: payer.ie === "ISENTO" ? 2 : payer.ie ? 1 : 9
  });
  const freight = tags({ vTPrest: money(input.freight), vRec: money(input.receivable) });
  const cargoInfo = tags({ vCarga: money(cargo.value), proPred: cargo.description });
  const cargoWeight = tags({ cUnid: "01", tpMed: "PESO BRUTO", qCarga: cargo.weightKg.toFixed(4) });
  const references = [...new Set(input.nfeKeys)].map((key) => `<infNFe>${tag("chave", key)}</infNFe>`).join("");
  const xml = [
    `<CTe xmlns="${cteNamespace}"><infCte versao="4.00" Id="CTe${key}">`,
    `<ide>${identification}<toma3>${tag("toma", input.payerRole === "remetente" ? 0 : 3)}</toma3></ide>`,
    `<emit>${tags({ CNPJ: issuer.document, IE: issuer.ie, xNome: issuer.name })}<enderEmit>${addressXml(issuer.address)}</enderEmit>${tag("CRT", tax.crt)}</emit>`,
    partyXml("rem", input.sender), partyXml("dest", input.recipient),
    `<vPrest>${freight}<Comp>${tags({ xNome: "Frete", vComp: money(input.freight) })}</Comp></vPrest>`,
    `<imp><ICMS>${icms}</ICMS>${ibsXml}${ibs ? tag("vTotDFe", money(documentTotal)) : ""}</imp>`,
    `<infCTeNorm><infCarga>${cargoInfo}<infQ>${cargoWeight}</infQ></infCarga><infDoc>${references}</infDoc>`,
    `<infModal versaoModal="4.00">${modalXml}</infModal></infCTeNorm></infCte>`,
    `<infCTeSupl>${tag("qrCodCTe", qrUrl)}</infCTeSupl></CTe>`
  ].join("");
  return { key, xml, modalXml, issued };
}
