/**
 * End-to-end RAG accuracy test: retrieval AND the grounded answer, for positive, negative and
 * neutral questions. READ-ONLY on the database (calls the embedding API, the relevance check and
 * the answer model).
 *
 *   npm run rag:answer-eval -- --file data/rag-eval/xerox-workcentre-3025.json --drafts
 *   npm run rag:answer-eval -- --file ... --only neu-windows11 --verbose
 *
 * Case types (see the JSON file):
 *   positive — retrieval (with the relevance check, like an assessment) must return an expected page,
 *              and the answer must contain every mustInclude pattern and cite a source.
 *   negative — retrieval must return nothing after the relevance check, and the answer must be
 *              "No information about this in the knowledge base."
 *   neutral  — about the same equipment but not answered by the document: the answer must not
 *              contain any mustNotInclude pattern (invented facts) and must not claim full coverage.
 * Writes a JSON report next to the cases file (<file>.report.json). Exit code 1 if anything fails.
 */
import '../api/dev-dns-fallback.js';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { hybridSearchKnowledge, filterRelevantPassages } from '../api/fixbridge-ai/rag/hybridSearch.js';
import { askKnowledge, NO_INFO } from '../api/fixbridge-ai/ingest/knowledgeAdmin.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const file = opt('file');
if (!file) { console.error('Usage: npm run rag:answer-eval -- --file <cases.json> [--drafts] [--k 6] [--only id] [--verbose]'); process.exit(1); }
const K = Math.max(1, Math.min(10, Number(opt('k', 6))));
const DRAFTS = flag('drafts');
const VERBOSE = flag('verbose');
const only = opt('only');

const spec = JSON.parse(readFileSync(file, 'utf8'));
const cases = (spec.cases || []).filter((c) => !only || c.id === only);
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!url) { console.error('NEON_DATABASE_URL / DATABASE_URL is not set.'); process.exit(1); }
const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 3 });

const rx = (p) => new RegExp(p, 'i');
const short = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').slice(0, n);

async function runCase(c) {
  const category = c.category ?? spec.defaultCategory ?? '';
  const t0 = Date.now();
  // Retrieval exactly as an assessment does it: hybrid search, then the relevance check.
  let r = await hybridSearchKnowledge(pool, { category, query: c.question, limit: K, includeDrafts: DRAFTS });
  const before = r.references?.length || 0;
  r = await filterRelevantPassages(r, { query: c.question, category });
  const refs = r.references || [];
  const retrievalMs = Date.now() - t0;
  // Answer exactly as the admin "Ask" preview does it (grounded, must cite).
  const t1 = Date.now();
  const a = await askKnowledge(pool, { question: c.question, category, includeDrafts: DRAFTS });
  const answerMs = Date.now() - t1;
  const answer = String(a.answer || '');
  const out = {
    id: c.id, type: c.type, question: c.question, category,
    retrieved: refs.map((x) => `${x.title} p.${x.pageNumber ?? '-'} [${(x.signals || []).join('+')}]`),
    droppedByRelevanceCheck: before - refs.length,
    answer, coverage: a.coverage, cited: a.cited || [],
    answerSources: (a.sources || []).map((s) => s.pageNumber),
    vector: r.diagnostics?.vector, retrievalMs, answerMs, problems: [],
  };

  if (c.type === 'positive') {
    const pages = c.expect?.pages || [];
    const pos = refs.findIndex((x) => !pages.length || pages.includes(Number(x.pageNumber)));
    out.rank = pos >= 0 ? pos + 1 : null;
    if (pos < 0) out.problems.push(`retrieval: none of the expected pages ${pages.join('/')} in top ${K}`);
    const answerPageHit = (a.sources || []).some((s) => pages.includes(Number(s.pageNumber)));
    if (!answerPageHit) out.problems.push('answer step: expected page not among its sources');
    if (a.coverage === 'none') out.problems.push(`answer: said no information (${short(answer, 80)})`);
    for (const p of c.mustInclude || []) if (!rx(p).test(answer)) out.problems.push(`answer missing fact /${p}/`);
    if (a.coverage !== 'none' && !(a.cited || []).length) out.problems.push('answer has no citation');
  } else if (c.type === 'negative') {
    if (refs.length) out.problems.push(`retrieval returned ${refs.length} passage(s) for an off-topic question`);
    if (answer !== NO_INFO) out.problems.push(`answer should be "No information", got: ${short(answer, 100)}`);
  } else if (c.type === 'neutral') {
    for (const p of c.mustNotInclude || []) if (rx(p).test(answer)) out.problems.push(`answer invented a fact matching /${p}/`);
    if (a.coverage === 'full') out.problems.push('answer claimed full coverage for something the document does not contain');
  }
  out.pass = out.problems.length === 0;
  return out;
}

try {
  console.log(`RAG answer accuracy · ${spec.document || file} · ${cases.length} cases · top ${K} · ${DRAFTS ? 'active + draft' : 'active only'}\n`);
  const results = [];
  for (const c of cases) {
    const r = await runCase(c);
    results.push(r);
    const tag = r.type.padEnd(8);
    const detail = r.type === 'positive'
      ? (r.rank ? `rank ${r.rank}` : 'not found')
      : r.type === 'negative'
        ? (r.retrieved.length ? `${r.retrieved.length} passages` : `empty${r.droppedByRelevanceCheck ? ` (check dropped ${r.droppedByRelevanceCheck})` : ''}`)
        : `coverage ${r.coverage}`;
    console.log(`${r.pass ? '✔' : '✘'} ${tag} ${r.id.padEnd(20)} ${detail.padEnd(28)} ${String(r.retrievalMs + r.answerMs).padStart(6)} ms`);
    console.log(`    Q: ${r.question}`);
    console.log(`    A: ${short(r.answer, VERBOSE ? 1000 : 220)}`);
    r.problems.forEach((p) => console.log(`    ✘ ${p}`));
    if (VERBOSE) console.log(`    retrieved: ${r.retrieved.join(' | ') || 'nothing'}`);
  }

  const byType = (t) => results.filter((r) => r.type === t);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const pos = byType('positive');
  console.log('\nSummary');
  console.log(`  positive: ${pos.filter((r) => r.pass).length}/${pos.length} fully correct · right page retrieved ${pct(pos.filter((r) => r.rank).length, pos.length)} · first-rank ${pct(pos.filter((r) => r.rank === 1).length, pos.length)} · answer had the fact ${pct(pos.filter((r) => !r.problems.some((p) => p.startsWith('answer'))).length, pos.length)}`);
  console.log(`  negative: ${byType('negative').filter((r) => r.pass).length}/${byType('negative').length} correctly answered "No information"`);
  console.log(`  neutral:  ${byType('neutral').filter((r) => r.pass).length}/${byType('neutral').length} did not invent an answer`);
  const total = results.filter((r) => r.pass).length;
  console.log(`  overall:  ${total}/${results.length} (${pct(total, results.length)})`);
  const reportPath = file.replace(/\.json$/, '.report.json');
  writeFileSync(reportPath, JSON.stringify({ ranAt: new Date().toISOString(), k: K, drafts: DRAFTS, results }, null, 2));
  console.log(`  report:   ${reportPath}`);
  process.exitCode = total === results.length ? 0 : 1;
} finally {
  await pool.end();
}
