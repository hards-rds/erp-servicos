export const FISCAL_SUBJECT_MAX_LENGTH = 160;

export function parseFiscalSubject(value: string): string {
  const subject = value.trim();
  if (subject.length > FISCAL_SUBJECT_MAX_LENGTH || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new Error("Assunto de e-mail invalido.");
  }
  return subject;
}

function templatesRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function fiscalSubject(templates: unknown, fallback = ""): string {
  const value = templatesRecord(templates).fiscalSubject;
  if (typeof value !== "string") return fallback;
  try {
    return parseFiscalSubject(value) || fallback;
  } catch {
    return fallback;
  }
}

export function withFiscalSubject(templates: unknown, value: string) {
  const updated = { ...templatesRecord(templates) };
  const subject = parseFiscalSubject(value);
  if (subject) updated.fiscalSubject = subject;
  else delete updated.fiscalSubject;
  return updated;
}
