/**
 * Bulk-load a folder of manuals into the Fixera knowledge base (for thousands of documents).
 * Runs from a terminal or a one-off job, not inside a web request, so it has no time limit.
 *
 *   npm run knowledge:bulk -- --dir ./manuals --dry-run
 *   npm run knowledge:bulk -- --dir ./manuals                       → all files as Draft
 *   npm run knowledge:bulk -- --dir ./manuals --status active --concurrency 4
 *   npm run knowledge:bulk -- --dir ./manuals --manifest manuals.csv
 *
 * Service (category) per file, first match wins:
 *   1. the manifest row for that file (columns: file,title,category,brand,modelNumber,tags,status,source)
 *   2. --category
 *   3. the first folder under --dir:  manuals/plumbing/kohler-k500.pdf → "plumbing"
 *   4. "general"
 *
 * Safe to stop (Ctrl+C) and run again: finished files are recorded in --progress (default
 * <dir>/.ingest-progress.json) and skipped next time unless the file changed. Identical content
 * already in the database is skipped as a duplicate. At the end, passages whose embedding failed
 * are retried (backfill), and a report is written to --report (default <dir>/ingest-report.json).
 */
import '../api/dev-dns-fallback.js';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { ingestKnowledgeDocument, backfillKnowledgeEmbeddings } from '../api/fixbridge-ai/ingest/manualIngestor.js';
import { ensureFixbridgeAiSchema } from '../api/fixbridge-ai/schema.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const dir = opt('dir');
if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
  console.error('Usage: npm run knowledge:bulk -- --dir <folder> [--status draft|active] [--category <service>] [--manifest file.csv|json] [--concurrency 3] [--dry-run]');
  process.exit(1);
}
const root = path.resolve(dir);
const status = ['draft', 'active'].includes(opt('status')) ? opt('status') : 'active';
const concurrency = Math.min(8, Math.max(1, Number(opt('concurrency', 3)) || 3));
const progressPath = path.resolve(opt('progress', path.join(root, '.ingest-progress.json')));
const reportPath = path.resolve(opt('report', path.join(root, 'ingest-report.json')));
const dryRun = flag('dry-run');
const EXTENSIONS = new Set(['.pdf', '.txt', '.md', '.csv']);

// ── manifest ────────────────────────────────────────────────────────────────
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}
function loadManifest(file) {
  if (!file) return new Map();
  const text = readFileSync(file, 'utf8');
  const list = file.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCsv(text);
  return new Map(list.filter((r) => r.file).map((r) => [path.normalize(r.file).replace(/\\/g, '/'), r]));
}
const manifest = loadManifest(opt('manifest'));

// ── files ───────────────────────────────────────────────────────────────────
function walk(folder) {
  const out = [];
  for (const name of readdirSync(folder)) {
    if (name.startsWith('.')) continue;
    const full = path.join(folder, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (EXTENSIONS.has(path.extname(name).toLowerCase())) out.push(full);
  }
  return out;
}
// The manifest itself may sit inside the folder; it is metadata, not a document.
const manifestFile = opt('manifest') ? path.resolve(opt('manifest')) : null;
const files = walk(root).filter((f) => path.resolve(f) !== manifestFile).sort();
const rel = (full) => path.relative(root, full).replace(/\\/g, '/');

function metaFor(full) {
  const r = rel(full);
  const m = manifest.get(r) || {};
  const folder = r.includes('/') ? r.split('/')[0] : '';
  return {
    title: m.title || path.basename(full, path.extname(full)).replace(/[_-]+/g, ' ').trim(),
    category: m.category || opt('category') || folder || 'general',
    brand: m.brand || '',
    modelNumber: m.modelNumber || '',
    tags: m.tags ? m.tags.split(/[;|]/).map((t) => t.trim()).filter(Boolean) : [],
    status: ['draft', 'active'].includes(m.status) ? m.status : status,
    source: m.source || r,
  };
}

let progress = {};
try { progress = JSON.parse(readFileSync(progressPath, 'utf8')); } catch { progress = {}; }
const saveProgress = () => writeFileSync(progressPath, JSON.stringify(progress, null, 1));

const todo = [];
for (const full of files) {
  // Size + modified time marks a changed file without reading thousands of PDFs up front.
  const st = statSync(full);
  const hash = `${st.size}:${Math.round(st.mtimeMs)}`;
  const prev = progress[rel(full)];
  if (prev && prev.hash === hash && ['added', 'duplicate'].includes(prev.result)) continue;
  todo.push({ full, hash });
}

console.log(`Found ${files.length} files in ${root}; ${files.length - todo.length} already done, ${todo.length} to process (status=${status}, concurrency=${concurrency}).`);
if (dryRun) {
  const byCat = {};
  todo.forEach(({ full }) => { const c = metaFor(full).category; byCat[c] = (byCat[c] || 0) + 1; });
  console.log('By service:', byCat);
  todo.slice(0, 20).forEach(({ full }) => console.log(`  ${rel(full)} → ${JSON.stringify(metaFor(full))}`));
  if (todo.length > 20) console.log(`  … and ${todo.length - 20} more`);
  process.exit(0);
}

const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!url) { console.error('NEON_DATABASE_URL / DATABASE_URL is not set.'); process.exit(1); }
const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: concurrency + 2 });

