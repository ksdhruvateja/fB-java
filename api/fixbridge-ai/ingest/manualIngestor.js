/**
 * Track 0: Standalone Manual Ingestion & Knowledge Pipeline (K1–K6).
 *
 * - Extracts page-by-page text from PDFs via `unpdf`.
 * - Pages with no text layer (scans, photos of pages) are read with Gemini OCR in small page
 *   ranges, so a long scanned manual is read completely instead of hitting the output limit.
 * - Chunks passages with page numbers, brand/model tags, SHA-256 checksums,
 *   and stores Gemini embeddings (768-dim) in Neon PostgreSQL (`fixera_knowledge_chunks`).
 * - Saving is atomic: the document and all of its chunks are written in one transaction.
 */

import { createHash } from 'node:crypto';
import { extractText } from 'unpdf';
import { PDFDocument } from 'pdf-lib';
import { EMBEDDING_DIM, ensureFixbridgeAiSchema, isPgVectorAvailable } from '../schema.js';
import { createCompletion, embedBatch, getGeminiEmbeddingModel, isGeminiReady } from '../providers/gemini.js';
import { normalizePolicyKey } from '../policies/servicePolicies.js';
import { traceSpan } from '../observability/langsmith.js';

// A page with less text than this is treated as scanned and sent to OCR.
const OCR_MIN_PAGE_CHARS = 30;
const OCR_INLINE_LIMIT_BYTES = 15_000_000;

function cleanText(value, maxLength = 200000) {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
}

function normalizeTags(value) {
  const source = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(source.map((t) => String(t || '').trim().slice(0, 40).toLowerCase()).filter(Boolean))].slice(0, 20);
}

function extractModelHint(text = '') {
  const m = String(text || '').match(/\b([A-Z]{1,4}[0-9]{2,}[A-Z0-9-]{1,12})\b/);
  return m ? m[1] : null;
}

function vectorLiteral(values) {
  if (!Array.isArray(values) || !values.length) return null;
  return `[${values.map((v) => Number(v) || 0).join(',')}]`;
}

function envInt(name, fallback, min, max) {
  const n = Math.round(Number(process.env[name] ?? fallback));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** Runs `fn` over `items` with at most `limit` running at once; keeps input order. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Groups page numbers into runs of consecutive pages, each at most `size` long. */
export function groupPageRanges(pageNumbers = [], size = 4) {
  const sorted = [...new Set(pageNumbers.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  const ranges = [];
  let current = [];
  for (const n of sorted) {
    if (current.length && (n !== current[current.length - 1] + 1 || current.length >= size)) {
      ranges.push(current);
      current = [];
    }
    current.push(n);
  }
  if (current.length) ranges.push(current);
  return ranges;
}

function parseOcrJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed?.pages) ? parsed.pages : null;
}

/**
 * Default OCR for one page range. `pdfBase64` is either a small PDF holding exactly these pages
 * (`isSubset`), or the whole document when it could not be split (then the model is told which
 * pages to read). Returns [{ pageNumber, text }] with real page numbers, or null on failure.
 */
async function geminiOcrRange({ pdfBase64, pageNumbers, isSubset }) {
  const first = pageNumbers[0];
  const last = pageNumbers[pageNumbers.length - 1];
  const scope = isSubset
    ? `This PDF holds ${pageNumbers.length} page${pageNumbers.length === 1 ? '' : 's'}. Number them 1 to ${pageNumbers.length} in order.`
    : `Read ONLY pages ${first} to ${last} of this PDF and use those real page numbers.`;
  const res = await createCompletion({
    messages: [
      {
        role: 'system',
        content: 'You extract exact repair manual text, error-code tables, part numbers, and safety notices page by page. '
          + 'Output ONLY valid JSON: {"pages":[{"pageNumber":1,"text":"..."}]}. Never invent content. A page with no readable text gets "text":"".',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: `${scope} Extract all readable repair text, model numbers, and error-code tables.` },
          { type: 'file_url', file_url: { url: `data:application/pdf;base64,${pdfBase64}` } },
        ],
      },
    ],
    temperature: 0.1,
    maxTokens: 8192,
    responseFormat: { type: 'json_object' },
    timeoutMs: 90000,
  });
  if (!res?.ok || !res.text) return null;
  let pages;
  try {
    pages = parseOcrJson(res.text);
  } catch {
    return null;
  }
  if (!pages) return null;
  return pages
    .map((p, idx) => {
      const n = Number(p?.pageNumber) || idx + 1;
      const pageNumber = isSubset ? pageNumbers[n - 1] : n;
      return pageNumber && pageNumbers.includes(pageNumber) ? { pageNumber, text: cleanText(p?.text, 40000) } : null;
    })
    .filter(Boolean);
}

