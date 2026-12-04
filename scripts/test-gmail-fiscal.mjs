import { gmailCredentials, sendWithGmail } from "../src/lib/email/gmail-transport.ts";
import { GMAIL_TEST_RECIPIENT as mailbox, gmailTestMessage } from "../src/lib/email/gmail-test-message.ts";

if (process.argv.length !== 3 || process.argv[2] !== "--send") {
  console.error("Para enviar um unico teste ao financeiro, execute com --send.");
  process.exit(1);
}
const credentials = gmailCredentials();
if (!credentials || credentials.sender !== mailbox) {
  console.error(`Configure as credenciais OAuth da conta ${mailbox} antes de enviar o teste.`);
  process.exit(1);
}

const result = await sendWithGmail({ credentials, ...await gmailTestMessage() });

if (result.ok) {
  console.log(`Gmail aceitou a mensagem de teste para ${mailbox}. ID: ${result.messageId}`);
} else {
  console.error(result.error);
  process.exitCode = 1;
}
