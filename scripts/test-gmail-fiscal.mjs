import { buffer } from "node:stream/consumers";
import PDFDocument from "pdfkit";
import { gmailCredentials, sendWithGmail } from "../src/lib/email/gmail-transport.ts";

const mailbox = "financeiro1@mundolivre.com.br";

async function fixture(filename, title, disclaimer) {
  const pdf = new PDFDocument({ size: "A4", margin: 72 });
  const content = buffer(pdf);
  pdf.fontSize(22).text(title).moveDown();
  pdf.fontSize(14).text(disclaimer).moveDown();
  pdf.fontSize(11).text("Documento ficticio para testar anexos do ERP Mundo Livre. Nao contem dados de clientes.");
  pdf.end();
  return { filename, contentType: "application/pdf", content: await content };
}

if (process.argv.length !== 3 || process.argv[2] !== "--send") {
  console.error("Para enviar um unico teste ao financeiro, execute com --send.");
  process.exit(1);
}
const credentials = gmailCredentials();
if (!credentials || credentials.sender !== mailbox) {
  console.error(`Configure as credenciais OAuth da conta ${mailbox} antes de enviar o teste.`);
  process.exit(1);
}

const result = await sendWithGmail({
  credentials,
  to: mailbox,
  subject: "[TESTE] ERP Mundo Livre - NFS-e e boleto ficticios",
  html: "<p>Teste de envio pelo Gmail OAuth. Os dois anexos sao ficticios. Nenhum pagamento e necessario.</p>",
  attachments: await Promise.all([
    fixture("nfse-ficticia.pdf", "NFS-e ficticia", "SEM VALOR FISCAL"),
    fixture("boleto-ficticio.pdf", "Boleto ficticio", "SEM VALOR DE PAGAMENTO")
  ])
});

if (result.ok) {
  console.log(`Gmail aceitou a mensagem de teste para ${mailbox}. ID: ${result.messageId}`);
} else {
  console.error(result.error);
  process.exitCode = 1;
}