/**
 * Extracts text page by page. Pages without a text layer are OCR'd in ranges of
 * FIXERA_OCR_PAGES_PER_CALL pages (default 4), FIXERA_OCR_CONCURRENCY at a time (default 2).
 * A range that fails (output limit, bad JSON) is retried one page at a time.
 * `ocrFailedPages` lists pages that still could not be read, so the caller can report them.
 */
export async function extractManualPagesFromPdf(pdfBuffer, { enableOcr = true, ocrRange = geminiOcrRange, ocrReady = isGeminiReady } = {}) {
  const buffer = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer);
  if (!buffer.length) {
    throw Object.assign(new Error('PDF file is empty.'), { code: 'EMPTY_PDF' });
  }

  let totalPages = 0;
  let pages = [];
  try {
    const parsed = await extractText(new Uint8Array(buffer), { mergePages: false });
    totalPages = Number(parsed?.totalPages || 0);
    const rawPages = Array.isArray(parsed?.text) ? parsed.text : [String(parsed?.text || '')];
    pages = rawPages.map((text, idx) => ({ pageNumber: idx + 1, text: cleanText(text, 40000) }));
    if (!totalPages) totalPages = pages.length;
  } catch {
    pages = [];
  }

  let pdfDoc = null;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
    if (!totalPages) totalPages = pdfDoc.getPageCount();
  } catch {
    pdfDoc = null;
  }

  const textPages = pages.filter((p) => p.text.length > 0);
  const byNumber = new Map(textPages.map((p) => [p.pageNumber, p]));
  const scanned = [];
  for (let n = 1; n <= totalPages; n += 1) {
    if ((byNumber.get(n)?.text.length || 0) < OCR_MIN_PAGE_CHARS) scanned.push(n);
  }
  const maxOcrPages = envInt('FIXERA_OCR_MAX_PAGES', 500, 1, 5000);
  const toOcr = scanned.slice(0, maxOcrPages);

  const done = (method, ocrFailedPages = []) => ({
    totalPages: totalPages || textPages.length || 1,
    pages: [...byNumber.values()].sort((a, b) => a.pageNumber - b.pageNumber),
    extractionMethod: method,
    ocrPages: toOcr.length - ocrFailedPages.length,
    ocrFailedPages,
  });

  if (!toOcr.length || !enableOcr) return done(textPages.length ? 'pdf_text' : 'pdf_text_empty');
  if (!ocrReady()) return done(textPages.length ? 'pdf_text' : 'pdf_text_empty', scanned);
  // Without a splittable PDF the whole file goes to the model with each range; keep it within limits.
  if (!pdfDoc && buffer.length > OCR_INLINE_LIMIT_BYTES) return done(textPages.length ? 'pdf_text' : 'pdf_text_empty', scanned);

  const subsetBase64 = async (pageNumbers) => {
    if (!pdfDoc) return { pdfBase64: buffer.toString('base64'), isSubset: false };
    const out = await PDFDocument.create();
    const copied = await out.copyPages(pdfDoc, pageNumbers.map((n) => n - 1));
    copied.forEach((p) => out.addPage(p));
    return { pdfBase64: Buffer.from(await out.save()).toString('base64'), isSubset: true };
  };
  const readRange = async (pageNumbers) => {
    try {
      const { pdfBase64, isSubset } = await subsetBase64(pageNumbers);
      return await ocrRange({ pdfBase64, pageNumbers, isSubset });
    } catch {
      return null;
    }
  };

  const failed = [];
  const ranges = groupPageRanges(toOcr, envInt('FIXERA_OCR_PAGES_PER_CALL', 4, 1, 20));
  await mapLimit(ranges, envInt('FIXERA_OCR_CONCURRENCY', 2, 1, 8), async (range) => {
    let result = await readRange(range);
    // Range too long for one answer or unreadable → one page at a time.
    if (!result && range.length > 1) {
      result = [];
      for (const n of range) {
        const one = await readRange([n]);
        if (one) result.push(...one);
        else failed.push(n);
      }
    } else if (!result) {
      failed.push(...range);
      return;
    }
    for (const p of result) {
      if (p.text && p.text.length > (byNumber.get(p.pageNumber)?.text.length || 0)) byNumber.set(p.pageNumber, p);
    }
  });
  failed.push(...scanned.slice(maxOcrPages));
  failed.sort((a, b) => a - b);

  const ocrUsed = toOcr.length > failed.length;
  const method = !ocrUsed ? (textPages.length ? 'pdf_text' : 'pdf_text_empty') : textPages.length ? 'pdf_text+gemini_ocr' : 'gemini_pdf_ocr';
  return done(method, failed);
}

