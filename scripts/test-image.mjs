/**
 * Try Fixera on your own photos from the command line (same graph the app uses).
 *
 *   npm run test:image -- <photo> [more photos…] --category plumbing --desc "Faucet drips"
 *
 * Options:
 *   --category, -c   service (plumbing, electrical, hvac, appliances, roofing, pest control, …)
 *   --desc, -d       what the homeowner would type
 *   --round, -r      clarification round already used (0–2), default 0
 *   --no-db          skip the database (no manual search / contractor matching)
 * Writes the full JSON result to test-results/<timestamp>.json.
 */
import '../api/dev-dns-fallback.js';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { extname, basename, resolve } from 'node:path';
import pg from 'pg';
import { assessRepair, preScreenHazard, getGeminiBackend, getGeminiChatModel } from '../api/fixbridge-ai/index.js';

const args = process.argv.slice(2);
const opts = { category: 'other', desc: '', round: 0, db: true, files: [] };
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--category' || a === '-c') opts.category = args[++i] || 'other';
  else if (a === '--desc' || a === '-d') opts.desc = args[++i] || '';
  else if (a === '--round' || a === '-r') opts.round = Number(args[++i]) || 0;
  else if (a === '--no-db') opts.db = false;
  else opts.files.push(a);
}

if (!opts.files.length && !opts.desc) {
  console.log('Usage: npm run test:image -- <photo.jpg> [photo2.jpg …] --category plumbing --desc "what is wrong"');
  process.exit(1);
}
if (opts.files.length > 5) {
  console.log('Fixera accepts up to 5 photos; using the first 5.');
  opts.files = opts.files.slice(0, 5);
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

async function toDataUrl(file) {
  const path = resolve(file);
  if (!existsSync(path)) throw new Error(`File not found: ${path}`);
  const buf = readFileSync(path);
  try {
    // Same idea as the app: shrink big phone photos and re-encode as JPEG (also strips EXIF/GPS).
    const { default: sharp } = await import('sharp');
    const out = await sharp(buf).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    return `data:image/jpeg;base64,${out.toString('base64')}`;
  } catch {
    const mime = MIME[extname(path).toLowerCase()];
    if (!mime) throw new Error(`Unsupported image type for ${basename(path)} (use JPG, PNG or WEBP).`);
    return `data:${mime};base64,${buf.toString('base64')}`;
  }
}

async function openPool() {
  const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
  if (!opts.db || !url) return null;
  const pool = new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 8000, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    await pool.query('SELECT 1');
    return pool;
  } catch (err) {
    console.log(`(database not reachable — continuing without manuals/contractors: ${err.message})`);
    await pool.end().catch(() => {});
    return null;
  }
}

const list = (items, prefix = '   • ') => (items || []).filter(Boolean).map((x) => `${prefix}${typeof x === 'string' ? x : x.name || x.title || JSON.stringify(x)}`).join('\n');
const hr = () => console.log('─'.repeat(72));

const images = [];
for (const f of opts.files) images.push(await toDataUrl(f));
const pool = await openPool();

console.log(`\nFixera image test · ${getGeminiBackend()} · ${getGeminiChatModel()}`);
console.log(`service: ${opts.category} | photos: ${images.length} | round: ${opts.round} | database: ${pool ? 'on' : 'off'}`);
if (opts.desc) console.log(`description: "${opts.desc}"`);

// Phase 2.3 — instant, before any AI.
const preScreen = preScreenHazard({ category: opts.category, description: opts.desc });
if (preScreen.level === 'red') {
  hr();
  console.log(`⚠ INSTANT HAZARD SCREEN: RED${preScreen.emergency ? ' — EMERGENCY' : ''}`);
  console.log(list(preScreen.reasons));
}

const started = Date.now();
const res = await assessRepair({
  pool,
  category: opts.category,
  description: opts.desc || 'No written description provided. Analyze the attached photo and infer the repair issue.',
  imageDataUrls: images,
  clarificationRound: opts.round,
  preScreen,
});
const secs = ((Date.now() - started) / 1000).toFixed(1);
if (pool) await pool.end().catch(() => {});

hr();
const a = res.assessment;
if (!a) {
  console.log(`✖ NO ASSESSMENT (${res.code}) after ${secs}s — ${res.error || ''}`);
  console.log(`flow: ${(res.graphTrace || []).join(' → ')}`);
  process.exit(1);
}

