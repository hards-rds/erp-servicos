export function driverNfeLookupEnvironment(companyId: string, env: Readonly<Record<string, string | undefined>> = process.env): 1 | 2 | null {
  const configuredCompany = env.NFE_DFE_LOOKUP_COMPANY_ID?.trim();
  if (!configuredCompany || configuredCompany !== companyId) return null;
  if (env.NFE_DFE_LOOKUP_ENV === "homologation") return 2;
  if (env.NFE_DFE_LOOKUP_ENV === "production-readonly") return 1;
  return null;
}
