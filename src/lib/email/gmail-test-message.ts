import { buffer } from "node:stream/consumers";
import type { Attachment } from "./fiscal-transports";

export const GMAIL_TEST_RECIPIENT = "financeiro1@mundolivre.com.br";

async function fixture(filename: string, title: string, disclaimer: string): Promise<Attachment> {
  const { default: PDFDocument } = await import("pdfkit");
  const pdf = new PDFDocument({ size: "A4", margin: 72 });
  const content = buffer(pdf);
  pdf.fontSize(22).text(title).moveDown();
  pdf.fontSize(14).text(disclaimer).moveDown();
  pdf.fontSize(11).text("Documento ficticio para testar anexos do ERP Mundo Livre. Nao contem dados de clientes.");
  pdf.end();
  return { filename, contentType: "application/pdf", content: await content };
}

export async function gmailTestMessage() {
  return {
    to: GMAIL_TEST_RECIPIENT,
    subject: "[TESTE] ERP Mundo Livre - NFS-e e boleto ficticios",
    html: "<p>Teste de envio pelo Gmail OAuth. Os dois anexos sao ficticios. Nenhum pagamento e necessario.</p>",
    attachments: await Promise.all([
      fixture("nfse-ficticia.pdf", "NFS-e ficticia", "SEM VALOR FISCAL"),
      fixture("boleto-ficticio.pdf", "Boleto ficticio", "SEM VALOR DE PAGAMENTO")
    ])
  };
}
