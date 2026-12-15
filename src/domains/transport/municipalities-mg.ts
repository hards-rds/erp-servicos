import { mgMunicipalityRows } from "./municipalities-mg-data.ts";

function normalizeName(name: string) {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export type MgMunicipality = { code: string; name: string };

const municipalities = mgMunicipalityRows.map(([code, name]) => ({
  key: normalizeName(name),
  municipality: { code, name }
}));
const byName = new Map(municipalities.map(({ key, municipality }) => [key, municipality]));

export function findMgMunicipality(name: string): MgMunicipality | undefined {
  return byName.get(normalizeName(name));
}

export function searchMgMunicipalities(name: string): MgMunicipality[] {
  const query = normalizeName(name);
  if (query.length < 2) return [];

  const startsWith: MgMunicipality[] = [];
  const contains: MgMunicipality[] = [];
  for (const { key, municipality } of municipalities) {
    if (key.startsWith(query)) {
      startsWith.push(municipality);
      if (startsWith.length === 6) break;
    } else if (contains.length < 6 && key.includes(query)) {
      contains.push(municipality);
    }
  }
  return [...startsWith, ...contains].slice(0, 6);
}
