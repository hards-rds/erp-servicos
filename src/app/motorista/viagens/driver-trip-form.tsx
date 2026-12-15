"use client";

import { Camera, Check, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { normalizeNfeKey } from "@/domains/transport/nfe-key";
import { OriginCityField } from "./origin-city-field";
import styles from "../motorista.module.css";

export type ClientOption = { id: string; legal_name: string; city: string | null; city_code: string | null; state: string | null };
export type TripInitial = { id: string; senderId: string; recipientId: string; vehicleId: string; payerRole: string; key: string; originCity: string; destinationCity: string; destinationCode: string; destinationState: string; cargo: string; cargoValue: string; weight: string; freight: string; departure: string };

const scanMessage = {
  idle: "",
  reading: "Lendo código de barras...",
  ok: "Chave lida.",
  not_found: "Código não lido. Fotografe de perto só as barras do DANFE, com as duas pontas visíveis, ou digite a chave.",
  invalid_key: "O código lido não contém uma chave válida de NF-e. Confira o código de barras do DANFE ou digite a chave.",
  invalid_image: "Não foi possível abrir a foto. Tire outra foto ou selecione uma imagem JPG ou PNG.",
  too_large: "Foto acima de 20 MB. Tire outra foto ou selecione uma imagem menor."
};

export function DriverTripForm({ initial, clients, vehicles }: { initial: TripInitial; clients: ClientOption[]; vehicles: { id: string; plate: string; model: string | null }[] }) {
  const router = useRouter();
  const [key, setKey] = useState(initial.key);
  const [originCity, setOriginCity] = useState(initial.originCity);
  const [destination, setDestination] = useState({ city: initial.destinationCity, code: initial.destinationCode, state: initial.destinationState });
  const [scan, setScan] = useState<keyof typeof scanMessage>("idle");
  const scanId = useRef(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function readBarcode(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const requestId = ++scanId.current;
    setKey("");
    if (file.size > 20_000_000) { setScan("too_large"); return; }
    setScan("reading");
    try {
      const { readNfePhoto } = await import("./nfe-photo");
      const result = await readNfePhoto(file);
      if (requestId !== scanId.current) return;
      if (result.status === "ok") setKey(result.key);
      setScan(result.status);
    } catch {
      if (requestId === scanId.current) setScan("invalid_image");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || scan === "reading") return;
    if (!normalizeNfeKey(key)) { setError("Confira os 44 digitos da chave da NF-e."); return; }
    const data = new FormData(event.currentTarget);
    if (!data.get("originCityCode")) {
      setError("Selecione um município de Minas Gerais no campo de origem.");
      event.currentTarget.querySelector<HTMLInputElement>("[name=originCity]")?.focus();
      return;
    }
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
        {scan !== "idle" ? <p role="status" className={scan === "reading" || scan === "ok" ? "muted" : "form-error"}>{scanMessage[scan]}</p> : null}
        <label>Chave da NF-e<input name="accessKey" inputMode="numeric" autoComplete="off" value={key} onChange={(e) => {
          scanId.current++;
          setKey(e.target.value.replace(/\D/g, "").slice(0, 44));
          setScan("idle");
        }} pattern="[0-9]{44}" required /></label>
      </div>
      <label className={styles.wide}>Produto predominante<input name="cargoDescription" defaultValue={initial.cargo} maxLength={60} required /></label>
      <label>Peso bruto (kg)<input name="grossWeightKg" inputMode="decimal" defaultValue={initial.weight} required /></label>
      <label>Valor da carga (R$)<input name="cargoValue" inputMode="decimal" defaultValue={initial.cargoValue} required /></label>
    </div></fieldset>
    <fieldset className={styles.step}><legend>Clientes e frete</legend><div className={styles.grid}>
      <label>Remetente<select name="senderClientId" defaultValue={initial.senderId} required onChange={(e) => { const item = clients.find((c) => c.id === e.target.value); if (item?.state === "MG") setOriginCity(item.city || ""); }}><option value="">Selecione</option>{options}</select></label>
      <label>Destinatario<select name="recipientClientId" defaultValue={initial.recipientId} required onChange={(e) => { const item = clients.find((c) => c.id === e.target.value); if (item) setDestination({ city: item.city || "", code: item.city_code || "", state: item.state || "" }); }}><option value="">Selecione</option>{options}</select></label>
      <label>Quem paga o frete<select name="payerRole" defaultValue={initial.payerRole}><option value="remetente">Remetente</option><option value="destinatario">Destinatario</option></select></label>
      <label>Valor do frete (R$)<input name="freightValue" inputMode="decimal" defaultValue={initial.freight} required /></label>
    </div></fieldset>
    <fieldset className={styles.step}><legend>Veiculo e rota</legend><div className={`${styles.grid} ${styles.routeGrid}`}>
      <label>Veiculo<select name="vehicleId" defaultValue={initial.vehicleId} required><option value="">Selecione</option>{vehicles.map((item) => <option key={item.id} value={item.id}>{item.plate}{item.model ? ` · ${item.model}` : ""}</option>)}</select></label>
      <label>Saida prevista<input name="scheduledDepartureAt" type="datetime-local" defaultValue={initial.departure} required /></label>
      <OriginCityField value={originCity} onChange={setOriginCity} />
      <label>Destino<input name="destinationCity" value={destination.city} onChange={(e) => setDestination({ ...destination, city: e.target.value })} required /></label>
      <label>UF do destino<input name="destinationState" value={destination.state} onChange={(e) => setDestination({ ...destination, state: e.target.value.toUpperCase() })} maxLength={2} required /></label>
      <label>IBGE do destino<input name="destinationCityCode" value={destination.code} onChange={(e) => setDestination({ ...destination, code: e.target.value })} inputMode="numeric" pattern="[0-9]{7}" required /></label>
    </div></fieldset>
    {error ? <p className="form-error" role="alert">{error}</p> : null}
    <button className="primary-button" type="submit" disabled={saving || scan === "reading"}>{saving ? <Check size={18} /> : <Save size={18} />} {saving ? "Salvando..." : "Salvar e conferir"}</button>
  </form>;
}
