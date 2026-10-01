export type ContractNfseResult = { status: "success" | "pending" | "error"; message: string; documentId?: string };

export async function processContractNfse(input: {
  contractId: string; competence: string; realProduction: boolean; issueCharge: boolean;
}, request: typeof fetch = fetch): Promise<ContractNfseResult> {
  let documentId: string | undefined;
  try {
    const prepared = await request("/api/cadastros/contratos/preparar-nfse", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ contractId: input.contractId, competence: input.competence })
    });
    const preparation = await prepared.json();
    if (!prepared.ok) return { status: "error", message: preparation.message || "Falha ao preparar a NFS-e." };
    documentId = preparation.documentId;
    if (!documentId) throw new Error("Resposta fiscal invalida.");
    if (preparation.nfseStatus === "autorizada") {
      return { status: "success", message: "Ja autorizada nesta competencia. Nenhuma nota duplicada.", documentId };
    }
    if (!["rascunho", "validada", "enfileirada", "rejeitada", "erro_integracao"].includes(preparation.nfseStatus)) {
      return { status: "pending", message: "Documento em processamento. Confira o status fiscal.", documentId };
    }
    const formData = new FormData();
    formData.set("nfseDocumentId", documentId);
    if (input.realProduction) formData.set("productionConfirmed", "true");
    if (input.realProduction && input.issueCharge) formData.set("issueCharge", "true");
    const emitted = await request("/api/fiscal/nfse/emitir", {
      method: "POST", headers: { Accept: "application/json" }, body: formData
    });
    const result = await emitted.json();
    return {
      status: emitted.ok && ["processed", "already_authorized"].includes(result.status)
        ? "success" : emitted.ok || ["registration_updated", "in_progress"].includes(result.status) ? "pending" : "error",
      message: result.message || "Confira o status fiscal do documento.", documentId
    };
  } catch {
    return { status: "pending", message: "Comunicacao interrompida. Confira o status fiscal antes de tentar novamente.", documentId };
  }
}