export function chunkManualPages(pages = [], { chunkChars = 1000, overlapChars = 150, brand = null, modelNumber = null } = {}) {
  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const pageNumber = Number(page?.pageNumber) || null;
    const text = cleanText(page?.text || '', 60000);
    if (!text) continue;

    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + chunkChars, text.length);
      if (end < text.length) {
        const breakPos = Math.max(text.lastIndexOf('\n', end), text.lastIndexOf('. ', end));
        if (breakPos > start + Math.floor(chunkChars * 0.5)) end = breakPos + 1;
      }
      const snippet = text.slice(start, end).trim();
      if (snippet.length >= 20) {
        const detectedModel = modelNumber || extractModelHint(snippet);
        chunks.push({
          chunkIndex,
          pageNumber,
          brand: brand ? String(brand).trim().slice(0, 80) : null,
          modelNumber: detectedModel ? String(detectedModel).trim().slice(0, 80) : null,
          content: snippet,
          tokenEstimate: Math.ceil(snippet.length / 4),
        });
        chunkIndex += 1;
      }
      if (end >= text.length) break;
      // Overlap starts at the next word boundary, not mid-word ("mp to the spray gun").
      let nextStart = Math.max(end - overlapChars, start + 1);
      const boundary = text.slice(nextStart, end).search(/\s/);
      if (boundary >= 0) nextStart += boundary + 1;
      start = nextStart;
    }
  }

  return chunks;
}

export function normalizeManualInput(input = {}) {
  const title = cleanText(input.title, 160);
  const rawCategory = cleanText(input.category || 'general', 80).toLowerCase();
  const category = rawCategory === 'general' ? 'general' : normalizePolicyKey(rawCategory);
  const content = cleanText(input.content, 200000);
  const status = ['draft', 'active', 'archived'].includes(input.status) ? input.status : 'active';
  if (!title || !content) {
    throw Object.assign(new Error('A title and knowledge content are required.'), { code: 'KNOWLEDGE_CONTENT_REQUIRED' });
  }
  return {
    title,
    category,
    rawCategory,
    content,
    tags: normalizeTags(input.tags),
    source: cleanText(input.source, 240) || null,
    version: cleanText(input.version || '1.0', 40),
    brand: cleanText(input.brand, 80) || null,
    modelPattern: cleanText(input.modelPattern || input.modelNumber, 120) || null,
    verified: Boolean(input.verified),
    status,
  };
}

/** K1–K6 knowledge ingestion, traced in LangSmith as one run per document. */
export async function ingestKnowledgeDocument(pool, input = {}, actorUserId = null) {
  return traceSpan('Knowledge Base · Ingest document', () => ingestKnowledgeDocumentInner(pool, input, actorUserId), {
    runType: 'chain',
    tags: ['knowledge-base', 'ingest', input.pdfBase64 || input.pdfBuffer ? 'pdf' : 'text'],
    metadata: { category: input.category || 'general', status: input.status || 'active' },
    // The document body itself is not sent to the trace; only what describes it.
    inputs: { title: input.title || '', category: input.category || 'general', brand: input.brand || '', modelNumber: input.modelNumber || '', isPdf: Boolean(input.pdfBase64 || input.pdfBuffer), textChars: String(input.content || '').length },
  });
}

/** Multi-row INSERT, 100 chunks per statement (one round trip per 100 instead of per chunk). */
async function insertChunkRows(db, rows, { vectorEnabled }) {
  const cols = ['entry_id', 'chunk_index', 'page_number', 'service_slug', 'brand', 'model_number', 'content', 'token_estimate', 'metadata'];
  const casts = { metadata: '::jsonb', embedding: '::vector' };
  if (vectorEnabled) cols.push('embedding_model', 'embedding_dim', 'embedding');
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const params = [];
    const tuples = batch.map((row) => `(${cols.map((col) => {
      params.push(row[col] ?? null);
      return `$${params.length}${casts[col] || ''}`;
    }).join(',')})`);
    await db.query(`INSERT INTO fixera_knowledge_chunks (${cols.join(', ')}) VALUES ${tuples.join(',')}`, params);
  }
}

