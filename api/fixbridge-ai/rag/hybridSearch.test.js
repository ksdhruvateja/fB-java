/**
 * Offline tests for hybridSearchKnowledge: no database, no network.
 * A fake pool answers each SQL query by shape, and fetch is stubbed so the query embedding
 * "succeeds" — this exercises the real fusion / threshold / fallback logic.
 * `migrated: true` simulates a database with the scale-support columns (tsv, entry_status).
 */
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { hybridSearchKnowledge, extractModelCandidates, resetHybridSearchCache } from './hybridSearch.js';
import { resetPgVectorCache } from '../schema.js';
import { getRagHealthStats, resetRagHealthStats } from '../observability/ragHealth.js';

const row = (id, extra = {}) => ({
  id, entry_id: 100 + id, page_number: id, service_slug: 'appliances', brand: null, model_number: null,
  content: `passage ${id}`, title: `Manual ${id}`, category: 'appliances', source: null, version: '1.0', status: 'active',
  ...extra,
});

const isModelQuery = (sql) => /lower\(c\.model_number\) = ANY/.test(sql);

/** Fake pg pool. Options decide what each kind of query returns; every call is recorded. */
function fakePool({
  vector = true, vectorRows = [], ftsRows = [], looseRows = [], modelRows = [], entryRows = [],
  failVector = false, migrated = false, withConnect = false,
} = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/information_schema\.columns/.test(sql)) {
        return { rows: migrated ? [{ column_name: 'tsv' }, { column_name: 'entry_status' }] : [] };
      }
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
      if (/FROM pg_extension/.test(sql)) return { rows: vector ? [{ '?column?': 1 }] : [] };
      if (/CREATE EXTENSION/.test(sql)) { if (!vector) throw new Error('no ext'); return { rows: [] }; }
      if (/<=> \$1::vector/.test(sql)) { if (failVector) throw new Error('dimension mismatch'); return { rows: vectorRows }; }
      if (/replace\(plainto_tsquery/.test(sql)) return { rows: looseRows };
      if (/ts_rank/.test(sql) && /fixera_knowledge_chunks/.test(sql)) return { rows: ftsRows };
      if (isModelQuery(sql)) return { rows: modelRows };
      if (/FROM fixera_knowledge_entries\s+WHERE/.test(sql)) return { rows: entryRows };
      return { rows: [] };
    },
  };
  if (withConnect) {
    pool.connect = async () => ({ query: pool.query, release() { calls.push({ sql: 'RELEASE' }); } });
  }
  return pool;
}

const savedFetch = globalThis.fetch;
const savedEnv = { ...process.env };
beforeEach(() => {
  resetPgVectorCache();
  resetHybridSearchCache();
  resetRagHealthStats();
  process.env.GEMINI_QUERY_EMBEDDING_RETRIES = '0';
  delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
  delete process.env.GEMINI_BACKEND;
  delete process.env.FIXERA_RAG_MIN_SIMILARITY;
  delete process.env.FIXERA_RAG_RELATIVE_MARGIN;
  delete process.env.FIXERA_RAG_EF_SEARCH;
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ embedding: { values: Array(768).fill(0.01) } }) });
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  process.env = { ...savedEnv };
  resetPgVectorCache();
  resetHybridSearchCache();
});

test('no pool → empty result, never throws', async () => {
  assert.deepEqual(await hybridSearchKnowledge(null, { query: 'x' }), { items: [], references: [], passages: [] });
});

test('vector hits below the similarity floor or far from the best hit are dropped', async () => {
  const pool = fakePool({
    vectorRows: [
      row(1, { cosine_sim: 0.80 }),
      row(2, { cosine_sim: 0.74 }), // within 0.08 of best → kept
      row(3, { cosine_sim: 0.70 }), // > 0.08 below best → dropped
      row(4, { cosine_sim: 0.55 }), // below 0.6 floor → dropped
    ],
  });
  const r = await hybridSearchKnowledge(pool, { category: 'appliances', query: 'washer will not drain' });
  assert.deepEqual(r.references.map((x) => x.chunkId), [1, 2]);
  assert.deepEqual(r.references[0].signals, ['vector']);
  assert.equal(r.passages[0].cosine, 0.8);
});

