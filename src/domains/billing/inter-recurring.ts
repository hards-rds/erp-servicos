export type ImportEntry = {
  id: string; clientId: string; document: string; clientName: string; fiscalEmail: string;
  dueDate: string; amount: number; competence: string; status: string;
};
export type ImportCharge = {
  externalId: string; payerDocument: string; payerName: string; dueDate: string; amount: number; situation: string;
};
export type ImportNote = { id: string; entryId: string; clientId: string; competence: string; amount: number; status: string };
export type ImportLink = { id: string; externalId: string | null; entryId: string; status: string };
export type InterBillingMatch = {
  externalId: string; payerName: string; payerDocument: string; dueDate: string; amount: number;
  entryId: string | null; documentId: string | null; chargeId: string | null; fiscalEmail: string;
  canImport: boolean; reason: string;
};

export function moneyCents(value: number) { return Number.isFinite(value) ? Math.round(value * 100) : -1; }
const digits = (value: string) => value.replace(/\D/g, "");
export function matchesInterEntry(charge: ImportCharge, entry: ImportEntry, competence: string) {
  const document = digits(charge.payerDocument);
  return [11, 14].includes(document.length) && document === digits(entry.document)
    && moneyCents(charge.amount) > 0 && moneyCents(charge.amount) === moneyCents(entry.amount)
    && charge.dueDate === entry.dueDate && entry.competence === competence && entry.status !== "cancelado";
}

export function matchInterBilling(charges: ImportCharge[], entries: ImportEntry[], notes: ImportNote[], links: ImportLink[], competence: string): InterBillingMatch[] {
  const unique = [...new Map(charges.map((charge) => [charge.externalId, charge])).values()];
  return unique.map((charge) => {
    const result: InterBillingMatch = { ...charge, entryId: null, documentId: null, chargeId: null, fiscalEmail: "", canImport: false, reason: "" };
    if (!["A_RECEBER", "EMABERTO", "EM_ABERTO", "ATIVO", "ATIVA", "VENCIDO", "VENCIDA", "ATRASADO", "EMITIDO", "EMITIDA", "REGISTRADO", "REGISTRADA"].includes(charge.situation.toUpperCase())) {
      return { ...result, reason: "Boleto pago, cancelado ou com situacao nao elegivel para cobranca." };
    }
    const activeLinks = links.filter((link) => link.status !== "cancelada");
    const confirmedLinks = activeLinks.filter((link) => link.externalId === charge.externalId);
    if (confirmedLinks.length > 1) return { ...result, reason: "O boleto possui mais de um vinculo ativo. Confira o financeiro." };
    const confirmedEntryId = confirmedLinks[0]?.entryId;
    const candidates = entries.filter((entry) => (!confirmedEntryId || entry.id === confirmedEntryId) && matchesInterEntry(charge, entry, competence));
    if (candidates.length !== 1) return { ...result, reason: candidates.length ? "Mais de uma entrada corresponde ao boleto. Confira os contratos." : "Sem entrada com o mesmo CPF/CNPJ, valor e vencimento nesta competencia." };
    const entry = candidates[0];
    if (unique.filter((other) => matchesInterEntry(other, entry, competence)
      && !["CANCELADO", "CANCELADA", "PAGO", "PAGA", "RECEBIDO", "LIQUIDADO"].includes(other.situation.toUpperCase())).length !== 1) {
      return { ...result, reason: "Mais de um boleto corresponde a esta entrada. Confira no banco." };
    }
    if (activeLinks.some((link) => (link.externalId === charge.externalId && link.entryId !== entry.id)
      || (link.entryId === entry.id && link.externalId && link.externalId !== charge.externalId))) {
      return { ...result, reason: "Boleto ou entrada ja possui outro vinculo ativo." };
    }
    if (["recebido", "conciliado"].includes(entry.status)) return { ...result, reason: "Entrada ja recebida ou conciliada; confira a divergencia com o banco." };
    const authorized = notes.filter((note) => note.status === "autorizada" && note.entryId === entry.id
      && note.clientId === entry.clientId && note.competence === competence && moneyCents(note.amount) === moneyCents(entry.amount));
    return { ...result, entryId: entry.id, documentId: authorized.length === 1 ? authorized[0].id : null,
      chargeId: activeLinks.find((link) => link.externalId === charge.externalId)?.id || null,
      fiscalEmail: entry.fiscalEmail, canImport: true,
      reason: authorized.length > 1 ? "Mais de uma nota autorizada. Confira o historico fiscal."
        : !authorized.length ? "Aguardando NFS-e autorizada da mesma competencia e valor."
          : !entry.fiscalEmail ? "Cliente sem e-mail fiscal cadastrado." : "Pronto para vincular e enviar." };
  });
}

export function matchInterBillingForNote(matches: InterBillingMatch[], entryId: string, documentId: string) {
  const candidates = matches.filter((item) => item.canImport && item.entryId === entryId && item.documentId === documentId);
  return candidates.length === 1 ? candidates[0] : null;
}
