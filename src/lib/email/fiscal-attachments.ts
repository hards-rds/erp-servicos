import { buildFiscalEmailAttachmentNames } from "../files/download-name.ts";
import type { Attachment } from "./fiscal-transports.ts";

export function buildFiscalEmailAttachments({ clientName, competence, danfse, boletoPdf }: {
  clientName: string | null | undefined;
  competence: string;
  danfse: { number: string; content: Buffer; authorizedXml: string };
  boletoPdf?: Buffer;
}): Attachment[] {
  const names = buildFiscalEmailAttachmentNames({ clientName, nfseNumber: danfse.number, competence });
  const attachments = [
    { filename: names.danfse, content: danfse.content, contentType: "application/pdf" },
    { filename: names.xml, content: Buffer.from(danfse.authorizedXml, "utf8"), contentType: "application/xml" }
  ];
  if (boletoPdf) attachments.push({ filename: names.boleto, content: boletoPdf, contentType: "application/pdf" });
  return attachments;
}