test('RRF: a passage found by BOTH vector and keyword search outranks single-signal passages', async () => {
  const pool = fakePool({
    vectorRows: [row(1, { cosine_sim: 0.80 }), row(2, { cosine_sim: 0.79 })],
    ftsRows: [row(2), row(3)],
  });
  const r = await hybridSearchKnowledge(pool, { category: 'appliances', query: 'drain pump' });
  assert.equal(r.references[0].chunkId, 2);
  assert.deepEqual(r.references[0].signals.sort(), ['keyword_fts', 'vector']);
  assert.ok(r.references[0].score > r.references[1].score);
});

test('exact model-number match is boosted to the top; text match stays inside the service', async () => {
  const pool = fakePool({
    vectorRows: [row(1, { cosine_sim: 0.82 })],
    ftsRows: [row(1)],
    modelRows: [row(7, { model_number: 'WTW5000DW' })],
  });
  const r = await hybridSearchKnowledge(pool, { query: 'my WTW5000DW shows error', category: 'appliances' });
  assert.equal(r.references[0].chunkId, 7);
  assert.ok(r.references[0].signals.includes('model_exact'));
  const modelCall = pool.calls.find((c) => isModelQuery(c.sql));
  assert.deepEqual(modelCall.params[0], ['wtw5000dw']);
  assert.equal(modelCall.params[2], 'appliances');
  assert.equal(modelCall.params[3], '%WTW5000DW%');
  assert.match(modelCall.sql, /c\.content ILIKE \$4/);
  assert.doesNotMatch(modelCall.sql, /unnest/);
});

test('short error codes are not text-matched (too common); LIKE wildcards in codes are escaped', async () => {
  const pool = fakePool({ vectorRows: [row(1, { cosine_sim: 0.8 })] });
  await hybridSearchKnowledge(pool, { query: 'error', modelNumbers: ['F5'] });
  const call = pool.calls.find((c) => isModelQuery(c.sql));
  assert.doesNotMatch(call.sql, /ILIKE/);
  assert.equal(call.params.length, 2, 'no unused parameters are sent');

  const pool2 = fakePool({ vectorRows: [row(1, { cosine_sim: 0.8 })] });
  await hybridSearchKnowledge(pool2, { query: 'error', modelNumbers: ['E_2%'] });
  const call2 = pool2.calls.find((c) => isModelQuery(c.sql));
  assert.equal(call2.params[3], '%E\\_2\\%%');
});

test('vector query failing (e.g. dimension mismatch) degrades to keyword search', async () => {
  const pool = fakePool({ failVector: true, ftsRows: [row(5)] });
  const r = await hybridSearchKnowledge(pool, { query: 'furnace short cycling' });
  assert.deepEqual(r.references.map((x) => x.chunkId), [5]);
  assert.deepEqual(r.references[0].signals, ['keyword_fts']);
});

test('embedding API down → vector search is skipped, keyword search still answers', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const pool = fakePool({ vectorRows: [row(1, { cosine_sim: 0.9 })], ftsRows: [row(9)] });
  const r = await hybridSearchKnowledge(pool, { query: 'water heater' });
  assert.ok(!pool.calls.some((c) => /<=>/.test(c.sql)), 'no vector query without an embedding');
  assert.deepEqual(r.references.map((x) => x.chunkId), [9]);
});

