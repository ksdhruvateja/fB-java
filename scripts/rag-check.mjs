/**
 * Live RAG check for the Fixera knowledge base (Neon pgvector + FTS + Gemini embeddings).
 * READ-ONLY: it never writes to the database. It only calls the embedding API (and the
 * relevance grader with --grade).
 *
 *   npm run rag:check                                   → health + self-retrieval recall + sample queries
 *   npm run rag:check -- --q "washer won't drain" --category appliances
 *   npm run rag:check -- --samples 30 --k 6 --grade     → bigger recall test + run the relevance grader
 *   npm run rag:check -- --drafts                       → include DRAFT entries (test a manual before publishing)
 *
 * What it verifies:
 *   1. Health   — pgvector installed, chunks exist, every chunk has a 768-d embedding, indexes present.
 *   2. Embedder — a query embedding comes back with the right size (catches bad key / Vertex auth).
 *   3. Recall   — takes random real chunks, searches with a sentence from each, and checks the same
 *                 document comes back in the top k. This proves ingest → embed → search line up.
 *   4. Signals  — the "vector" signal actually fires (hybridSearch silently falls back to keyword
 *                 search on any vector error, so without this check a broken vector path is invisible).
 * Exit code 1 when a hard check fails, so it can run in CI.
 */
import '../api/dev-dns-fallback.js';
import pg from 'pg';
import { hybridSearchKnowledge, filterRelevantPassages } from '../api/fixbridge-ai/rag/hybridSearch.js';
import { embedText, getGeminiEmbeddingModel } from '../api/fixbridge-ai/providers/gemini.js';
import { EMBEDDING_DIM } from '../api/fixbridge-ai/schema.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const SAMPLES = Math.max(1, Number(opt('samples', 15)));
const K = Math.max(1, Math.min(10, Number(opt('k', 6))));
const MIN_RECALL = Number(opt('min-recall', 0.8));
const GRADE = flag('grade');
const DRAFTS = flag('drafts'); // also test draft entries (admin preview mode)
const STATUS_SQL = DRAFTS ? "e.status IN ('active','draft')" : "e.status='active'";
const customQuery = opt('q');
const customCategory = opt('category', '');

const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('NEON_DATABASE_URL / DATABASE_URL is not set. Run with: node --env-file=.env scripts/rag-check.mjs');
  process.exit(1);
}
const pool = new pg.Pool({
  connectionString: url,
  ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
  max: 3,
});

const failures = [];
const warnings = [];
const ok = (m) => console.log(`  ✔ ${m}`);
const fail = (m) => { failures.push(m); console.log(`  ✘ ${m}`); };
const warn = (m) => { warnings.push(m); console.log(`  ⚠ ${m}`); };
const q = async (sql, params) => (await pool.query(sql, params)).rows;

function printResult(result, label) {
  console.log(`\n  Query: ${label}`);
  if (!result.references?.length) {
    console.log('    (no passages returned)');
    return;
  }
  result.references.forEach((r, i) => {
    const p = result.passages[i] || {};
    const cos = p.cosine != null ? ` cos=${p.cosine}` : '';
    console.log(`    ${i + 1}. [${(r.signals || []).join('+') || 'entry-fts'}] score=${r.score ?? '-'}${cos}  ${r.title}${r.pageNumber ? ` p.${r.pageNumber}` : ''} (${r.category})`);
    console.log(`       ${String(p.content || '').replace(/\s+/g, ' ').slice(0, 140)}…`);
  });
  if (result.relevance) {
    console.log(`    relevance grader: kept ${result.relevance.kept}/${result.relevance.checked}${result.relevance.dropped.length ? `, dropped: ${result.relevance.dropped.join(' | ')}` : ''}`);
  }
}

// Pick one or two full sentences from the middle of a chunk — a realistic "question-like" query.
function probeFromChunk(content) {
  const sentences = String(content || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 300);
  if (!sentences.length) return String(content || '').replace(/\s+/g, ' ').slice(0, 200);
  return sentences[Math.floor(sentences.length / 2)];
}

