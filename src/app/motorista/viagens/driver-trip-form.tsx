"use client";

import { Camera, Check, FileUp, ImagePlus, Save, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { normalizeNfeKey } from "@/domains/transport/nfe-key";
import type { NfeTripImport } from "@/domains/transport/nfe-trip-import";
import { OriginCityField } from "./origin-city-field";
import styles from "../motorista.module.css";

export type ClientOption = { id: string; legal_name: string; city: string | null; city_code: string | null; state: string | null };
export type TripInitial = { id: string; senderId: string; recipientId: string; vehicleId: string; payerRole: string; key: string; originCity: string; destinationCity: string; destinationCode: string; destinationState: string; cargo: string; cargoValue: string; weight: string; freight: string; departure: string };

const scanMessage = {
  idle: "",
  reading: "Procurando código de barras ou QR Code...",
  reading_text: "Lendo os números da chave...",
  ok: "Chave lida.",
  not_found: "Chave não encontrada. Fotografe de perto a linha com os 44 números ou cole a chave.",
  ocr_unavailable: "Não foi possível ler os números neste momento. Cole ou digite os 44 dígitos da chave.",
  invalid_key: "O código lido não contém uma chave válida de NF-e. Fotografe a linha com os 44 números ou cole a chave.",
  nfce: "Este código é de uma NFC-e (modelo 65). Use o DANFE de uma NF-e (modelo 55).",
  invalid_image: "Não foi possível abrir a foto. Tire outra foto ou selecione uma imagem JPG ou PNG.",
  too_large: "Foto acima de 20 MB. Tire outra foto ou selecione uma imagem menor."
};

type NfeTripFields = Omit<NfeTripImport, "senderDocument" | "recipientDocument">;
type NfeClientMatches = { senderId?: string | null; recipientId?: string | null };

export function DriverTripForm({ initial, clients, vehicles, nfeLookupEnabled = false }: { initial: TripInitial; clients: ClientOption[]; vehicles: { id: string; plate: string; model: string | null }[]; nfeLookupEnabled?: boolean }) {
  const router = useRouter();
  const [key, setKey] = useState(initial.key);
  const [senderId, setSenderId] = useState(initial.senderId);
  const [recipientId, setRecipientId] = useState(initial.recipientId);
  const [cargo, setCargo] = useState(initial.cargo);
  const [weight, setWeight] = useState(initial.weight);
  const [cargoValue, setCargoValue] = useState(initial.cargoValue);
  const [originCity, setOriginCity] = useState(initial.originCity);
  const [destination, setDestination] = useState({ city: initial.destinationCity, code: initial.destinationCode, state: initial.destinationState });
  const [scan, setScan] = useState<keyof typeof scanMessage>("idle");
  const scanning = scan === "reading" || scan === "reading_text";
  const scanId = useRef(0);
  const [importing, setImporting] = useState(false);
  const [lookingUpNfe, setLookingUpNfe] = useState(false);
  const [importMessage, setImportMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const busy = saving || scanning || importing || lookingUpNfe;

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const requestId = ++scanId.current;
    setKey("");
    setImportMessage(null);
    if (file.size > 20_000_000) { setScan("too_large"); return; }
    setScan("reading");
    try {
      const { readNfePhoto } = await import("./nfe-photo");
      const result = await readNfePhoto(file);
      if (requestId !== scanId.current) return;
      if (result.status === "ok") {
        setKey(result.key);
        setScan("ok");
        return;
      }
      if (result.status === "nfce") { setScan("nfce"); return; }

      setScan("reading_text");
      try {
        const { readPrintedNfeKey } = await import("./nfe-ocr");
        if (requestId !== scanId.current) return;
        const found = await readPrintedNfeKey(file);
        if (requestId !== scanId.current) return;
        if (found) setKey(found);
        setScan(found ? "ok" : result.status);
      } catch {
        if (requestId === scanId.current) setScan("ocr_unavailable");
      }
    } catch {
      if (requestId === scanId.current) setScan("invalid_image");
    }
  }

  function fillNfeFields(data: NfeTripFields, matches: NfeClientMatches, label: string) {
    const selectedSender = clients.find((item) => item.id === matches.senderId)?.id ?? "";
    const selectedRecipient = clients.find((item) => item.id === matches.recipientId)?.id ?? "";
    setKey(data.key);
    setSenderId(selectedSender);
    setRecipientId(selectedRecipient);
    setOriginCity(data.originCity ?? "");
    setDestination(data.destination ?? { city: "", code: "", state: "MG" });
    setCargo(data.cargo);
    setWeight(data.weight);
    setCargoValue(data.cargoValue);
    setError("");
    const missingClients = [!selectedSender && "remetente", !selectedRecipient && "destinatário"].filter(Boolean).join(" e ");
    setImportMessage({
      kind: "success",
      text: missingClients
        ? `${label}. Confira os dados e selecione manualmente: ${missingClients}.`
        : `${label}. Confira a rota e a carga, e preencha os dados do transporte.`
    });
  }

  async function importXml(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const requestId = ++scanId.current;
    const currentKey = normalizeNfeKey(key);
    setScan("idle");
    setImportMessage(null);
    setImporting(true);
    try {
      const { maxNfeXmlBytes, readNfeTripImport } = await import("@/domains/transport/nfe-trip-import");
      if (file.size > maxNfeXmlBytes) {
        setImportMessage({ kind: "error", text: "O XML da NF-e deve ter até 5 MB." });
        return;
      }
      const parsed = readNfeTripImport(await file.text());
      if (requestId !== scanId.current) return;
      if (!parsed.data) { setImportMessage({ kind: "error", text: parsed.error }); return; }
      const data = parsed.data;
      if (currentKey && currentKey !== data.key) {
        setImportMessage({ kind: "error", text: "A chave do XML é diferente da que está no campo. Confira a nota antes de importar." });
        return;
      }

      let matches: NfeClientMatches = {};
      try {
        const response = await fetch("/api/motorista/nfe/clientes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ senderDocument: data.senderDocument, recipientDocument: data.recipientDocument })
        });
        if (response.ok) matches = await response.json();
      } catch {
        // The XML can still fill the other fields if the client lookup is unavailable.
      }
      if (requestId !== scanId.current) return;
      fillNfeFields(data, matches, "XML importado");
    } catch {
      if (requestId === scanId.current) setImportMessage({ kind: "error", text: "Não foi possível ler o XML da NF-e." });
    } finally {
      setImporting(false);
    }
  }

  async function lookupNfe() {
    if (!nfeLookupEnabled || busy) return;
    const requestedKey = normalizeNfeKey(key);
    if (!requestedKey) {
      setImportMessage({ kind: "error", text: "Confira os 44 dígitos da chave da NF-e." });
      return;
    }
    const requestId = ++scanId.current;
    setScan("idle");
    setImportMessage(null);
    setLookingUpNfe(true);
    try {
      const response = await fetch("/api/motorista/nfe/buscar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: requestedKey })
      });
      const result: { data?: NfeTripFields & NfeClientMatches; error?: string } = await response.json();
      if (requestId !== scanId.current) return;
      if (!response.ok || result.data?.key !== requestedKey) {
        setImportMessage({ kind: "error", text: result.error || "Não foi possível buscar a NF-e. Use o XML ou tente mais tarde." });
        return;
      }
      fillNfeFields(result.data, result.data, "NF-e localizada");
    } catch {
      if (requestId === scanId.current) setImportMessage({ kind: "error", text: "Não foi possível buscar a NF-e. Use o XML ou tente mais tarde." });
    } finally {
      setLookingUpNfe(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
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
        <div className={styles.actions}>
          <label className={`${styles.cameraButton} ghost-button`}>
            <Camera aria-hidden="true" size={18} /> Fotografar DANFE
            <input type="file" accept="image/*" capture="environment" aria-label="Fotografar DANFE" onChange={readPhoto} disabled={busy} />
          </label>
          <label className={`${styles.cameraButton} ghost-button`}>
            <ImagePlus aria-hidden="true" size={18} /> Selecionar imagem
            <input type="file" accept="image/*" aria-label="Selecionar imagem do DANFE" onChange={readPhoto} disabled={busy} />
          </label>
          <label className={`${styles.cameraButton} ghost-button`}>
            <FileUp aria-hidden="true" size={18} /> Importar XML da NF-e
            <input type="file" accept=".xml,application/xml,text/xml" aria-label="Importar XML da NF-e" onChange={importXml} disabled={busy} />
          </label>
        </div>
        {scan !== "idle" ? <p role="status" className={scanning || scan === "ok" ? "muted" : "form-error"}>{scanMessage[scan]}</p> : null}
        <label>Chave da NF-e<input name="accessKey" inputMode="numeric" autoComplete="off" value={key} onChange={(e) => {
          scanId.current++;
          setKey(e.target.value.replace(/\D/g, "").slice(0, 44));
          setScan("idle");
          setImportMessage(null);
        }} pattern="[0-9]{44}" required /></label>
        {nfeLookupEnabled ? <div className={styles.actions}>
          <button type="button" className="ghost-button" onClick={lookupNfe} disabled={busy || !key}>
            <Search aria-hidden="true" size={18} /> Buscar NF-e
          </button>
          {lookingUpNfe ? <span role="status" className="muted">Consultando SEFAZ...</span> : null}
        </div> : null}
        {importing ? <p role="status" className="muted">Lendo XML da NF-e...</p> : null}
        {importMessage ? <p role="status" className={importMessage.kind === "success" ? "muted" : "form-error"}>{importMessage.text}</p> : null}
      </div>
      <label className={styles.wide}>Produto predominante<input name="cargoDescription" value={cargo} onChange={(event) => setCargo(event.target.value)} maxLength={60} required /></label>
      <label>Peso bruto (kg)<input name="grossWeightKg" inputMode="decimal" value={weight} onChange={(event) => setWeight(event.target.value)} required /></label>
      <label>Valor da carga (R$)<input name="cargoValue" inputMode="decimal" value={cargoValue} onChange={(event) => setCargoValue(event.target.value)} required /></label>
    </div></fieldset>
    <fieldset className={styles.step}><legend>Clientes e frete</legend><div className={styles.grid}>
      <label>Remetente<select name="senderClientId" value={senderId} required onChange={(e) => {
        setSenderId(e.target.value);
        const item = clients.find((c) => c.id === e.target.value);
        if (item?.state === "MG") setOriginCity(item.city || "");
      }}><option value="">Selecione</option>{options}</select></label>
      <label>Destinatario<select name="recipientClientId" value={recipientId} required onChange={(e) => {
        setRecipientId(e.target.value);
        const item = clients.find((c) => c.id === e.target.value);
        if (item) setDestination({ city: item.city || "", code: item.city_code || "", state: item.state || "" });
      }}><option value="">Selecione</option>{options}</select></label>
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
    <button className="primary-button" type="submit" disabled={busy}>{saving ? <Check size={18} /> : <Save size={18} />} {saving ? "Salvando..." : "Salvar e conferir"}</button>
  </form>;
}
