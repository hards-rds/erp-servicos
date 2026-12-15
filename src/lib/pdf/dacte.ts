import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { cteChild, cteValue, parseCteXml } from "../integrations/cte-sefaz-mg.ts";

// Code 128 symbol widths, from codeword 0 through stop (106).
const code128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

export function cteBarcodeWidths(key: string) {
  if (!/^\d{44}$/.test(key)) throw new Error("Chave invalida para o DACTE.");
  const pairs = key.match(/\d{2}/g)!.map(Number);
  const checksum = pairs.reduce((sum, code, index) => sum + code * (index + 1), 105) % 103;
  return [105, ...pairs, checksum, 106].map((code) => code128[code]);
}

const currency = (value: string) => value ? Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "-";

export async function buildDacte(authorizedXml: string) {
  const root = parseCteXml(authorizedXml);
  const cte = cteChild(root, "CTe");
  const inf = cteChild(cte, "infCte");
  const ide = cteChild(inf, "ide");
  const p = cteChild(cteChild(root, "protCTe"), "infProt");
  const key = cteValue(p, "chCTe");
  const protocol = cteValue(p, "nProt");
  const qrUrl = cteValue(cteChild(cte, "infCTeSupl"), "qrCodCTe");
  if (root.localName !== "cteProc" || !inf || cteValue(ide, "tpAmb") !== "2" || cteValue(p, "tpAmb") !== "2" || !["100", "150"].includes(cteValue(p, "cStat")) || !protocol || inf.getAttribute("Id") !== `CTe${key}` || qrUrl !== `https://portalcte.fazenda.mg.gov.br/portalcte/sistema/qrcode.xhtml?chCTe=${key}&tpAmb=2`) throw new Error("XML autorizado de homologacao necessario para o DACTE.");
  const qr = await QRCode.toBuffer(qrUrl, { width: 220, margin: 4 });
  const barcode = cteBarcodeWidths(key);
  const doc = new PDFDocument({ size: "A4", margin: 28, info: { Title: `DACTE ${key} - Homologacao` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const left = 28;
  const width = doc.page.width - 2 * left;
  let y = 28;
  function text(value: string, x: number, top: number, w: number, size: number, bold = false) {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor("#171717").text(value, x, top, { width: w, lineGap: 1 });
  }
  function frame(top: number, height: number) { doc.lineWidth(0.5).strokeColor("#555555").rect(left, top, width, height).stroke(); }
  function band(label: string, value: string, height = 36) {
    const bodyHeight = doc.font("Helvetica").fontSize(9).heightOfString(value, { width: width - 14, lineGap: 1 });
    height = Math.max(height, Math.ceil(bodyHeight) + 22);
    if (y + height > doc.page.height - 40) {
      doc.addPage();
      y = 28;
      text(`DACTE ${key} | HOMOLOGACAO - SEM VALOR FISCAL`, left, y, width, 9, true);
      y += 18;
    }
    frame(y, height);
    text(label, left + 7, y + 5, width - 14, 8, true);
    text(value, left + 7, y + 17, width - 14, 9);
    y += height;
  }
  function party(group: string, address: string, title: string) {
    const party = cteChild(inf, group);
    const a = cteChild(party, address);
    const location = [cteValue(a, "xLgr"), cteValue(a, "nro"), cteValue(a, "xBairro"), `${cteValue(a, "xMun")}/${cteValue(a, "UF")}`, `CEP ${cteValue(a, "CEP")}`].filter(Boolean).join(" | ");
    band(title, `${cteValue(party, "xNome")}\n${cteValue(party, "CNPJ") || cteValue(party, "CPF")}   IE ${cteValue(party, "IE") || "-"}\n${location}`, 58);
  }

  frame(y, 35);
  text("DECLARO QUE RECEBI OS VOLUMES DESTE CONHECIMENTO EM PERFEITO ESTADO", left + 7, y + 5, width - 14, 8, true);
  text(`CT-e ${cteValue(ide, "nCT")}   Serie ${cteValue(ide, "serie")}   Recebimento: ____/____/______   Assinatura: ___________________`, left + 7, y + 19, width - 14, 9);
  y += 42;
  band("DACTE | Documento Auxiliar do Conhecimento de Transporte Eletronico", "AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL", 37);
  party("emit", "enderEmit", "EMITENTE");
  band("IDENTIFICACAO", `Modelo 57 | Rodoviario | Servico normal | Serie ${cteValue(ide, "serie")} | Numero ${cteValue(ide, "nCT")} | Emissao ${cteValue(ide, "dhEmi")}`);
  frame(y, 94);
  text("CHAVE DE ACESSO", left + 7, y + 5, width - 14, 8, true);
  let x = left + 12;
  doc.fillColor("black");
  for (const pattern of barcode) {
    [...pattern].forEach((unit, index) => {
      const bar = Number(unit) * 1.15;
      if (index % 2 === 0) doc.rect(x, y + 19, bar, 27).fill();
      x += bar;
    });
  }
  text(key.match(/.{4}/g)!.join(" "), left + 7, y + 51, width - 110, 9);
  text(`Protocolo ${protocol} | ${cteValue(p, "dhRecbto")}`, left + 7, y + 68, width - 110, 9);
  doc.image(qr, left + width - 89, y + 5, { width: 82 });
  y += 94;
  band("PRESTACAO", `${cteValue(ide, "xMunIni")}/${cteValue(ide, "UFIni")}  >  ${cteValue(ide, "xMunFim")}/${cteValue(ide, "UFFim")} | CFOP ${cteValue(ide, "CFOP")} | ${cteValue(ide, "natOp")}`, 42);
  const payerRole = cteValue(cteChild(ide, "toma3"), "toma");
  party("rem", "enderReme", payerRole === "0" ? "REMETENTE / TOMADOR" : "REMETENTE");
  party("dest", "enderDest", payerRole === "3" ? "DESTINATARIO / TOMADOR" : "DESTINATARIO");
  const norm = cteChild(inf, "infCTeNorm");
  const cargo = cteChild(norm, "infCarga");
  const transport = cteChild(cteChild(norm, "infModal"), "rodo");
  band("CARGA E MODAL RODOVIARIO", `${cteValue(cargo, "proPred")} | Valor ${currency(cteValue(cargo, "vCarga"))} | Peso bruto ${Number(cteValue(cteChild(cargo, "infQ"), "qCarga")).toLocaleString("pt-BR")} kg | RNTRC ${cteValue(transport, "RNTRC")}`, 43);
  const values = cteChild(inf, "vPrest");
  band("VALORES DA PRESTACAO", `Frete ${currency(cteValue(values, "vTPrest"))}     A receber ${currency(cteValue(values, "vRec"))}`);
  const icms = cteChild(cteChild(inf, "imp"), "ICMS");
  const fullIcms = cteChild(icms, "ICMS00");
  band("ICMS", fullIcms ? `CST 00 | Base ${currency(cteValue(fullIcms, "vBC"))} | Aliquota ${cteValue(fullIcms, "pICMS")}% | Valor ${currency(cteValue(fullIcms, "vICMS"))}` : "Simples Nacional | CST 90");
  const nfe = Array.from(cteChild(norm, "infDoc")?.getElementsByTagName("infNFe") || []).map((item) => cteValue(item, "chave"));
  for (let offset = 0; offset < nfe.length; offset += 4) {
    const keys = nfe.slice(offset, offset + 4);
    const height = 22 + keys.length * 12;
    band("NF-e VINCULADAS", keys.join("\n"), height);
  }
  doc.end();
  return done;
}
