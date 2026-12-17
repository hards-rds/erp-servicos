import { randomInt } from "node:crypto";
import { isValidCnpj, isValidCpfOrCnpj, onlyDigits } from "../../lib/validations/br-documents.ts";
import { accessKeyDigit } from "./nfe-key.ts";
import type { CteCity, CteParty } from "./cte-mg.ts";

export const mdfeNamespace = "http://www.portalfiscal.inf.br/mdfe";
export const mdfePilotCompany = "464d6c9f-7d2d-4fb0-95a2-3261600396b1";
export const mdfePilotSeries = 801;
export const mdfeClosureType = "110112";
export const mdfePilotEnabled = (company: string, env: Readonly<Record<string, string | undefined>> = process.env) => company === mdfePilotCompany && env.MDFE_MG_HOMOLOGATION === "true";
const states: Record<string, string> = { RO: "11", AC: "12", AM: "13", RR: "14", PA: "15", AP: "16", TO: "17", MA: "21", PI: "22", CE: "23", RN: "24", PB: "25", PE: "26", AL: "27", SE: "28", BA: "29", MG: "31", ES: "32", RJ: "33", SP: "35", PR: "41", SC: "42", RS: "43", MS: "50", MT: "51", GO: "52", DF: "53" };

export const mdfeAxles = { "01": "Truck", "02": "Toco", "03": "Cavalo mecânico", "04": "Van", "05": "Utilitário", "06": "Outros" };
export const mdfeBodies = { "00": "Não se aplica", "01": "Aberta", "02": "Fechada / baú", "03": "Graneleira", "04": "Porta-contêiner", "05": "Sider" };
export const mdfeCargoTypes = { "01": "Granel sólido", "02": "Granel líquido", "03": "Frigorificada", "04": "Conteinerizada", "05": "Carga geral", "06": "Neogranel" };
export const mdfeFields = ["axles", "body", "trailerBody", "cargoType", "ncm", "originZip", "destinationZip", "route", "ciot", "ciotIssuer", "insurer", "insurerDocument", "policy", "endorsement", "pix", "due", "tollProvider", "tollProof", "tollValue", "tollMode", "tollCategory"] as const;
export type MdfeFields = Record<typeof mdfeFields[number], string>;

export type MdfeSource = {
  cteKey: string; origin: CteCity; destination: CteCity; issuer: CteParty; rntrc: string;
  payer: string; freight: number; cargo: { description: string; value: number; weightKg: number };
};
type Vehicle = { plate: string; renavam: string; uf: string; tare: number; capacity: number | null };
export type MdfeInput = MdfeSource & {
  vehicle: Vehicle; trailer?: Vehicle; driver: { name: string; cpf: string }; fields: MdfeFields;
};

export function mdfeTimestamp(date: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset", hourCycle: "h23" }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${p.timeZoneName.replace("GMT", "")}`;
}

const routeStates = (route: string) => route.toUpperCase().split(/[\s,;]+/).filter(Boolean);
const validCity = (p: CteCity) => Object.hasOwn(states, p.state) && /^\d{7}$/.test(p.cityCode) && p.cityCode.startsWith(states[p.state]) && p.city.length >= 2 && p.city.length <= 60;
const inRange = (n: number, max: number) => Number.isFinite(n) && n > 0 && n <= max;
const validText = (s: string, min: number, max: number) => s.length >= min && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const tollAmount = (s: string) => /^\d{1,13}(?:[.,]\d{1,2})?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
const usesToll = (f: MdfeFields) => Boolean(f.tollProvider || f.tollProof || f.tollValue || f.tollMode || f.tollCategory);
export const validMdfeKey = (s: string) => /^31\d{18}58\d{22}$/.test(s) && s.at(-1) === String(accessKeyDigit(s.slice(0, -1)));

