/**
 * Offline tests for manual ingestion: OCR by page range, atomic save, duplicate rules,
 * embedding retries and chunk boundaries. No database or network (fake pool + stubbed fetch).
 */
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  extractManualPagesFromPdf,
  groupPageRanges,
  chunkManualPages,
  ingestKnowledgeDocument,
} from './manualIngestor.js';
import { resetPgVectorCache } from '../schema.js';

async function blankPdf(pageCount) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) doc.addPage([200, 200]);
  return Buffer.from(await doc.save());
}

const savedFetch = globalThis.fetch;
const savedEnv = { ...process.env };
beforeEach(() => {
  resetPgVectorCache();
  delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
  delete process.env.GEMINI_BACKEND;
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_EMBEDDING_RETRIES = '2';
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  process.env = { ...savedEnv };
  resetPgVectorCache();
});

// ── OCR (fix 5) ──────────────────────────────────────────────────────────────

test('groupPageRanges makes runs of consecutive pages, capped at the range size', () => {
  assert.deepEqual(groupPageRanges([1, 2, 3, 4, 5, 6, 9, 10, 12], 4), [[1, 2, 3, 4], [5, 6], [9, 10], [12]]);
  assert.deepEqual(groupPageRanges([3, 1, 2, 2]), [[1, 2, 3]]);
});

test('scanned PDF is OCR\'d in page ranges, each call gets a PDF with only those pages', async () => {
  const calls = [];
  const ocrRange = async ({ pdfBase64, pageNumbers, isSubset }) => {
    const sub = await PDFDocument.load(Buffer.from(pdfBase64, 'base64'));
    calls.push({ pageNumbers, isSubset, subsetPages: sub.getPageCount() });
    return pageNumbers.map((n) => ({ pageNumber: n, text: `Scanned text from page ${n} with enough characters.` }));
  };
  const r = await extractManualPagesFromPdf(await blankPdf(10), { ocrRange, ocrReady: () => true });
  assert.equal(r.totalPages, 10);
  assert.deepEqual(calls.map((c) => c.pageNumbers), [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10]]);
  assert.ok(calls.every((c) => c.isSubset && c.subsetPages === c.pageNumbers.length));
  assert.equal(r.pages.length, 10, 'every page of a long scanned manual is read');
  assert.equal(r.pages[9].pageNumber, 10);
  assert.equal(r.extractionMethod, 'gemini_pdf_ocr');
  assert.deepEqual(r.ocrFailedPages, []);
});

test('a range that hits the output limit is retried one page at a time; unreadable pages are reported', async () => {
  const ocrRange = async ({ pageNumbers }) => {
    if (pageNumbers.length > 1) return null; // e.g. provider_max_tokens
    if (pageNumbers[0] === 3) return null; // this page cannot be read at all
    return [{ pageNumber: pageNumbers[0], text: `Page ${pageNumbers[0]} error code table E21 E22 E23 and more text.` }];
  };
  const r = await extractManualPagesFromPdf(await blankPdf(4), { ocrRange, ocrReady: () => true });
  assert.deepEqual(r.pages.map((p) => p.pageNumber), [1, 2, 4]);
  assert.deepEqual(r.ocrFailedPages, [3]);
});

test('OCR not configured → scanned pages are reported instead of silently saving nothing', async () => {
  const r = await extractManualPagesFromPdf(await blankPdf(3), { ocrRange: async () => assert.fail('no OCR'), ocrReady: () => false });
  assert.equal(r.extractionMethod, 'pdf_text_empty');
  assert.deepEqual(r.ocrFailedPages, [1, 2, 3]);
});

test('OCR page cap is respected and the rest is reported', async () => {
  process.env.FIXERA_OCR_MAX_PAGES = '2';
  const seen = [];
  const r = await extractManualPagesFromPdf(await blankPdf(5), {
    ocrRange: async ({ pageNumbers }) => { seen.push(...pageNumbers); return pageNumbers.map((n) => ({ pageNumber: n, text: `page ${n} text long enough here` })); },
    ocrReady: () => true,
  });
  assert.deepEqual(seen, [1, 2]);
  assert.deepEqual(r.ocrFailedPages, [3, 4, 5]);
});

// ── Chunking ─────────────────────────────────────────────────────────────────

test('chunk overlap starts at a word boundary, never mid-word', () => {
  const text = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
  const chunks = chunkManualPages([{ pageNumber: 1, text }], { chunkChars: 300, overlapChars: 50 });
  assert.ok(chunks.length > 3);
  for (const c of chunks) assert.match(c.content, /^word\d+/, `chunk starts mid-word: "${c.content.slice(0, 12)}"`);
});

// ── Atomic save, duplicates, embeddings (fixes 4 + 8) ────────────────────────

