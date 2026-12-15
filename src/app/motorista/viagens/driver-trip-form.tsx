"use client";

import { Camera, Check, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { normalizeNfeKey } from "@/domains/transport/nfe-key";
import styles from "../motorista.module.css";

export type ClientOption = { id: string; legal_name: string; city: string | null; city_code: string | null; state: string | null };
export type TripInitial = { id: string; senderId: string; recipientId: string; vehicleId: string; payerRole: string; key: string; originCity: string; originCode: string; destinationCity: string; destinationCode: string; destinationState: string; cargo: string; cargoValue: string; weight: string; freight: string; departure: string };

export function DriverTripForm({ initial, clients, vehicles }: { initial: TripInitial; clients: ClientOption[]; vehicles: { id: string; plate: string; model: string | null }[] }) {
  const router = useRouter();
  const [key, setKey] = useState(initial.key);
  const [origin, setOrigin] = useState({ city: initial.originCity, code: initial.originCode });
  const [destination, setDestination] = useState({ city: initial.destinationCity, code: initial.destinationCode, state: initial.destinationState });
  const [scan, setScan] = useState<"idle" | "reading" | "ok" | "error">("idle");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function readBarcode(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > 20_000_000 || !file.type.startsWith("image/")) { setScan("error"); return; }
    setScan("reading");
    const url = URL.createObjectURL(file);
    try {
      const { BarcodeFormat, BrowserMultiFormatReader, DecodeHintType } = await import("@zxing/library");
      const hints = new Map<typeof DecodeHintType.POSSIBLE_FORMATS | typeof DecodeHintType.TRY_HARDER, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]], [DecodeHintType.TRY_HARDER, true]]);
      const result = await new BrowserMultiFormatReader(hints).decodeFromImageUrl(url);
      const found = normalizeNfeKey(result.getText());
      if (found) { setKey(found); setScan("ok"); }
      else setScan("error");
    } catch { setScan("error"); } finally { URL.revokeObjectURL(url); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || scan === "reading") return;
    if (!normalizeNfeKey(key)) { setError("Confira os 44 digitos da chave da NF-e."); return; }
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/motorista/viagens", { method: "POST", body: data });
      const result = await res.json();
      if (!res.ok || !result.location) { setError(result.error || "Nao foi possivel salvar a viagem."); return; }
      router.push(result.location);
      router.refresh();
    } catch { setError("Sem conexao. Confira a internet e tente novamente."); } finally { setSaving(false); }
  }

  const options = clients.map((item) => <option key={item.id} value={item.id}>{item.legal_name}{item.city ? ` · ${item.city}/${item.state || ""}` : ""}</option>);
  return <form className={`${styles.form} form-stack`} onSubmit={save}>
    <input type="hidden" name="tripId" value={initial.id} />
    <fieldset className={styles.step}><legend>NF-e e carga</legend><div className={styles.grid}>
      <div className={styles.wide}>
        <div className={styles.actions}><label className={`${styles.cameraButton} ghost-button`}><Camera size={18} /> Fotografar codigo da NF-e<input type="file" accept="image/*" capture="environment" aria-label="Fotografar o codigo de barras da NF-e" onChange={readBarcode} disabled={scan === "reading"} /></label></div>
        {scan !== "idle" ? <p role="status" className={scan === "error" ? "form-error" : "muted"}>{scan === "reading" ? "Lendo codigo..." : scan === "ok" ? "Chave lida." : "Codigo nao lido. Tire outra foto ou digite a chave."}</p> : null}
        <label>Chave da NF-e<input name="accessKey" inputMode="numeric" autoComplete="off" value={key} onChange={(e) => { setKey(e.target.value.replace(/\D/g, "").slice(0, 44)); setScan("idle"); }} pattern="[0-9]{44}" required /></label>
      </div>
      <label className={styles.wide}>Produto predominante<input name="cargoDescription" defaultValue={initial.cargo} maxLength={60} required /></label>
      <label>Peso bruto (kg)<input name="grossWeightKg" inputMode="decimal" defaultValue={initial.weight} required /></label>
      <label>Valor da carga (R$)<input name="cargoValue" inputMode="decimal" defaultValue={initial.cargoValue} required /></label>
    </div></fieldset>
    <fieldset className={styles.step}><legend>Clientes e frete</legend><div className={styles.grid}>
      <label>Remetente<select name="senderClientId" defaultValue={initial.senderId} required onChange={(e) => { const item = clients.find((c) => c.id === e.target.value); if (item?.state === "MG") setOrigin({ city: item.city || "", code: item.city_code || "" }); }}><option value="">Selecione</option>{options}</select></label>
      <label>Destinatario<select name="recipientClientId" defaultValue={initial.recipientId} required onChange={(e) => { const item = clients.find((c) => c.id === e.target.value); if (item) setDestination({ city: item.city || "", code: item.city_code || "", state: item.state || "" }); }}><option value="">Selecione</option>{options}</select></label>
      <label>Quem paga o frete<select name="payerRole" defaultValue={initial.payerRole}><option value="remetente">Remetente</option><option value="destinatario">Destinatario</option></select></label>
      <label>Valor do frete (R$)<input name="freightValue" inputMode="decimal" defaultValue={initial.freight} required /></label>
    </div></fieldset>
    <fieldset className={styles.step}><legend>Veiculo e rota</legend><div className={styles.grid}>
      <label>Veiculo<select name="vehicleId" defaultValue={initial.vehicleId} required><option value="">Selecione</option>{vehicles.map((item) => <option key={item.id} value={item.id}>{item.plate}{item.model ? ` · ${item.model}` : ""}</option>)}</select></label>
      <label>Saida prevista<input name="scheduledDepartureAt" type="datetime-local" defaultValue={initial.departure} required /></label>
      <label>Origem em MG<input name="originCity" value={origin.city} onChange={(e) => setOrigin({ ...origin, city: e.target.value })} required /></label>
      <label>IBGE da origem<input name="originCityCode" value={origin.code} onChange={(e) => setOrigin({ ...origin, code: e.target.value })} inputMode="numeric" pattern="31[0-9]{5}" required /></label>
      <label>Destino<input name="destinationCity" value={destination.city} onChange={(e) => setDestination({ ...destination, city: e.target.value })} required /></label>
      <label>UF do destino<input name="destinationState" value={destination.state} onChange={(e) => setDestination({ ...destination, state: e.target.value.toUpperCase() })} maxLength={2} required /></label>
      <label>IBGE do destino<input name="destinationCityCode" value={destination.code} onChange={(e) => setDestination({ ...destination, code: e.target.value })} inputMode="numeric" pattern="[0-9]{7}" required /></label>
    </div></fieldset>
    {error ? <p className="form-error" role="alert">{error}</p> : null}
    <button className="primary-button" type="submit" disabled={saving || scan === "reading"}>{saving ? <Check size={18} /> : <Save size={18} />} {saving ? "Salvando..." : "Salvar e conferir"}</button>
  </form>;
}