export function validateMdfe(input: MdfeInput) {
  const { fields: f, issuer, origin, destination, driver, vehicle, trailer, cargo } = input;
  const issues: string[] = [];
  if (!/^31\d{18}57\d{22}$/.test(input.cteKey) || input.cteKey.slice(6, 20) !== issuer.document || input.cteKey.at(-1) !== String(accessKeyDigit(input.cteKey.slice(0, -1)))) issues.push("Confira o CT-e autorizado em homologação.");
  if (!validCity(origin) || !validCity(destination) || origin.state !== "MG" || origin.cityCode === destination.cityCode) issues.push("O piloto exige início em MG e municípios de carga e descarga distintos.");
  if (!isValidCnpj(issuer.document) || !/^\d{13}$/.test(issuer.ie) || issuer.address.state !== "MG" || !/^\d{8}$/.test(input.rntrc)) issues.push("Confira CNPJ, inscrição estadual e RNTRC do emitente.");
  if (!isValidCpfOrCnpj(input.payer) || !inRange(input.freight, 9_999_999_999_999.99)) issues.push("Confira o tomador e o valor do frete no CT-e.");
  if (!inRange(cargo.value, 9_999_999_999_999.99) || !inRange(cargo.weightKg, 99_999_999_999) || !validText(cargo.description, 1, 120)) issues.push("Confira descrição, valor e peso da carga no CT-e.");
  if (driver.cpf.length !== 11 || !isValidCpfOrCnpj(driver.cpf) || !validText(driver.name, 2, 60)) issues.push("Confira o nome e o CPF no cadastro do motorista.");
  for (const v of trailer ? [vehicle, trailer] : [vehicle]) {
    if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(v.plate) || !Object.hasOwn(states, v.uf) || (v.renavam && !/^\d{9,11}$/.test(v.renavam)) || !Number.isInteger(v.tare) || !inRange(v.tare, 999999) || (v.capacity !== null && (!Number.isInteger(v.capacity) || !inRange(v.capacity, 999999)))) issues.push(`Confira placa, UF, tara e capacidade de ${v.plate || "veículo"} no cadastro da frota.`);
  }
  if (trailer && trailer.capacity === null) issues.push("Informe a capacidade do reboque no cadastro da frota.");
  if (f.axles === "03" && !trailer) issues.push("Vincule um reboque à viagem para emitir com cavalo mecânico.");
  if (!Object.hasOwn(mdfeAxles, f.axles) || !Object.hasOwn(mdfeBodies, f.body) || (trailer && !Object.hasOwn(mdfeBodies, f.trailerBody))) issues.push("Selecione o rodado e a carroceria fiscal.");
  if (!Object.hasOwn(mdfeCargoTypes, f.cargoType) || !/^\d{8}$/.test(f.ncm) || f.ncm === "00000000") issues.push("Informe o tipo e o NCM do produto predominante.");
  if (!/^\d{8}$/.test(onlyDigits(f.originZip)) || !/^\d{8}$/.test(onlyDigits(f.destinationZip))) issues.push("Informe os CEPs de carregamento e descarregamento.");
  const route = routeStates(f.route);
  if (route.length > 25 || new Set(route).size !== route.length || route.some((uf) => !Object.hasOwn(states, uf) || uf === origin.state || uf === destination.state)) issues.push("Confira as UFs intermediárias do percurso.");
  if (!/^\d{12}$/.test(f.ciot) || /^0+$/.test(f.ciot) || !isValidCpfOrCnpj(onlyDigits(f.ciotIssuer))) issues.push("Informe o CIOT e o CPF/CNPJ de quem o gerou.");
  if (!validText(f.insurer, 1, 30) || !isValidCnpj(onlyDigits(f.insurerDocument)) || !validText(f.policy, 1, 20) || !validText(f.endorsement, 1, 40)) issues.push("Confira os dados do seguro da transportadora e a averbação.");
  if (!validText(f.pix, 2, 60) || (f.due && !validDate(f.due))) issues.push("Confira a chave Pix do frete e, para pagamento a prazo, o vencimento.");
  if (usesToll(f) && (!isValidCnpj(onlyDigits(f.tollProvider)) || !validText(f.tollProof, 1, 20) || !inRange(tollAmount(f.tollValue), 9_999_999_999_999.99) || !/^(01|04)$/.test(f.tollMode) || !/^(02|04|06|07|08|10|11|12|13|14)$/.test(f.tollCategory))) issues.push("Preencha todos os dados do vale-pedágio ou deixe o grupo vazio quando não houver.");
  return issues;
}

const escapeXml = (value: unknown) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const tags = (v: Record<string, string | number>) => Object.entries(v).map(([key, value]) => `<${key}>${escapeXml(value)}</${key}>`).join("");
const cpfCnpj = (s: string) => tags({ [s.length === 11 ? "CPF" : "CNPJ"]: s });
const vehicleTags = (v: Vehicle) => tags({ placa: v.plate, ...(v.renavam ? { RENAVAM: v.renavam } : {}), tara: v.tare, ...(v.capacity !== null ? { capKG: v.capacity } : {}) });