const MODE = {
  diy_plan: 'MODE A — SAFE DIY PLAN',
  pro_brief: 'MODE B — HIRE A PRO',
  emergency: 'MODE B — EMERGENCY',
  clarification: 'NEEDS CLEARER PHOTOS / MORE INFO',
};
console.log(`RESULT: ${MODE[a.output_mode] || a.output_mode}   risk: ${String(a.diy_risk_level).toUpperCase()}   confidence: ${a.confidence}   (${secs}s, ${res.provider || ''})`);
console.log(`flow:   ${(res.graphTrace || []).join(' → ')}`);
hr();
console.log(`What Fixera sees: ${a.summary}`);
if (a.visual_findings?.length) console.log(`Photo findings:\n${list(a.visual_findings)}`);
if (a.likely_causes?.length) console.log(`Likely causes:\n${list(a.likely_causes)}`);
if (a.ocr_extracted) {
  const o = a.ocr_extracted;
  console.log(`Label OCR: ${[o.brand, o.modelNumber && `model ${o.modelNumber}`, o.serialNumber && `serial ${o.serialNumber}`, o.errorCodes?.length && `codes ${o.errorCodes.join(',')}`].filter(Boolean).join(' · ') || '(nothing readable)'}`);
}
if (a.diy_safety?.reasons?.length) console.log(`Safety reasons:\n${list(a.diy_safety.reasons)}`);

if (a.output_mode === 'clarification') {
  hr();
  console.log(a.evidence_check?.message || 'More evidence needed.');
  if (a.evidence_check?.photo_requests?.length) console.log(`Please send:\n${list(a.evidence_check.photo_requests)}`);
  if (a.questions_needed?.length) console.log(`Questions:\n${list(a.questions_needed)}`);
  console.log(`(Re-run with clearer photos and --round ${opts.round + 1}; after round 2 it goes to a professional.)`);
}

if (a.output_mode === 'diy_plan') {
  hr();
  if (a.diy_safety?.requires_confirmation) console.log(`🔒 YELLOW: steps are locked until the homeowner accepts this warning:\n   ${a.diy_safety.yellow_warning}`);
  if (a.tools_required?.length) console.log(`Tools:\n${list(a.tools_required)}`);
  if (a.materials_needed?.length) console.log(`Parts:\n${list(a.materials_needed)}`);
  const c = a.diy_parts_cost_estimate;
  if (c) console.log(`Parts cost estimate: $${c.low}–$${c.high} (rough, labor not included)`);
  console.log('Steps:');
  for (const s of a.diy_guide_steps || []) {
    console.log(`  ${s.step_number}. ${s.title}\n     ${s.instruction}${s.when_to_stop ? `\n     STOP IF: ${s.when_to_stop}` : ''}`);
  }
  if (a.stop_conditions?.length) console.log(`Stop and call a pro if:\n${list(a.stop_conditions)}`);
}

if (a.output_mode === 'pro_brief' || a.output_mode === 'emergency') {
  hr();
  if (a.immediate_safety_steps?.length) console.log(`Do now:\n${list(a.immediate_safety_steps)}`);
  if (a.do_not_attempt?.length) console.log(`Do NOT:\n${list(a.do_not_attempt)}`);
  const b = a.mode_b_professional;
  if (b) {
    console.log(`Job brief: ${b.job_brief?.trade} · urgency ${b.job_brief?.urgency}\n   ${b.job_brief?.scope_summary}`);
    console.log(b.estimated_cost_range ? `Estimate: $${b.estimated_cost_range.low}–$${b.estimated_cost_range.high}` : 'Estimate: added by the app from local pricing (not in this test)');
    console.log(b.matched_contractors?.length ? `Matched pros:\n${list(b.matched_contractors.map((m) => `${m.name} (${m.trade || 'trade?'})`))}` : `Matched pros: ${b.no_matched_contractors_note}`);
  }
  const diyLeak = (a.diy_steps?.length || 0) + (a.diy_guide_steps?.length || 0);
  console.log(diyLeak ? `✖ BUG: Mode B contains ${diyLeak} DIY steps!` : '✔ No DIY steps shown (correct for Mode B)');
}

if (a.knowledge_references?.length) {
  hr();
  console.log(`Manual references used:\n${list(a.knowledge_references.map((r) => r.title || r.source || JSON.stringify(r).slice(0, 80)))}`);
}

mkdirSync('test-results', { recursive: true });
const outFile = `test-results/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(outFile, JSON.stringify({ input: { ...opts, files: opts.files.map((f) => basename(f)) }, result: res }, null, 2));
hr();
console.log(`Full JSON saved: ${outFile}\n`);