test('drafts are excluded unless includeDrafts is set (admin preview only)', async () => {
  for (const migrated of [false, true]) {
    const pool = fakePool({ migrated, vectorRows: [row(1, { cosine_sim: 0.8 })] });
    await hybridSearchKnowledge(pool, { query: 'q' });
    const chunkQueries = pool.calls.filter((c) => /fixera_knowledge_chunks/.test(c.sql) && !/information_schema/.test(c.sql));
    assert.ok(chunkQueries.length);
    assert.ok(chunkQueries.every((c) => /e\.status IN \('active'\)/.test(c.sql) && !/draft/.test(c.sql)));

    const pool2 = fakePool({ migrated, vectorRows: [row(1, { cosine_sim: 0.8 })] });
    await hybridSearchKnowledge(pool2, { query: 'q', includeDrafts: true });
    assert.ok(pool2.calls.some((c) => /\('active', 'draft'\)/.test(c.sql)));
    resetHybridSearchCache();
  }
});

test('loose keyword pass only re-ranks passages already found, never adds new ones', async () => {
  const pool = fakePool({
    vectorRows: [row(1, { cosine_sim: 0.8 })],
    ftsRows: [],
    looseRows: [row(1)],
  });
  const r = await hybridSearchKnowledge(pool, { query: 'why does my washing machine stop mid cycle' });
  const loose = pool.calls.find((c) => /replace\(plainto_tsquery/.test(c.sql));
  assert.deepEqual(loose.params[2], [1], 'loose pass restricted to already-found chunk ids');
  assert.deepEqual(r.references[0].signals.sort(), ['keyword_fts', 'vector']);
});

test('limit is clamped to 1..10 and citations include title + page', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => row(i + 1, { cosine_sim: 0.8 }));
  const r = await hybridSearchKnowledge(fakePool({ vectorRows: rows }), { query: 'q', limit: 50 });
  assert.equal(r.references.length, 10);
  assert.match(r.items[0], /^\[Manual 1, p\.1\] passage 1$/);
});

test('no chunk hits → falls back to legacy entry-level search', async () => {
  const pool = fakePool({ vector: false, entryRows: [{ id: 3, title: 'Old note', category: 'plumbing', content: 'shut the valve', source: null }] });
  const r = await hybridSearchKnowledge(pool, { query: 'valve', category: 'plumbing' });
  assert.deepEqual(r.items, ['Old note: shut the valve']);
  assert.equal(r.references[0].id, 3);
});

test('extractModelCandidates finds model numbers and ignores plain words', () => {
  assert.deepEqual(extractModelCandidates('Whirlpool WTW5000DW and GE GTW465ASNWW washer'), ['WTW5000DW', 'GTW465ASNWW']);
  assert.deepEqual(extractModelCandidates('my washer is broken'), []);
});

// ── Scale fixes (migrated database) ──────────────────────────────────────────