export function buildMdfe(input: MdfeInput, number: number, now = new Date(), numericCode = String(randomInt(0, 100_000_000)).padStart(8, "0")) {
  const problems = validateMdfe(input);
  if (problems.length) throw new Error(problems.join(" "));
  if (!Number.isInteger(number) || !inRange(number, 999_999_999) || !/^\d{8}$/.test(numericCode)) throw new Error("Numeração MDF-e inválida.");
  const { issuer, origin, destination, payer, freight, cargo, fields: f } = input;
  const a = issuer.address;
  const date = mdfeTimestamp(new Date(now.getTime() - 30_000));
  const base = `31${date.slice(2, 7).replace("-", "")}${issuer.document}58${mdfePilotSeries}${String(number).padStart(9, "0")}1${numericCode}`;
  const digit = accessKeyDigit(base);
  const key = base + digit;
  const amount = freight.toFixed(2);
  const payment = `<infPag>${cpfCnpj(payer)}<Comp>${tags({ tpComp: "04", vComp: amount })}</Comp>${tags({ vContrato: amount, indPag: f.due ? 1 : 0 })}${f.due ? `<infPrazo>${tags({ nParcela: "001", dVenc: f.due, vParcela: amount })}</infPrazo>` : ""}<infBanc>${tags({ PIX: f.pix })}</infBanc></infPag>`;
  const toll = usesToll(f) ? `<valePed><disp>${tags({ CNPJForn: onlyDigits(f.tollProvider), [payer.length === 11 ? "CPFPg" : "CNPJPg"]: payer, nCompra: f.tollProof, vValePed: tollAmount(f.tollValue).toFixed(2), tpValePed: f.tollMode })}</disp>${tags({ categCombVeic: f.tollCategory })}</valePed>` : "";
  const rodo = `<rodo><infANTT>${tags({ RNTRC: input.rntrc })}<infCIOT>${tags({ CIOT: f.ciot })}${cpfCnpj(onlyDigits(f.ciotIssuer))}</infCIOT>${toll}<infContratante>${cpfCnpj(payer)}</infContratante>${payment}</infANTT><veicTracao>${vehicleTags(input.vehicle)}<condutor>${tags({ xNome: input.driver.name, CPF: input.driver.cpf })}</condutor>${tags({ tpRod: f.axles, tpCar: f.body, UF: input.vehicle.uf })}</veicTracao>${input.trailer ? `<veicReboque>${vehicleTags(input.trailer)}${tags({ tpCar: f.trailerBody, UF: input.trailer.uf })}</veicReboque>` : ""}</rodo>`;
  return { key, xml: [
    `<MDFe xmlns="${mdfeNamespace}"><infMDFe Id="MDFe${key}" versao="3.00">`,
    `<ide>${tags({ cUF: 31, tpAmb: 2, tpEmit: 1, mod: 58, serie: mdfePilotSeries, nMDF: number, cMDF: numericCode, cDV: digit, modal: 1, dhEmi: date, tpEmis: 1, procEmi: 0, verProc: "ERP-1.0", UFIni: origin.state, UFFim: destination.state })}<infMunCarrega>${tags({ cMunCarrega: origin.cityCode, xMunCarrega: origin.city })}</infMunCarrega>${routeStates(f.route).map((uf) => `<infPercurso>${tags({ UFPer: uf })}</infPercurso>`).join("")}</ide>`,
    `<emit>${tags({ CNPJ: issuer.document, IE: issuer.ie, xNome: issuer.name })}<enderEmit>${tags({ xLgr: a.street, nro: a.number, ...(a.complement ? { xCpl: a.complement } : {}), xBairro: a.district, cMun: a.cityCode, xMun: a.city, CEP: a.zipCode, UF: a.state })}</enderEmit></emit>`,
    `<infModal versaoModal="3.00">${rodo}</infModal><infDoc><infMunDescarga>${tags({ cMunDescarga: destination.cityCode, xMunDescarga: destination.city })}<infCTe>${tags({ chCTe: input.cteKey })}</infCTe></infMunDescarga></infDoc>`,
    `<seg><infResp><respSeg>1</respSeg></infResp><infSeg>${tags({ xSeg: f.insurer, CNPJ: onlyDigits(f.insurerDocument) })}</infSeg>${tags({ nApol: f.policy, nAver: f.endorsement })}</seg>`,
    `<prodPred>${tags({ tpCarga: f.cargoType, xProd: cargo.description, NCM: f.ncm })}<infLotacao><infLocalCarrega>${tags({ CEP: onlyDigits(f.originZip) })}</infLocalCarrega><infLocalDescarrega>${tags({ CEP: onlyDigits(f.destinationZip) })}</infLocalDescarrega></infLotacao></prodPred>`,
    `<tot>${tags({ qCTe: 1, vCarga: cargo.value.toFixed(2), cUnid: "01", qCarga: cargo.weightKg.toFixed(4) })}</tot></infMDFe>`,
    `<infMDFeSupl>${tags({ qrCodMDFe: `https://dfe-portal.svrs.rs.gov.br/mdfe/qrCode?chMDFe=${key}&tpAmb=2` })}</infMDFeSupl></MDFe>`
  ].join("") };
}

export function buildMdfeClosure(key: string, protocol: string, municipality: string, now = new Date()) {
  if (!validMdfeKey(key) || !/^\d{15}$/.test(protocol) || !/^\d{7}$/.test(municipality) || !Object.values(states).includes(municipality.slice(0, 2))) throw new Error("Dados de encerramento inválidos.");
  // Keep the event clock behind SEFAZ without backdating the date of unloading.
  const timestamp = mdfeTimestamp(new Date(now.getTime() - 30_000));
  return `<eventoMDFe xmlns="${mdfeNamespace}" versao="3.00"><infEvento Id="ID${mdfeClosureType}${key}01">${tags({ cOrgao: 31, tpAmb: 2, CNPJ: key.slice(6, 20), chMDFe: key, dhEvento: timestamp, tpEvento: mdfeClosureType, nSeqEvento: 1 })}<detEvento versaoEvento="3.00"><evEncMDFe>${tags({ descEvento: "Encerramento", nProt: protocol, dtEnc: mdfeTimestamp(now).slice(0, 10), cUF: municipality.slice(0, 2), cMun: municipality })}</evEncMDFe></detEvento></infEvento></eventoMDFe>`;
}
