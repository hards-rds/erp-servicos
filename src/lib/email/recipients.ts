export function parseCopyEmails(value: string | string[] | null | undefined): string[] {
  const emails = [...new Set((Array.isArray(value) ? value : String(value || "").split(/[;,\n]/))
    .map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (emails.length > 20 || emails.some((email) => !emailSchema.safeParse(email).success)) {
    throw new Error("Informe ate 20 e-mails validos, separados por virgula ou ponto e virgula.");
  }
  return emails;
}

export function copyRecipients(to: string, ...groups: Array<string[] | undefined>) {
  return parseCopyEmails(groups.flatMap((group) => group || [])).filter((email) => email !== to.trim().toLowerCase());
}

export function escapeEmailHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
}
import { z } from "zod";

const emailSchema = z.string().email();