async function ingestKnowledgeDocumentInner(pool, input = {}, actorUserId = null) {
  await ensureFixbridgeAiSchema(pool);
  const vectorEnabled = await isPgVectorAvailable(pool);
  const warnings = [];

  let pages = Array.isArray(input.pages) ? input.pages : null;
  let extractionMethod = 'text';
  let pageCount = pages?.length || null;
  let ocrFailedPages = [];
  let rawContent = input.content || '';

  if (input.pdfBase64 || Buffer.isBuffer(input.pdfBuffer)) {
    const buf = Buffer.isBuffer(input.pdfBuffer)
      ? input.pdfBuffer
      : Buffer.from(String(input.pdfBase64).replace(/^data:application\/pdf;base64,/i, ''), 'base64');
    const extracted = await traceSpan('Extract PDF pages', async () => {
      const r = await extractManualPagesFromPdf(buf, { enableOcr: input.enableOcr !== false });
      return { ...r, pagesPreview: (r.pages || []).slice(0, 5).map((p) => ({ page: p.pageNumber, chars: p.text.length, start: p.text.slice(0, 200) })) };
    }, { runType: 'tool', tags: ['pdf'], inputs: { bytes: buf.length } });
    pages = extracted.pages;
    pageCount = extracted.totalPages;
    extractionMethod = extracted.extractionMethod;
    ocrFailedPages = extracted.ocrFailedPages || [];
    if (ocrFailedPages.length) {
      warnings.push(`${ocrFailedPages.length} page(s) could not be read (no text layer and OCR failed): ${ocrFailedPages.slice(0, 20).join(', ')}${ocrFailedPages.length > 20 ? '…' : ''}`);
    }
    if (!rawContent && pages.length) {
      rawContent = pages.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
    }
  }

  const entry = normalizeManualInput({ ...input, content: rawContent });
  const checksum = createHash('sha256').update(entry.content).digest('hex');
  const existingId = Number(input.id);
  const isUpdate = Number.isInteger(existingId) && existingId > 0;

  // Same document uploaded again (identical extracted text) → keep the existing entry.
  // An archived copy does not count: re-uploading an archived manual brings it back as new.
  if (!isUpdate && input.skipDuplicates !== false) {
    const { rows: dup } = await pool.query(
      `SELECT id, title, category, status FROM fixera_knowledge_entries
        WHERE checksum=$1 AND status <> 'archived' ORDER BY id LIMIT 1`,
      [checksum]
    ).catch(() => ({ rows: [] }));
    if (dup[0]) return { ...dup[0], duplicate: true, chunkCount: 0, embeddedCount: 0, embeddingFailed: 0, extractionMethod, ocrFailedPages, warnings };
  }

  const pageInputs = pages?.length ? pages : [{ pageNumber: 1, text: entry.content }];
  const chunks = chunkManualPages(pageInputs, {
    brand: entry.brand,
    modelNumber: entry.modelPattern,
  });

  // Embeddings are made before the transaction opens, so no database lock is held during API calls.
  const embModel = getGeminiEmbeddingModel();
  const wantEmbeddings = vectorEnabled && chunks.length && input.generateEmbeddings !== false;
  let embeddings = [];
  if (wantEmbeddings) {
    embeddings = await traceSpan('Create embeddings (Gemini)', () => embedBatch(
      chunks.map((c) => `${entry.title} (${entry.brand || ''} ${c.modelNumber || ''}): ${c.content}`),
      { taskType: 'RETRIEVAL_DOCUMENT' }
    ), { runType: 'embedding', tags: ['gemini'], metadata: { model: getGeminiEmbeddingModel(), dims: EMBEDDING_DIM }, inputs: { passages: chunks.length } });
  }
  const vectors = chunks.map((_, i) => vectorLiteral(embeddings[i]));
  const embeddedCount = vectors.filter(Boolean).length;
  const embeddingFailed = wantEmbeddings ? chunks.length - embeddedCount : 0;
  if (embeddingFailed) {
    warnings.push(`${embeddingFailed} of ${chunks.length} passages have no embedding yet (keyword search only). Run "Backfill embeddings" to retry.`);
    console.warn(`[knowledge] "${entry.title}": ${embeddingFailed}/${chunks.length} passages saved without an embedding`);
  }

  // Document + chunks are written atomically: a failure leaves the previous version untouched.
  const client = typeof pool.connect === 'function' ? await pool.connect() : null;
  const db = client || pool;
  let savedRow;
  try {
    if (client) await db.query('BEGIN');
    if (isUpdate) {
      const { rows } = await db.query(
        `UPDATE fixera_knowledge_entries
            SET title=$1, category=$2, content=$3, tags=$4::jsonb, source=$5,
                status=$6, version=$7, brand=$8, model_pattern=$9, page_count=$10,
                checksum=$11, verified=$12, updated_by_user_id=$13, updated_at=NOW()
          WHERE id=$14
          RETURNING id, title, category, content, tags, source, status, version, brand, model_pattern, page_count, verified, created_at, updated_at`,
        [
          entry.title, entry.category, entry.content.slice(0, 60000), JSON.stringify(entry.tags), entry.source,
          entry.status, entry.version, entry.brand, entry.modelPattern, pageCount, checksum, entry.verified,
          actorUserId, existingId,
        ]
      );
      if (!rows[0]) throw Object.assign(new Error('Knowledge entry not found.'), { code: 'KNOWLEDGE_ENTRY_NOT_FOUND' });
      savedRow = rows[0];
    } else {
      const { rows } = await db.query(
        `INSERT INTO fixera_knowledge_entries
           (title, category, content, tags, source, status, version, brand, model_pattern, page_count, checksum, verified, created_by_user_id, updated_by_user_id)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)
         RETURNING id, title, category, content, tags, source, status, version, brand, model_pattern, page_count, verified, created_at, updated_at`,
        [
          entry.title, entry.category, entry.content.slice(0, 60000), JSON.stringify(entry.tags), entry.source,
          entry.status, entry.version, entry.brand, entry.modelPattern, pageCount, checksum, entry.verified, actorUserId,
        ]
      );
      savedRow = rows[0];
    }

    await db.query(`DELETE FROM fixera_knowledge_chunks WHERE entry_id=$1`, [savedRow.id]);
    const metadata = JSON.stringify({ extractionMethod, title: entry.title });
    await insertChunkRows(db, chunks.map((c, i) => ({
      entry_id: savedRow.id,
      chunk_index: c.chunkIndex,
      page_number: c.pageNumber,
      service_slug: entry.category,
      brand: c.brand,
      model_number: c.modelNumber,
      content: c.content,
      token_estimate: c.tokenEstimate,
      metadata,
      embedding_model: vectors[i] ? embModel : null,
      embedding_dim: vectors[i] ? EMBEDDING_DIM : null,
      embedding: vectors[i],
    })), { vectorEnabled });
    if (client) await db.query('COMMIT');
  } catch (err) {
    if (client) await db.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client?.release();
  }

  return {
    ...savedRow,
    chunkCount: chunks.length,
    embeddedCount,
    embeddingFailed,
    extractionMethod,
    ocrFailedPages,
    warnings,
  };
}

