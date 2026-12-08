import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import test from "node:test";
import {
  extractAuthorizedNfseIdentity,
  findAuthorizedNfseXml,
  resolveOfficialNfseNumber
} from "../src/lib/fiscal/nfse-xml.ts";
import { buildGovernmentDanfsePdf } from "../src/lib/pdf/government-danfse.ts";
import { buildFiscalEmailAttachments } from "../src/lib/email/fiscal-attachments.ts";
import {
  buildAttachmentContentDisposition,
  buildDanfseDownloadFileName,
  buildFiscalEmailAttachmentNames
} from "../src/lib/files/download-name.ts";

const accessKey = "12345678901234567890123456789012345678901234567890";
const authorizedXml = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse">
  <infNFSe Id="NFS${accessKey}">
    <nNFSe>123</nNFSe><dhProc>2026-08-19T14:30:00-03:00</dhProc><cStat>100</cStat>
    <xLocEmi>Uberlandia</xLocEmi><ambGer>SEFIN Nacional</ambGer><xTribNac>Suporte tecnico</xTribNac>
    <emit><CNPJ>26704175000173</CNPJ><IM>12345</IM><xNome>Mundo Livre Tecnologia</xNome><enderNac><cMun>3170206</cMun><CEP>38400000</CEP></enderNac><xLgr>Rua Teste</xLgr><nro>100</nro><xBairro>Centro</xBairro></emit>
    <DPS><infDPS><tpAmb>1</tpAmb><dhEmi>2026-08-19T14:29:00-03:00</dhEmi><serie>900</serie><nDPS>321</nDPS><dCompet>2026-08-01</dCompet><tpEmit>1</tpEmit>
      <prest><fone>34999999999</fone><email>fiscal@mundolivre.com.br</email><regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN></regTrib></prest>
      <toma><CNPJ>35039173000106</CNPJ><xNome>Saber Contabil LTDA</xNome><end><endNac><cMun>3170206</cMun><CEP>38400000</CEP></endNac><xLgr>Av Cliente</xLgr><nro>10</nro><xBairro>Centro</xBairro></end><email>cliente@example.com</email></toma>
      <serv><locPrest><cLocPrestacao>3170206</cLocPrestacao></locPrest><cServ><cTribNac>010701</cTribNac><cTribMun>001</cTribMun><xDescServ>Prestacao de servicos em rede de computadores e sistemas.</xDescServ><cNBS>123456789</cNBS></cServ></serv>
      <valores><vServPrest><vServ>1175.00</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><totTrib><pTotTrib><pTotTribFed>13.45</pTotTribFed><pTotTribEst>0.00</pTotTribEst><pTotTribMun>3.05</pTotTribMun></pTotTrib></totTrib></trib></valores>
    </infDPS></DPS>
    <valores><vBC>1175.00</vBC><pAliqAplic>3.05</pAliqAplic><vISSQN>35.84</vISSQN><vLiq>1175.00</vLiq></valores>
  </infNFSe>