async function main() {
  console.log('\n1) Knowledge base health');
  const ext = await q(`SELECT extversion FROM pg_extension WHERE extname='vector'`);
  if (ext.length) ok(`pgvector ${ext[0].extversion} installed`);
  else fail('pgvector extension is NOT installed — vector search is disabled, only keyword search runs');

  const entries = await q(`SELECT status, count(*)::int n FROM fixera_knowledge_entries GROUP BY status ORDER BY status`);
  console.log(`  entries by status: ${entries.map((e) => `${e.status}=${e.n}`).join(', ') || 'none'}`);
  const active = entries.find((e) => e.status === 'active')?.n || 0;
  if (!active && !DRAFTS) fail('no ACTIVE knowledge entries — assessments only search active entries, so RAG returns nothing');

  const [c] = await q(`
    SELECT count(*)::int total,
           count(c.embedding)::int embedded,
           count(*) FILTER (WHERE e.status='active')::int active_total,
           count(c.embedding) FILTER (WHERE e.status='active')::int active_embedded,
           array_remove(array_agg(DISTINCT c.embedding_model), NULL) models,
           array_remove(array_agg(DISTINCT c.embedding_dim), NULL) dims
      FROM fixera_knowledge_chunks c JOIN fixera_knowledge_entries e ON e.id=c.entry_id`);
  console.log(`  chunks: ${c.total} total, ${c.embedded} embedded | active: ${c.active_embedded}/${c.active_total} embedded`);
  console.log(`  embedding models in DB: ${c.models.join(', ') || 'none'} | dims: ${c.dims.join(', ') || 'none'} | current model: ${getGeminiEmbeddingModel()}`);
  if (c.active_total && c.active_embedded < c.active_total) {
    fail(`${c.active_total - c.active_embedded} active chunks have NO embedding — they are invisible to vector search (run the backfill from the admin Knowledge page)`);
  } else if (c.active_total) ok('every active chunk has an embedding');
  if (c.models.length > 1) fail(`chunks were embedded with ${c.models.length} different models — vectors from different models are not comparable`);
  if (c.models.length === 1 && c.models[0] !== getGeminiEmbeddingModel()) {
    fail(`stored chunks use "${c.models[0]}" but queries now embed with "${getGeminiEmbeddingModel()}" — re-embed the corpus`);
  }
  if (c.dims.some((d) => Number(d) !== EMBEDDING_DIM)) fail(`stored embedding size ${c.dims.join('/')} ≠ expected ${EMBEDDING_DIM}`);

  const empties = await q(`SELECT e.id, e.title FROM fixera_knowledge_entries e
                            WHERE e.status='active' AND NOT EXISTS (SELECT 1 FROM fixera_knowledge_chunks c WHERE c.entry_id=e.id)`);
  if (empties.length) warn(`${empties.length} active entries have no chunks (only the legacy entry-level fallback can find them): ${empties.slice(0, 5).map((e) => `#${e.id} ${e.title}`).join('; ')}`);

  const idx = (await q(`SELECT indexdef FROM pg_indexes WHERE tablename='fixera_knowledge_chunks'`)).map((r) => r.indexdef);
  if (idx.some((d) => /hnsw|ivfflat/i.test(d))) ok('vector index (HNSW/IVFFlat) present');
  else warn('no HNSW/IVFFlat index on embedding — fine for a small corpus, slow when it grows');

  console.log('\n2) Query embedding');
  const t0 = Date.now();
  const vec = await embedText('water heater pilot light keeps going out', { taskType: 'RETRIEVAL_QUERY' });
  if (Array.isArray(vec) && vec.length === EMBEDDING_DIM) ok(`embedding OK (${vec.length}-d, ${Date.now() - t0} ms)`);
  else fail('query embedding returned null — check GEMINI_API_KEY / Vertex credentials. Search silently degrades to keyword-only.');
  const vectorWorks = Array.isArray(vec);

  console.log(`\n3) Self-retrieval recall@${K} (${SAMPLES} random ${DRAFTS ? 'active+draft' : 'active'} chunks)`);
  const sample = await q(`
    SELECT c.id, c.entry_id, c.page_number, c.content, e.title, e.category
      FROM fixera_knowledge_chunks c JOIN fixera_knowledge_entries e ON e.id=c.entry_id
     WHERE ${STATUS_SQL} AND length(c.content) >= 200
     ORDER BY random() LIMIT $1`, [SAMPLES]);
  let hitChunk = 0; let hitEntry = 0; let vectorFired = 0; let mrr = 0;
  const misses = [];
  for (const s of sample) {
    const probe = probeFromChunk(s.content);
    const r = await hybridSearchKnowledge(pool, { category: s.category, query: probe, limit: K, includeDrafts: DRAFTS });
    const refs = r.references || [];
    const chunkPos = refs.findIndex((x) => Number(x.chunkId) === Number(s.id));
    const entryPos = refs.findIndex((x) => Number(x.id) === Number(s.entry_id));
    if (chunkPos >= 0) hitChunk += 1;
    if (entryPos >= 0) { hitEntry += 1; mrr += 1 / (entryPos + 1); } else misses.push({ s, probe, got: refs.slice(0, 3).map((x) => x.title) });
    if (refs.some((x) => (x.signals || []).includes('vector'))) vectorFired += 1;
  }
  const n = sample.length || 1;
  const recall = hitEntry / n;
  console.log(`  same chunk in top ${K}: ${hitChunk}/${sample.length} | same document in top ${K}: ${hitEntry}/${sample.length} (recall ${(recall * 100).toFixed(0)}%) | MRR ${(mrr / n).toFixed(2)}`);
  console.log(`  vector signal fired on ${vectorFired}/${sample.length} queries`);
  if (sample.length && recall < MIN_RECALL) fail(`recall ${(recall * 100).toFixed(0)}% is below ${(MIN_RECALL * 100).toFixed(0)}%`);
  else if (sample.length) ok('recall meets threshold');
  if (sample.length && vectorWorks && vectorFired === 0) {
    fail('vector search never contributed — the pgvector query is failing silently (dimension mismatch? missing column?) or FIXERA_RAG_MIN_SIMILARITY is too high');
  }
  misses.slice(0, 5).forEach((m) => console.log(`    miss: "${m.probe.slice(0, 90)}…" (from ${m.s.title} p.${m.s.page_number ?? '-'}) → got ${m.got.join(' | ') || 'nothing'}`));

  console.log('\n4) Sample queries');
  const cats = await q(`SELECT DISTINCT category FROM fixera_knowledge_entries e WHERE ${STATUS_SQL} LIMIT 5`);
  const queries = customQuery
    ? [{ category: customCategory, query: customQuery }]
    : [
        ...cats.map((r) => ({ category: r.category, query: `${r.category} not working, how do I fix it safely` })),
        // Negative probe: nothing in a home-repair KB should match strongly.
        { category: '', query: 'how do I bake sourdough bread at high altitude', negative: true },
      ];
  for (const item of queries) {
    let r = await hybridSearchKnowledge(pool, { category: item.category, query: item.query, limit: K, includeDrafts: DRAFTS });
    if (GRADE) r = await filterRelevantPassages(r, { query: item.query, category: item.category });
    printResult(r, `${item.query}${item.category ? `  [category=${item.category}]` : ''}`);
    if (item.negative && r.references?.length) {
      warn(`off-topic query returned ${r.references.length} passages — consider raising FIXERA_RAG_MIN_SIMILARITY or use --grade to see if the relevance check drops them`);
    }
  }

  console.log(`\nSummary: ${failures.length} failed, ${warnings.length} warnings`);
  failures.forEach((f) => console.log(`  ✘ ${f}`));
  process.exitCode = failures.length ? 1 : 0;
}

main()
  .catch((err) => { console.error('rag-check crashed:', err); process.exitCode = 1; })
  .finally(() => pool.end());
