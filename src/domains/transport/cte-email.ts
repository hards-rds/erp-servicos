export const cteHomologationRecipient = "lucas@mundolivre.com.br";

export function cteTestEmailDestination(environment: string, enabled: boolean) {
  return enabled && environment === "homologacao" ? cteHomologationRecipient : null;
}

export const cteMailMayRetry = (status: string) => ["pendente", "erro"].includes(status);
