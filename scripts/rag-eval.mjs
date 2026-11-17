/**
 * Knowledge-search accuracy test. READ-ONLY against the database (it calls the embedding API and,
 * by default, the AI relevance check — the same steps an assessment runs).
 *
 *   npm run rag:eval                         → data/rag-eval/golden.json, active documents
 *   npm run rag:eval -- --drafts             → also search Draft documents (test before publishing)
 *   npm run rag:eval -- --no-grade           → retrieval only, skip the AI relevance check
 *   npm run rag:eval -- --file my-cases.json --k 6 --min-doc 0.9 --min-page 0.7 --max-false 0.1
 *
 * Measures, at top k (the passages an assessment receives):
 *   document hit   — the expected document is among the results
 *   page hit       — a passage from an expected page is among the results
 *   MRR            — how high the first correct passage ranks (1.0 = always first)
 *   wrong service  — results from a document of a different service (not "general")
 *   false matches  — off-topic / look-alike questions that still returned passages
 * Results are broken down by service. Exit code 1 when a threshold is missed (usable in CI).
 */
import '../api/dev-dns-fallback.js';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { hybridSearchKnowledge, filterRelevantPassages } from '../api/fixbridge-ai/rag/hybridSearch.js';
import { normalizePolicyKey } from '../api/fixbridge-ai/policies/servicePolicies.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const file = opt('file', 'data/rag-eval/golden.json');
const K = Math.max(1, Math.min(10, Number(opt('k', 6))));
const DRAFTS = flag('drafts');
const GRADE = !flag('no-grade');
const MIN_DOC = Number(opt('min-doc', 0.9));
const MIN_PAGE = Number(opt('min-page', 0.7));
const MAX_FALSE = Number(opt('max-false', 0.1));
const MAX_WRONG_SERVICE = Number(opt('max-wrong-service', 0.05));

const { cases = [] } = JSON.parse(readFileSync(file, 'utf8'));
if (!cases.length) { console.error(`No cases in ${file}`); process.exit(1); }

const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!url) { console.error('NEON_DATABASE_URL / DATABASE_URL is not set.'); process.exit(1); }
const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 3 });

const lower = (s) => String(s || '').trim().toLowerCase();
const matchesDoc = (ref, expect) => (expect.entryId ? Number(ref.id) === Number(expect.entryId) : lower(ref.title) === lower(expect.title));
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');

async function runCase(c) {
  const started = Date.now();
  let r = await hybridSearchKnowledge(pool, { category: c.category || '', query: c.question, limit: K, includeDrafts: DRAFTS });
  const beforeGrade = r.references?.length || 0;
  if (GRADE) r = await filterRelevantPassages(r, { query: c.question, category: c.category || '' });
  const refs = (r.references || []).slice(0, K);
  const service = c.category ? normalizePolicyKey(c.category) : '';
  const wrongService = service
    ? refs.filter((x) => { const s = normalizePolicyKey(x.category || 'general'); return x.category && lower(x.category) !== 'general' && s !== service; }).length
    : 0;
  const out = { id: c.id, service: service || '(none)', ms: Date.now() - started, refs: refs.length, beforeGrade, wrongService, diagnostics: r.diagnostics };
  if (c.expectNone) {
    out.negative = true;
    out.pass = refs.length === 0;
    out.got = refs.slice(0, 3).map((x) => `${x.title} p.${x.pageNumber ?? '-'}`);
    return out;
  }
  const docPos = refs.findIndex((x) => matchesDoc(x, c.expect));
  const pages = c.expect.pages || [];
  const pagePos = refs.findIndex((x) => matchesDoc(x, c.expect) && (!pages.length || pages.includes(Number(x.pageNumber))));
  out.docHit = docPos >= 0;
  out.pageHit = pagePos >= 0;
  out.rr = pagePos >= 0 ? 1 / (pagePos + 1) : 0;
  out.pass = out.docHit && out.pageHit;
  out.got = refs.slice(0, 3).map((x) => `${x.title} p.${x.pageNumber ?? '-'} [${(x.signals || []).join('+')}]`);
  out.expected = `${c.expect.title || `#${c.expect.entryId}`} p.${pages.join('/') || 'any'}`;
  return out;
}