test('migrated DB: keyword search uses the indexed tsv column and the chunk status copy', async () => {
  const pool = fakePool({ migrated: true, vectorRows: [row(1, { cosine_sim: 0.8 })], ftsRows: [row(1)] });
  await hybridSearchKnowledge(pool, { category: 'appliances', query: 'drain pump' });
  const fts = pool.calls.find((c) => /ts_rank/.test(c.sql) && !/replace\(plainto/.test(c.sql));
  assert.match(fts.sql, /c\.tsv @@ plainto_tsquery/);
  assert.doesNotMatch(fts.sql, /to_tsvector/);
  assert.match(fts.sql, /c\.entry_status IN \('active'\) AND e\.status IN \('active'\)/);
});

test('old DB without tsv column still works with the inline expression', async () => {
  const pool = fakePool({ migrated: false, ftsRows: [row(4)] });
  const r = await hybridSearchKnowledge(pool, { query: 'drain pump' });
  const fts = pool.calls.find((c) => /ts_rank/.test(c.sql));
  assert.match(fts.sql, /to_tsvector\('english'/);
  assert.deepEqual(r.references.map((x) => x.chunkId), [4]);
});

test('migrated DB: vector search runs on chunks alone with HNSW iterative scan, then joins', async () => {
  const pool = fakePool({ migrated: true, withConnect: true, vectorRows: [row(1, { cosine_sim: 0.8 })] });
  const r = await hybridSearchKnowledge(pool, { category: 'appliances', query: 'washer will not spin' });
  const i = pool.calls.findIndex((c) => /<=> \$1::vector/.test(c.sql));
  assert.match(pool.calls[i - 1].sql, /SET LOCAL hnsw\.iterative_scan = relaxed_order; SET LOCAL hnsw\.ef_search = 100/);
  assert.match(pool.calls[i].sql, /FROM fixera_knowledge_chunks c\s+WHERE c\.entry_status IN \('active'\)/);
  assert.match(pool.calls[i].sql, /\) v\s+JOIN fixera_knowledge_entries e/);
  assert.match(pool.calls[i + 1].sql, /^COMMIT/);
  assert.ok(pool.calls.some((c) => c.sql === 'RELEASE'), 'connection is returned to the pool');
  assert.deepEqual(r.references.map((x) => x.chunkId), [1]);
});

test('ef_search is configurable and clamped', async () => {
  process.env.FIXERA_RAG_EF_SEARCH = '5000';
  const pool = fakePool({ migrated: true, withConnect: true, vectorRows: [row(1, { cosine_sim: 0.8 })] });
  await hybridSearchKnowledge(pool, { query: 'q' });
  assert.ok(pool.calls.some((c) => /ef_search = 1000/.test(c.sql)));
});

// ── Health reporting (fix 7) ─────────────────────────────────────────────────

test('each search reports what every step did', async () => {
  const r = await hybridSearchKnowledge(fakePool({ vectorRows: [row(1, { cosine_sim: 0.8 })], ftsRows: [row(1)] }), { query: 'drain pump' });
  assert.deepEqual(r.diagnostics, { vector: 'used', keyword: 'used', model: 'skipped', fallback: null });
});

test('a failing vector query is counted and logged instead of silently ignored', async () => {
  const r = await hybridSearchKnowledge(fakePool({ failVector: true, ftsRows: [row(5)] }), { query: 'furnace' });
  assert.equal(r.diagnostics.vector, 'error');
  const h = getRagHealthStats();
  assert.equal(h.vector.error, 1);
  assert.equal(h.lastErrors[0].kind, 'vector');
  assert.match(h.lastErrors[0].message, /dimension mismatch/);
});

test('embedding outage marks searches unhealthy once most recent searches lack vector search', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  process.env.FIXERA_RAG_ALERT_COOLDOWN_MS = '999999999';
  for (let i = 0; i < 12; i += 1) {
    const r = await hybridSearchKnowledge(fakePool({ ftsRows: [row(9)] }), { query: 'water heater' });
    assert.equal(r.diagnostics.vector, 'no_embedding');
  }
  const h = getRagHealthStats();
  assert.equal(h.vector.noEmbedding, 12);
  assert.equal(h.healthy, false);
  assert.ok(h.lastAlertAt, 'admins were alerted');
});

test('relevance check falling back is counted', async () => {
  const { filterRelevantPassages } = await import('./hybridSearch.js');
  await filterRelevantPassages({ items: ['x'], references: [{}], passages: [{ title: 'A', cosine: 0.9 }] }, { query: 'q', grade: async () => ({ ok: false, code: 'provider_timeout' }) });
  assert.equal(getRagHealthStats().relevanceCheckFallback, 1);
});

test('relevance check unavailable: passages found by both vector and keyword search are kept', async () => {
  const { filterRelevantPassages } = await import('./hybridSearch.js');
  const r = await filterRelevantPassages({
    items: ['a', 'b', 'c'], references: [{ id: 1 }, { id: 2 }, { id: 3 }],
    passages: [
      { title: 'A', cosine: 0.70, signals: ['vector', 'keyword_fts'] },
      { title: 'B', cosine: 0.66, signals: ['vector'] },
      { title: 'C', cosine: 0.80, signals: ['vector'] },
    ],
  }, { query: 'q', grade: async () => ({ ok: false, code: 'provider_http_429' }) });
  assert.deepEqual(r.items, ['a', 'c']);
});
