/**
 * Removes findings that say the same thing in different words
 * ("Burn marks around the outlet" / "Visible burn marks around the outlet face").
 * When two findings overlap, the more detailed one is kept, in the earlier position.
 */
const STOP = new Set([
  "the", "a", "an", "and", "or", "of", "on", "in", "at", "to", "is", "are", "was", "were", "be", "been", "with", "near",
  "around", "there", "this", "that", "it", "its", "some", "any", "visible", "appears", "appear", "seems", "possible",
  "possibly", "likely", "signs", "sign", "evidence", "shows", "showing", "seen", "photo", "image", "from", "for", "has", "have",
]);

function stem(word: string): string {
  // "cable"/"cables", "spring"/"springs", "leaking"/"leaked" → one stem.
  // A suffix is only removed when a real word stem is left ("spring" stays "spring", not "spr").
  let w = word;
  if (w.length > 3) w = w.replace(/(es|s)$/, "");
  const noIng = w.replace(/(ing|ed)$/, "");
  if (noIng.length >= 4) w = noIng;
  return w.replace(/e$/, "").replace(/(.)\1$/, "$1");
}

function contentStems(text: string): Set<string> {
  return new Set(
    String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)).map(stem),
  );
}

export function isSameFinding(a: string, b: string): boolean {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const x = contentStems(a);
  const y = contentStems(b);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  const smaller = Math.min(x.size, y.size);
  // Same idea: (almost) every content word of the shorter one appears in the longer one.
  return shared >= 2 && shared / smaller >= 0.75;
}

export function dedupeFindings(items: string[], max = Infinity): string[] {
  const kept: string[] = [];
  for (const raw of items) {
    const item = String(raw || "").trim();
    if (!item) continue;
    const i = kept.findIndex((k) => isSameFinding(k, item));
    if (i === -1) kept.push(item);
    else if (item.length > kept[i].length) kept[i] = item;
  }
  return kept.slice(0, max);
}