export async function listKnowledgeEntries(pool) {
  const { rows } = await pool.query(
    `SELECT id, title, category, content, tags, source, status, version, brand, model_pattern, page_count, verified, created_at, updated_at
       FROM fixera_knowledge_entries
      ORDER BY updated_at DESC, id DESC
      LIMIT 200`
  ).catch(async () => {
    const r = await pool.query(
      `SELECT id, title, category, content, tags, source, status, created_at, updated_at
         FROM fixera_knowledge_entries
        ORDER BY updated_at DESC, id DESC
        LIMIT 200`
    );
    return r;
  });
  return rows;
}

export async function backfillKnowledgeEmbeddings(pool, { limit = 100 } = {}) {
  const vectorEnabled = await isPgVectorAvailable(pool);
  if (!vectorEnabled || !isGeminiReady()) return { updated: 0, skipped: true };

  const { rows } = await pool.query(
    `SELECT c.id, c.content, c.brand, c.model_number, e.title
       FROM fixera_knowledge_chunks c
       JOIN fixera_knowledge_entries e ON e.id = c.entry_id
      WHERE c.embedding IS NULL
      ORDER BY c.id ASC
      LIMIT $1`,
    [Math.max(1, Math.min(500, Number(limit) || 100))]
  );
  if (!rows.length) return { updated: 0, failed: 0, remaining: 0, skipped: false };

  const embModel = getGeminiEmbeddingModel();
  const embeddings = await embedBatch(
    rows.map((r) => `${r.title} (${r.brand || ''} ${r.model_number || ''}): ${r.content}`),
    { taskType: 'RETRIEVAL_DOCUMENT' }
  );

  let updated = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const vecStr = vectorLiteral(embeddings[i]);
    if (!vecStr) continue;
    await pool.query(
      `UPDATE fixera_knowledge_chunks SET embedding = $1::vector, embedding_model = $2, embedding_dim = $3 WHERE id = $4`,
      [vecStr, embModel, EMBEDDING_DIM, rows[i].id]
    );
    updated += 1;
  }
  const { rows: left } = await pool.query(`SELECT count(*)::int AS n FROM fixera_knowledge_chunks WHERE embedding IS NULL`).catch(() => ({ rows: [{ n: null }] }));
  return { updated, failed: rows.length - updated, remaining: left[0]?.n ?? null, skipped: false };
}
