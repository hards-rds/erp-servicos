export function accessKeyDigit(base: string) {
  const total = Array.from(base).reverse().reduce((sum, digit, index) => sum + Number(digit) * (2 + index % 8), 0);
  const digit = 11 - total % 11;
  return String(digit >= 10 ? 0 : digit);
}

export function validNfeKey(key: string) {
  return /^\d{44}$/.test(key) && key.slice(20, 22) === "55" && accessKeyDigit(key.slice(0, -1)) === key[43];
}

export function normalizeNfeKey(text: string) {
  const clean = text.trim().replace(/[\s.-]/g, "");
  return validNfeKey(clean) ? clean : null;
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
