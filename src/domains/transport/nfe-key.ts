export function accessKeyDigit(base: string) {
  const total = Array.from(base).reverse().reduce((sum, digit, index) => sum + Number(digit) * (2 + index % 8), 0);
  const digit = 11 - total % 11;
  return String(digit >= 10 ? 0 : digit);
}

function hasValidAccessKeyDigit(key: string) {
  return /^\d{44}$/.test(key) && accessKeyDigit(key.slice(0, -1)) === key[43];
}

export function validNfeKey(key: string) {
  return key.slice(20, 22) === "55" && hasValidAccessKeyDigit(key);
}

export function validNfceKey(key: string) {
  return key.slice(20, 22) === "65" && hasValidAccessKeyDigit(key);
}

export function normalizeNfeKey(text: string) {
  const clean = text.trim().replace(/[\s.-]/g, "");
  return validNfeKey(clean) ? clean : null;
}

export function accessKeyFromQrText(text: string): string | null {
  const plain = text.trim().replace(/[\s.-]/g, "");
  if (hasValidAccessKeyDigit(plain)) return plain;

  // Read the payload locally. The URL is never opened or fetched.
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const keys = new Set<string>();
  for (const [name, value] of url.searchParams) {
    const param = name.toLowerCase();
    const key = param === "p" ? value.split("|", 1)[0] : value;
    if (["p", "chnfe", "chave", "chaveacesso"].includes(param) && hasValidAccessKeyDigit(key)) keys.add(key);
  }
  return keys.size === 1 ? keys.values().next().value ?? null : null;
}

export function nfeKeyFromPrintedText(text: string) {
  const keys = new Set<string>();
  // Keep runs separate so nearby document numbers cannot be joined into a key.
  for (const [run] of text.matchAll(/\d(?:[\d.\u00a0 \t-]*\d)?/g)) {
    const key = normalizeNfeKey(run);
    if (key) keys.add(key);
  }
  return keys.size === 1 ? keys.values().next().value ?? null : null;
}
