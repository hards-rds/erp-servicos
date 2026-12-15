"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { findMgMunicipality, searchMgMunicipalities, type MgMunicipality } from "@/domains/transport/municipalities-mg";
import styles from "../motorista.module.css";

export function OriginCityField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  const listId = `${id}-municipios`;
  const [editing, setEditing] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const municipality = findMgMunicipality(value);
  const options = searchMgMunicipalities(value);
  const expanded = editing && options.length > 0;
  const active = expanded ? options[activeIndex] : undefined;
  const activeId = active ? `${listId}-${active.code}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function closeOptions() {
    setEditing(false);
    setActiveIndex(-1);
  }

  function select(option: MgMunicipality) {
    onChange(option.name);
    closeOptions();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && editing) {
      event.preventDefault();
      closeOptions();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && options.length) {
      event.preventDefault();
      setEditing(true);
      setActiveIndex((index) => event.key === "ArrowDown"
        ? Math.min(index + 1, options.length - 1)
        : index < 0 ? options.length - 1 : Math.max(index - 1, 0));
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      select(active);
    }
  }

  const detail = municipality ? `IBGE: ${municipality.code}`
    : editing && value.trim().length >= 2 && !options.length ? "Nenhum município de MG encontrado." : "";

  return <div className={styles.cityPicker}>
    <label htmlFor={id}>Origem em MG</label>
    <div className={styles.cityInput}>
      <input
        id={id}
        name="originCity"
        value={value}
        placeholder="Nome da cidade"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={activeId}
        aria-describedby={`${id}-status`}
        onFocus={() => { if (!municipality) setEditing(true); }}
        onBlur={closeOptions}
        onChange={(event) => {
          onChange(event.target.value);
          setEditing(true);
          setActiveIndex(-1);
        }}
        onKeyDown={handleKey}
        required
      />
      {expanded ? <ul className={styles.cityOptions} id={listId} role="listbox" aria-label="Municípios de Minas Gerais">
        {options.map((option) => <li
          key={option.code}
          id={`${listId}-${option.code}`}
          className={styles.cityOption}
          role="option"
          aria-selected={active?.code === option.code}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => select(option)}
        >{option.name}</li>)}
      </ul> : null}
    </div>
    <input type="hidden" name="originCityCode" value={municipality?.code ?? ""} />
    <small id={`${id}-status`} className="muted" role="status">{detail}</small>
  </div>;
}
