import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { normalizeNfeKey } from "@/domains/transport/nfe-key";
import { writeCompanyAudit } from "@/lib/auth/api-access";
import { loadRuntimeCertificate } from "@/lib/certificates/runtime-certificate";
import { requestNfeDfe } from "@/lib/integrations/nfe-dfe";
import { getTransportDriverContext } from "@/lib/transport/driver-access";
import { matchDriverNfeClients } from "@/lib/transport/driver-nfe";
import { driverNfeLookupEnvironment } from "@/lib/transport/nfe-lookup-config";
import { isValidCnpj, onlyDigits } from "@/lib/validations/br-documents";

export const maxDuration = 45;

const failures = {
  summary: [422, "A SEFAZ retornou apenas o resumo. Use o XML completo da NF-e."],
  not_found: [404, "NF-e não encontrada no ambiente consultado. Confira a chave ou use o XML."],
  forbidden: [403, "O CNPJ da transportadora não está autorizado a acessar esta NF-e. Peça ao emissor o XML ou a autorização."],
  expired: [410, "A NF-e está fora do prazo de consulta da SEFAZ. Use o XML fornecido pelo emissor."],
  unavailable: [422, "A SEFAZ não disponibilizou essa NF-e para a empresa. Confira a nota com o emissor."],
  blocked: [429, "A SEFAZ bloqueou temporariamente as consultas. Aguarde uma hora ou use o XML."],
  certificate: [422, "A SEFAZ não aceitou o certificado para o CNPJ da empresa."],
  error: [502, "A SEFAZ não retornou uma NF-e utilizável. Use o XML ou tente mais tarde."]
} as const;

const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  const access = await getTransportDriverContext();
  if (!access.ok) return fail(access.reason === "unauthorized" ? 401 : 403, "Entre com o acesso de motorista.");
  const environment = driverNfeLookupEnvironment(access.companyId);
  if (!environment) return fail(403, "A consulta de NF-e ainda não está habilitada para esta empresa.");
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/json") return fail(415, "Formato não aceito.");
  const input = await request.json().catch(() => null);
  const key = typeof input?.key === "string" && input.key.length <= 64 ? normalizeNfeKey(input.key) : null;
  if (!key) return fail(400, "Confira os 44 dígitos da chave da NF-e modelo 55.");

  const { data: company, error: companyError } = await access.db.from("companies").select("document")
    .match({ id: access.companyId, active: true, service_segment: "transportadora" }).maybeSingle();
  if (companyError) return fail(503, "Não foi possível consultar o cadastro da empresa.");
  const cnpj = onlyDigits(company?.document || "");
  if (!isValidCnpj(cnpj)) return fail(422, "Confira o CNPJ cadastrado da transportadora.");
  const { certificate } = await loadRuntimeCertificate(access.companyId, "nfe-dfe");
  if (!certificate) return fail(422, "Cadastre um certificado digital A1 ativo da transportadora.");

  const lease = { p_cnpj: cnpj, p_environment: environment, p_lease_id: randomUUID() };
  const { data: reserved, error: reserveError } = await access.db.rpc("reserve_nfe_dfe_lookup", lease);
  if (reserveError) return fail(503, "Não foi possível verificar o limite de consultas. Use o XML ou tente mais tarde.");
  if (reserved === "blocked") return fail(...failures.blocked);
  if (reserved === "busy") return fail(429, "Já existe uma consulta em andamento para a empresa.");
  if (reserved === "limited") return fail(429, "Limite de consultas do ERP atingido. Aguarde ou use o XML.");
  if (reserved !== "ready") return fail(503, "Consulta de NF-e indisponível.");

  const result = await requestNfeDfe({ key, cnpj, environment }, certificate).catch(() => null);
  const { error: finishError } = await access.db.rpc("finish_nfe_dfe_lookup", { ...lease, p_blocked: result?.status === "blocked" });
  if (finishError) return fail(503, "Não foi possível concluir o controle da consulta. Tente mais tarde.");
  if (!result) return fail(502, "Não foi possível consultar a SEFAZ. Use o XML ou tente mais tarde.");
  if (result.status !== "found") {
    const [status, message] = failures[result.status];
    return fail(status, message);
  }

  const { senderDocument, recipientDocument, ...fields } = result.data;
  const [matches] = await Promise.all([
    matchDriverNfeClients(access, { senderDocument, recipientDocument }),
    writeCompanyAudit({
      companyId: access.companyId,
      entity: "transport_trip_documents",
      action: "mobile_nfe_lookup",
      metadata: { driverId: access.driverId, userId: access.userId, nfeEnvironment: environment }
    })
  ]);
  return NextResponse.json({
    data: { ...fields, senderId: matches?.senderId ?? null, recipientId: matches?.recipientId ?? null }
  }, { headers: { "Cache-Control": "no-store" } });
}