function fakePool({ failChunkInsert = false, dupRows = [] } = {}) {
  const calls = [];
  const client = {
    async query(sql, params) { return pool.query(sql, params); },
    release() { calls.push({ sql: 'RELEASE' }); },
  };
  const pool = {
    calls,
    async connect() { return client; },
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM pg_extension/.test(sql)) return { rows: [{}] };
      if (/WHERE checksum=\$1/.test(sql)) return { rows: dupRows };
      if (/INSERT INTO fixera_knowledge_entries/.test(sql)) return { rows: [{ id: 5, title: params[0], status: params[5] }] };
      if (/INSERT INTO fixera_knowledge_chunks/.test(sql) && failChunkInsert) throw new Error('disk full');
      return { rows: [], rowCount: 0 };
    },
  };
  return pool;
}
const embeddingOk = (n) => ({ ok: true, status: 200, json: async () => ({ embeddings: Array.from({ length: n }, () => ({ values: Array(768).fill(0.02) })) }) });

test('document + chunks are saved in one transaction with batched inserts', async () => {
  globalThis.fetch = async (_url, init) => embeddingOk(JSON.parse(init.body).requests.length);
  const pool = fakePool();
  const content = Array.from({ length: 150 }, (_, i) => `Sentence number ${i} about the pump and the inlet filter.`).join(' ');
  const r = await ingestKnowledgeDocument(pool, { title: 'Pump manual', category: 'plumbing', content });
  const sqls = pool.calls.map((c) => c.sql);
  const begin = sqls.indexOf('BEGIN');
  const commit = sqls.indexOf('COMMIT');
  assert.ok(begin >= 0 && commit > begin);
  const between = sqls.slice(begin, commit);
  assert.ok(between.some((s) => /INSERT INTO fixera_knowledge_entries/.test(s)));
  assert.ok(between.some((s) => /DELETE FROM fixera_knowledge_chunks/.test(s)));
  const chunkInserts = between.filter((s) => /INSERT INTO fixera_knowledge_chunks/.test(s));
  assert.equal(chunkInserts.length, Math.ceil(r.chunkCount / 100), 'one INSERT per 100 chunks');
  assert.equal(r.embeddedCount, r.chunkCount);
  assert.equal(r.embeddingFailed, 0);
  assert.ok(sqls.includes('RELEASE'));
});

test('a failure while saving chunks rolls back the whole document', async () => {
  globalThis.fetch = async (_url, init) => embeddingOk(JSON.parse(init.body).requests.length);
  const pool = fakePool({ failChunkInsert: true });
  await assert.rejects(ingestKnowledgeDocument(pool, { title: 'T', content: 'Some manual text that is long enough.' }), /disk full/);
  const sqls = pool.calls.map((c) => c.sql);
  assert.ok(sqls.includes('ROLLBACK'));
  assert.ok(!sqls.includes('COMMIT'));
  assert.ok(sqls.includes('RELEASE'), 'connection returned even after a failure');
});

test('duplicate check ignores archived copies', async () => {
  globalThis.fetch = async (_url, init) => embeddingOk(JSON.parse(init.body).requests.length);
  const pool = fakePool();
  await ingestKnowledgeDocument(pool, { title: 'T', content: 'Some manual text that is long enough.' });
  const dup = pool.calls.find((c) => /WHERE checksum=\$1/.test(c.sql));
  assert.match(dup.sql, /status <> 'archived'/);

  const pool2 = fakePool({ dupRows: [{ id: 9, title: 'T', status: 'active' }] });
  const r = await ingestKnowledgeDocument(pool2, { title: 'T', content: 'Some manual text that is long enough.' });
  assert.equal(r.duplicate, true);
  assert.equal(r.id, 9);
});

test('rate-limited embeddings are retried; passages that still fail are reported, not hidden', async () => {
  let n = 0;
  globalThis.fetch = async (_url, init) => {
    n += 1;
    return n === 1 ? { ok: false, status: 429, json: async () => ({}) } : embeddingOk(JSON.parse(init.body).requests.length);
  };
  const r = await ingestKnowledgeDocument(fakePool(), { title: 'T', content: 'Some manual text that is long enough.' });
  assert.equal(n, 2, 'one retry after 429');
  assert.equal(r.embeddingFailed, 0);

  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const r2 = await ingestKnowledgeDocument(fakePool(), { title: 'T2', content: 'Other manual text that is long enough.' });
  assert.equal(r2.embeddingFailed, r2.chunkCount);
  assert.match(r2.warnings.join(' '), /no embedding yet/);
});

test('a bad request (400) is not retried', async () => {
  let n = 0;
  globalThis.fetch = async () => { n += 1; return { ok: false, status: 400, json: async () => ({}) }; };
  await ingestKnowledgeDocument(fakePool(), { title: 'T', content: 'Some manual text that is long enough.' });
  assert.equal(n, 1);
});