try {
  console.log(`Knowledge search accuracy · ${cases.length} cases from ${file} · top ${K} · ${DRAFTS ? 'active + draft' : 'active only'} · relevance check ${GRADE ? 'on' : 'off'}\n`);
  const results = [];
  for (const c of cases) {
    const r = await runCase(c);
    results.push(r);
    const mark = r.pass ? '✔' : '✘';
    const detail = r.negative
      ? (r.pass ? `nothing returned${r.beforeGrade ? ` (relevance check dropped ${r.beforeGrade})` : ''}` : `returned ${r.refs}: ${r.got.join(' | ')}`)
      : `${r.pass ? `rank ${Math.round(1 / r.rr)}` : `expected ${r.expected}, got ${r.got.join(' | ') || 'nothing'}`}`;
    const deg = r.diagnostics && r.diagnostics.vector !== 'used' && r.diagnostics.vector !== 'no_match' ? `  ⚠ vector: ${r.diagnostics.vector}` : '';
    console.log(`  ${mark} ${r.id.padEnd(22)} ${String(r.ms).padStart(5)} ms  ${detail}${deg}`);
  }

  const pos = results.filter((r) => !r.negative);
  const neg = results.filter((r) => r.negative);
  const totalRefs = results.reduce((n, r) => n + r.refs, 0);
  const wrong = results.reduce((n, r) => n + r.wrongService, 0);
  const m = {
    docHit: pos.length ? pos.filter((r) => r.docHit).length / pos.length : 1,
    pageHit: pos.length ? pos.filter((r) => r.pageHit).length / pos.length : 1,
    mrr: pos.length ? pos.reduce((s, r) => s + r.rr, 0) / pos.length : 1,
    falseMatch: neg.length ? neg.filter((r) => !r.pass).length / neg.length : 0,
    wrongService: totalRefs ? wrong / totalRefs : 0,
    p95ms: [...results.map((r) => r.ms)].sort((a, b) => a - b)[Math.max(0, Math.ceil(results.length * 0.95) - 1)],
  };

  console.log('\nBy service:');
  const services = [...new Set(results.map((r) => r.service))];
  for (const s of services) {
    const p = pos.filter((r) => r.service === s);
    const n = neg.filter((r) => r.service === s);
    console.log(`  ${s.padEnd(26)} questions ${String(p.length).padStart(3)}  doc ${pct(p.filter((r) => r.docHit).length, p.length).padStart(4)}  page ${pct(p.filter((r) => r.pageHit).length, p.length).padStart(4)}  off-topic correctly empty ${pct(n.filter((r) => r.pass).length, n.length)}`);
  }

  const checks = [
    ['Document hit', m.docHit, MIN_DOC, '>='],
    ['Page hit', m.pageHit, MIN_PAGE, '>='],
    ['False matches (off-topic)', m.falseMatch, MAX_FALSE, '<='],
    ['Wrong-service passages', m.wrongService, MAX_WRONG_SERVICE, '<='],
  ];
  console.log(`\nSummary (MRR ${m.mrr.toFixed(2)}, p95 latency ${m.p95ms} ms):`);
  let failed = 0;
  for (const [label, value, limit, op] of checks) {
    const ok = op === '>=' ? value >= limit : value <= limit;
    if (!ok) failed += 1;
    console.log(`  ${ok ? '✔' : '✘'} ${label.padEnd(28)} ${(value * 100).toFixed(0).padStart(3)}%  (target ${op} ${(limit * 100).toFixed(0)}%)`);
  }
  process.exitCode = failed ? 1 : 0;
} finally {
  await pool.end();
}