let stopping = false;
process.on('SIGINT', () => {
  if (stopping) process.exit(130);
  stopping = true;
  console.log('\nStopping after the files in progress finish (Ctrl+C again to quit now)…');
});

const totals = { added: 0, duplicate: 0, failed: 0, passages: 0, embeddingFailed: 0, ocrFailedPages: 0 };
const problems = [];
const started = Date.now();
let doneCount = 0;

async function processOne({ full, hash }) {
  const r = rel(full);
  const meta = metaFor(full);
  const input = { ...meta };
  if (full.toLowerCase().endsWith('.pdf')) input.pdfBuffer = readFileSync(full);
  else input.content = readFileSync(full, 'utf8');
  try {
    const entry = await ingestKnowledgeDocument(pool, input, null);
    const result = entry.duplicate ? 'duplicate' : 'added';
    totals[result] += 1;
    totals.passages += entry.chunkCount || 0;
    totals.embeddingFailed += entry.embeddingFailed || 0;
    totals.ocrFailedPages += entry.ocrFailedPages?.length || 0;
    if (entry.warnings?.length) problems.push({ file: r, id: Number(entry.id), warnings: entry.warnings });
    progress[r] = { hash, result, id: Number(entry.id), at: new Date().toISOString() };
  } catch (err) {
    totals.failed += 1;
    problems.push({ file: r, error: err?.message || String(err) });
    progress[r] = { hash, result: 'failed', error: err?.message || String(err), at: new Date().toISOString() };
  }
  doneCount += 1;
  if (doneCount % 10 === 0 || doneCount === todo.length) saveProgress();
  const rate = doneCount / ((Date.now() - started) / 60000);
  const eta = rate ? Math.round((todo.length - doneCount) / rate) : '?';
  console.log(`[${doneCount}/${todo.length}] ${progress[r].result.padEnd(9)} ${r}  (${rate.toFixed(1)}/min, ~${eta} min left)`);
}

try {
  await ensureFixbridgeAiSchema(pool);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (!stopping && next < todo.length) {
      const item = todo[next];
      next += 1;
      await processOne(item);
    }
  }));
  saveProgress();

  // Retry passages whose embedding failed (rate limits during the run), until no more progress.
  let backfilled = 0;
  if (!stopping && totals.embeddingFailed) {
    console.log('\nRetrying passages without an embedding…');
    for (let round = 0; round < 50; round += 1) {
      const r = await backfillKnowledgeEmbeddings(pool, { limit: 500 });
      backfilled += r.updated || 0;
      if (r.skipped || !r.updated || !r.remaining) break;
    }
  }
  const { rows: [left] } = await pool.query(`SELECT count(*)::int AS n FROM fixera_knowledge_chunks WHERE embedding IS NULL`).catch(() => ({ rows: [{ n: null }] }));

  const report = {
    finishedAt: new Date().toISOString(),
    minutes: Number(((Date.now() - started) / 60000).toFixed(1)),
    stoppedEarly: stopping,
    ...totals,
    backfilledEmbeddings: backfilled,
    passagesStillWithoutEmbedding: left?.n ?? null,
    problems,
  };
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nDone in ${report.minutes} min: ${totals.added} added, ${totals.duplicate} duplicates, ${totals.failed} failed, ${totals.passages} passages.`);
  if (totals.ocrFailedPages) console.log(`  ${totals.ocrFailedPages} scanned pages could not be read (see report).`);
  console.log(`  Passages without embedding: ${left?.n ?? 'unknown'}${backfilled ? ` (${backfilled} fixed by retry)` : ''}.`);
  console.log(`  Report: ${reportPath}`);
  if (status === 'draft') console.log('  Documents were added as Draft. Review and activate them in Admin → Knowledge Base, or re-run with --status active.');
  process.exitCode = totals.failed ? 1 : 0;
} finally {
  await pool.end();
}