</NFSe>`;

test("extrai o XML autorizado aninhado e compactado no retorno da SEFIN", () => {
  const payload = { retorno: { nfseXmlGZipB64: gzipSync(Buffer.from(authorizedXml)).toString("base64") } };
  assert.equal(findAuthorizedNfseXml(payload), authorizedXml);
  assert.deepEqual(extractAuthorizedNfseIdentity(payload), { number: "123", accessKey });
  assert.equal(resolveOfficialNfseNumber(null, payload), "123");
  assert.equal(resolveOfficialNfseNumber("456", payload), "456");
});

test("gera DANFSe v2.0 em PDF a partir do XML autorizado", async () => {
  const pdf = await buildGovernmentDanfsePdf(authorizedXml);
  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.ok(pdf.length > 5000);
});

test("nomeia o download do DANFSe com o cliente e o numero oficial", () => {
  const fileName = buildDanfseDownloadFileName("Otica Sao Jose Ltda.", "123/2026");
  assert.equal(fileName, "Otica-Sao-Jose-Ltda-NFSe-123-2026.pdf");
  assert.equal(
    buildAttachmentContentDisposition("Ótica-São-José-NFSe-123.pdf"),
    "attachment; filename=\"Otica-Sao-Jose-NFSe-123.pdf\"; filename*=UTF-8''%C3%93tica-S%C3%A3o-Jos%C3%A9-NFSe-123.pdf"
  );
});

test("nomeia DANFSe, XML e boleto com cliente, numero da nota e competencia", () => {
  const input = { clientName: "\u00d3tica S\u00e3o Jos\u00e9 / Ltda.", nfseNumber: "315", competence: "2026-12" };
  const names = buildFiscalEmailAttachmentNames(input);
  assert.deepEqual(names, {
    danfse: "Otica-Sao-Jose-Ltda-NFSe-315-2026-12.pdf",
    xml: "Otica-Sao-Jose-Ltda-NFSe-315-2026-12.xml",
    boleto: "Otica-Sao-Jose-Ltda-Boleto-NFSe-315-2026-12.pdf"
  });
  assert.notEqual(buildFiscalEmailAttachmentNames({ ...input, nfseNumber: "316" }).boleto, names.boleto);
});

test("anexa o XML autorizado sem reformatar junto ao DANFSe, com ou sem boleto", () => {
  const payload = { retorno: { nfseXmlGZipB64: gzipSync(Buffer.from(authorizedXml)).toString("base64") } };
  const input = { clientName: "Cliente", competence: "2026-12", danfse: {
    number: "123", content: Buffer.from("%PDF-danfse"), authorizedXml: findAuthorizedNfseXml(payload)
  } };
  const attachments = buildFiscalEmailAttachments(input);
  assert.deepEqual(attachments, [
    { filename: "Cliente-NFSe-123-2026-12.pdf", content: input.danfse.content, contentType: "application/pdf" },
    { filename: "Cliente-NFSe-123-2026-12.xml", content: Buffer.from(authorizedXml), contentType: "application/xml" }
  ]);
  const boletoPdf = Buffer.from("%PDF-boleto");
  assert.deepEqual(buildFiscalEmailAttachments({ ...input, boletoPdf }), [
    ...attachments, { filename: "Cliente-Boleto-NFSe-123-2026-12.pdf", content: boletoPdf, contentType: "application/pdf" }
  ]);
});

test("nomes de anexos nao incluem caminhos ou quebras de linha e aceitam dados ausentes", () => {
  const names = buildFiscalEmailAttachmentNames({ clientName: '../"Cliente"\r\n', nfseNumber: "315/2026", competence: "../2026-12" });
  assert.equal(names.danfse, "Cliente-NFSe-315-2026-sem-competencia.pdf");
  assert.match(names.boleto, /^[a-zA-Z0-9._-]+\.pdf$/);
  assert.equal(buildFiscalEmailAttachmentNames({ clientName: null, nfseNumber: "", competence: "2026-12" }).danfse,
    "Cliente-NFSe-sem-numero-2026-12.pdf");
});

test("empacota as fontes padrao do PDFKit nas rotas que geram DANFSe", () => {
  const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.match(config, /serverExternalPackages: \["pdfkit"\]/);
  for (const route of ["danfse", "emitir", "enviar-email"]) {
    assert.match(config, new RegExp(`/api/fiscal/nfse/${route}`));
  }
  for (const route of ["/api/billing/inter/recorrentes", "/api/billing/inter/import", "/api/cron/recorrencias"]) {
    assert.ok(config.includes(`"${route}": ["./node_modules/pdfkit/js/data/*.afm"]`));
  }
  assert.match(config, /node_modules\/pdfkit\/js\/data\/\*\.afm/);
});

test("DANFSe segue as secoes fiscais do layout nacional v2", () => {
  const source = readFileSync(new URL("../src/lib/pdf/government-danfse.ts", import.meta.url), "utf8");
  for (const section of [
    "DESTINATARIO DA OPERACAO",
    "TRIBUTACAO MUNICIPAL (ISSQN)",
    "TRIBUTACAO FEDERAL (EXCETO CBS)",
    "TRIBUTACAO IBS/CBS",
    "VALOR TOTAL DA NFS-e",
    "DATA CIENTIFICACAO",
    "IDENTIFICACAO E ASSINATURA"
  ]) {
    assert.match(source, new RegExp(section.replace(/[()]/g, "\\$&")));
  }
});

test("fila fiscal permite selecionar e emitir varias notas", () => {
  const component = readFileSync(new URL("../src/components/fiscal/nfse-batch-queue.tsx", import.meta.url), "utf8");
  const issuedComponent = readFileSync(new URL("../src/components/fiscal/issued-nfse-table.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/app/(dashboard)/fiscal/emissao-nfse/page.tsx", import.meta.url), "utf8");
  assert.match(component, /Selecionar todas as notas da fila/);
  assert.match(component, /Emitir selecionadas/);
  assert.match(component, /selectedIds\.length/);
  assert.match(component, /\/api\/fiscal\/nfse\/emitir/);
  assert.match(component, /productionConfirmed/);
  assert.match(component, /className="nfse-queue-table"/);
  assert.match(component, /className="nfse-queue-text"/);
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.nfse-queue-table \{[\s\S]*?table-layout: fixed;[\s\S]*?min-width: 0;/);
  assert.match(css, /\.nfse-queue-text \{[\s\S]*?-webkit-line-clamp: 2;/);
  assert.match(page, /permission_action: "emitir"/);
  assert.match(issuedComponent, /Atualizar PDF/);
});

test("emissao, envio manual e reenvio com boleto usam os mesmos anexos fiscais", () => {
  const form = readFileSync(new URL("../src/components/fiscal/nfse-process-form.tsx", import.meta.url), "utf8");
  const batch = readFileSync(new URL("../src/components/fiscal/nfse-batch-queue.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/fiscal/nfse/emitir/route.ts", import.meta.url), "utf8");
  const resendRoute = readFileSync(new URL("../src/app/api/fiscal/nfse/enviar-email/route.ts", import.meta.url), "utf8");
  const flow = readFileSync(new URL("../src/server/services/contract-recurring-flow.ts", import.meta.url), "utf8");
  const interDelivery = readFileSync(new URL("../src/server/services/inter-billing-delivery.ts", import.meta.url), "utf8");

  assert.match(form, /name="issueCharge"/);
  assert.match(form, /Incluir boleto do Banco Inter no e-mail fiscal com o DANFSe e o XML/);
  assert.match(batch, /formData\.set\("issueCharge", "true"\)/);
  assert.match(route, /permission_module: "financeiro\.cobrancas"/);
  assert.match(route, /tenantHasFeature\(profile\.tenant_id, "api_integrations"\)/);
  assert.match(route, /ensureContractCharge/);
  assert.match(route, /processInterCharge/);
  assert.match(route, /getInterChargePdfWithRetry/);
  for (const source of [route, resendRoute, interDelivery]) {
    assert.match(source, /attachments: buildFiscalEmailAttachments\(\{[^}]*danfse: generated, boletoPdf/);
  }
  assert.match(route, /if \(!emailResult\.ok\) throw/);
  assert.match(resendRoute, /issueChargeRequested === true/);
  assert.match(resendRoute, /getStoredInterChargePdf/);
  assert.match(flow, /\.eq\("financial_entry_id", entry\.entryId\)/);
  assert.match(flow, /\.neq\("status", "cancelada"\)/);
});

test("notas emitidas permitem selecionar e baixar varios PDFs em ZIP", () => {
  const component = readFileSync(new URL("../src/components/fiscal/issued-nfse-table.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/app/(dashboard)/fiscal/notas-emitidas/page.tsx", import.meta.url), "utf8");
  const packageJson = readFileSync(new URL("../package.json", import.meta.url), "utf8");

  assert.match(component, /Selecionar todas as notas emitidas/);
  assert.match(component, /Baixar selecionadas/);
  assert.match(component, /new JSZip\(\)/);
  assert.match(component, /Math\.min\(4, selectedDocuments\.length\)/);
  assert.match(component, /\/api\/fiscal\/nfse\/danfse\?id=/);
  assert.match(component, /notas-fiscais-\$\{competence\}\.zip/);
  assert.match(component, /buildDanfseDownloadFileName/);
  assert.match(page, /<IssuedNfseTable/);
  assert.match(packageJson, /"jszip": "\^3\.10\.1"/);
});
