/**
 * Recall and warranty checks for a repair case (test manual: "Research the reported failure",
 * "Determine whether warranty coverage applies").
 *
 * Recall: the U.S. CPSC public recall API (saferproducts.gov). Only the brand is sent — never any
 * customer data. A recall counts as a MODEL MATCH only when the case's model number appears in
 * the recall; otherwise a same-brand, same-product recall is "possible — check your model".
 * Warranty: only from what the homeowner has on file (Property Passport warranties, device
 * warranty dates). It is never "confirmed" — only the warrantor can confirm coverage.
 */

const CPSC_URL = 'https://www.saferproducts.gov/RestWebServices/Recall';
const CACHE_MS = 12 * 60 * 60 * 1000;
const cache = new Map(); // brand → { at, recalls }

const PRODUCT_WORDS = {
  washer: /\bwash(ers?|ing\s+machines?)\b/i,
  dryer: /(?<!\b(?:hair|blow)[\s-])\bdryers?\b/i,
  dishwasher: /\bdish\s*washers?\b/i,
  refrigerator: /\b(refrigerator|fridge|freezer)s?\b/i,
  range: /\b(ranges?|stoves?|cooktops?|ovens?)\b/i,
  microwave: /\bmicrowaves?\b/i,
  water_heater: /\bwater\s+heaters?\b/i,
  furnace: /\b(furnaces?|boilers?|heaters?)\b/i,
  air_conditioner: /\b(air\s+condition\w*|heat\s+pumps?|a\/?c\s+units?)\b/i,
  dehumidifier: /\bdehumidifiers?\b/i,
  disposal: /\bgarbage\s+disposals?\b/i,
  garage_door_opener: /\bgarage\s+door\s+openers?\b/i,
  // Plumbing fixtures and other common home items (a "Gerber" toilet is not a Gerber knife).
  toilet: /\b(toilets?|toilet\s+tanks?|flush\s+valves?|fill\s+valves?)\b/i,
  faucet: /\b(faucets?|taps?|spouts?)\b/i,
  sink: /\b(sinks?|basins?|lavator(y|ies))\b/i,
  shower: /\b(showers?|shower\s*heads?|bath\s*tubs?|tubs?)\b/i,
  sump_pump: /\bsump\s+pumps?\b/i,
  water_filter: /\b(water\s+(filters?|softeners?|purifiers?))\b/i,
  ceiling_fan: /\bceiling\s+fans?\b/i,
  light_fixture: /\b(light\s+fixtures?|lamps?|chandeliers?|light\s+bulbs?)\b/i,
  smoke_alarm: /\b(smoke|carbon\s+monoxide|co)\s+(alarms?|detectors?)\b/i,
  thermostat: /\bthermostats?\b/i,
  lock: /\b(door\s+locks?|deadbolts?|smart\s+locks?)\b/i,
};

/** Product types named in a piece of text ("Kenmore top-load washing machine" → ['washer']). */
export function productTypes(text = '') {
  return Object.entries(PRODUCT_WORDS).filter(([, re]) => re.test(text)).map(([k]) => k);
}

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function fetchBrandRecalls(brand, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const key = String(brand).trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.recalls;
  const res = await fetchImpl(`${CPSC_URL}?format=json&ProductName=${encodeURIComponent(brand)}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`CPSC_${res.status}`);
  const recalls = await res.json();
  if (!Array.isArray(recalls)) throw new Error('CPSC_BAD_RESPONSE');
  cache.set(key, { at: Date.now(), recalls });
  return recalls;
}

/**
 * @returns {{status:'model_match'|'possible'|'none_found'|'not_checked'|'unavailable', source:string,
 *   checkedAt:string, brand:string|null, model:string|null, message:string, matches:object[]}}
 */
export async function checkRecalls({ brand, model, productText = '' } = {}, opts = {}) {
  const base = { source: 'U.S. CPSC (saferproducts.gov)', checkedAt: new Date().toISOString(), brand: brand || null, model: model || null, matches: [] };
  if (!brand) {
    return { ...base, status: 'not_checked', message: 'No brand identified yet. Add a photo of the model label to check for recalls.' };
  }
  let recalls;
  try {
    recalls = await fetchBrandRecalls(brand, opts);
  } catch (e) {
    return { ...base, status: 'unavailable', message: `The recall database could not be reached (${e?.message || 'error'}). Nothing was verified.` };
  }
  const wanted = productTypes(productText);
  const modelKey = norm(model);
  const matches = [];
  for (const r of recalls) {
    const products = Array.isArray(r.Products) ? r.Products : [];
    const text = [r.Title, r.Description, ...products.map((p) => `${p.Name} ${p.Description || ''} ${p.Model || ''}`)].join(' ');
    if (!new RegExp(`\\b${String(brand).replace(/[^a-z0-9 ]/gi, '')}\\b`, 'i').test(text)) continue;
    const types = productTypes(text);
    const modelMatch = modelKey.length >= 4 && norm(text).includes(modelKey);
    // Brand alone is never enough: companies share names across industries (Gerber plumbing vs
    // Gerber knives). The recall must name the same kind of product as this case — or, when the
    // product type is unknown, name this exact model.
    if (wanted.length ? !types.some((t) => wanted.includes(t)) : !modelMatch) continue;
    matches.push({
      title: String(r.Title || '').slice(0, 300),
      date: r.RecallDate ? String(r.RecallDate).slice(0, 10) : null,
      url: r.URL || null,
      hazard: (r.Hazards || []).map((h) => h.Name).filter(Boolean)[0]?.slice(0, 300) || null,
      remedy: (r.Remedies || []).map((h) => h.Name).filter(Boolean)[0]?.slice(0, 400) || null,
      modelMatch,
    });
  }
  matches.sort((a, b) => Number(b.modelMatch) - Number(a.modelMatch) || String(b.date).localeCompare(String(a.date)));
  const top = matches.slice(0, 3);
  if (top.some((m) => m.modelMatch)) {
    return { ...base, status: 'model_match', matches: top, message: 'A recall names this model. Follow the recall remedy (it may say to stop using the product) before any repair.' };
  }
  if (top.length) {
    return { ...base, status: 'possible', matches: top, message: `${brand} has recalls for this kind of product. Compare your model and serial number with the recall before repairing.` };
  }
  if (!wanted.length && !modelKey) {
    return { ...base, status: 'not_checked', message: `Fixera could not tell which ${brand} product this is, so it did not match recalls by brand name alone. Add a photo of the model label to check.` };
  }
  return { ...base, status: 'none_found', message: `No ${brand} recall for this kind of product was found on the CPSC database. This is not a guarantee — check the manufacturer too.` };
}

/**
 * Warranty from what is on file. `warranties` = Property Passport [{ name, equipmentLabel, expiresAt }],
 * `deviceWarrantyUntil` = property_devices.warranty_until for the case's equipment.
 */
export function assessWarranty({ warranties = [], deviceWarrantyUntil = null, productText = '', now = new Date() } = {}) {
  const wanted = productTypes(productText);
  const candidates = [];
  if (deviceWarrantyUntil) candidates.push({ name: 'Equipment warranty on file', expiresAt: deviceWarrantyUntil });
  for (const w of Array.isArray(warranties) ? warranties : []) {
    if (!w) continue;
    const label = `${w.name || ''} ${w.equipmentLabel || ''}`;
    if (wanted.length && productTypes(label).length && !productTypes(label).some((t) => wanted.includes(t))) continue;
    candidates.push({ name: String(w.name || w.equipmentLabel || 'Warranty').slice(0, 120), expiresAt: w.expiresAt || null });
  }
  if (!candidates.length) {
    return { status: 'undetermined', message: 'No warranty is on file for this item. Add the receipt or warranty document to your Property Passport to check coverage.', items: [] };
  }
  const items = candidates.map((c) => {
    const end = c.expiresAt ? new Date(c.expiresAt) : null;
    const valid = end && !Number.isNaN(end.getTime());
    return { name: c.name, expiresAt: valid ? end.toISOString().slice(0, 10) : null, active: valid ? end > now : null };
  });
  if (items.some((i) => i.active === true)) {
    return { status: 'likely_covered', message: 'A warranty on file has not expired. Contact the warrantor before a repair that could affect coverage — only they can confirm it.', items };
  }
  if (items.every((i) => i.active === false)) {
    return { status: 'expired', message: 'The warranty on file has expired.', items };
  }
  return { status: 'undetermined', message: 'A warranty is on file but its end date is missing. Check the document or ask the warrantor.', items };
}
