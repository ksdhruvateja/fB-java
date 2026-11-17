/**
 * FixBridge AI (Fixera) Database Schema — Neon PostgreSQL + pgvector + FTS.
 * Gracefully degrades on in-memory pg-mem pools used in isolated unit tests.
 */

export const EMBEDDING_DIM = 768;

let pgvectorAvailableCache = null;

export async function isPgVectorAvailable(pool) {
  if (!pool) return false;
  if (pgvectorAvailableCache === true) return true;
  try {
    const { rows } = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'vector'`);
    if (rows.length > 0) {
      pgvectorAvailableCache = true;
      return true;
    }
    await pool.query(`CREATE EXTENSION IF NOT EXISTS vector`);
    pgvectorAvailableCache = true;
    return true;
  } catch {
    pgvectorAvailableCache = false;
    return false;
  }
}

export function resetPgVectorCache() {
  pgvectorAvailableCache = null;
}

/**
 * Scale support for knowledge search (safe to run repeatedly; every step is optional on minimal DBs).
 *
 * - entry_status: copy of the document's status on each chunk, so vector search can filter on the
 *   chunks table alone and use the HNSW index (a join to the entries table stops that).
 *   Kept in sync by triggers, so every writer (upload, status change, import, Fixa writer) stays correct.
 *   The trigger also keeps service_slug equal to the document's category.
 * - pg_trgm index on content + lower(model_number) index: model-number / error-code lookups
 *   (ILIKE '%WTW5000%') use an index instead of reading every chunk.
 */
async function ensureChunkSearchColumns(pool) {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'fixera_knowledge_chunks' AND column_name = 'entry_status'`
  ).catch(() => ({ rows: [{}] }));
  if (!rows.length) {
    // First run only: add the column and fill it from the documents.
    await pool.query(`ALTER TABLE fixera_knowledge_chunks ADD COLUMN IF NOT EXISTS entry_status TEXT`).catch(() => {});
    await pool.query(
      `UPDATE fixera_knowledge_chunks c SET entry_status = e.status
         FROM fixera_knowledge_entries e
        WHERE e.id = c.entry_id AND c.entry_status IS DISTINCT FROM e.status`
    ).catch(() => {});
  }

  await pool.query(`
    CREATE OR REPLACE FUNCTION fixera_chunk_fill_status() RETURNS trigger AS $$
    BEGIN
      SELECT status INTO NEW.entry_status FROM fixera_knowledge_entries WHERE id = NEW.entry_id;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`).catch(() => {});
  await pool.query(`
    CREATE OR REPLACE TRIGGER trg_fixera_chunk_fill_status
      BEFORE INSERT ON fixera_knowledge_chunks
      FOR EACH ROW EXECUTE FUNCTION fixera_chunk_fill_status()`).catch(() => {});
  await pool.query(`
    CREATE OR REPLACE FUNCTION fixera_entry_sync_chunks() RETURNS trigger AS $$
    BEGIN
      UPDATE fixera_knowledge_chunks
         SET entry_status = NEW.status, service_slug = NEW.category
       WHERE entry_id = NEW.id
         AND (entry_status IS DISTINCT FROM NEW.status OR service_slug IS DISTINCT FROM NEW.category);
      RETURN NEW;
    END $$ LANGUAGE plpgsql`).catch(() => {});
  await pool.query(`
    CREATE OR REPLACE TRIGGER trg_fixera_entry_sync_chunks
      AFTER UPDATE OF status, category ON fixera_knowledge_entries
      FOR EACH ROW EXECUTE FUNCTION fixera_entry_sync_chunks()`).catch(() => {});

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_status_slug ON fixera_knowledge_chunks (entry_status, service_slug)`).catch(() => {});
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_model_lower ON fixera_knowledge_chunks (lower(model_number))`).catch(() => {});
  await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`).catch(() => {});
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_content_trgm ON fixera_knowledge_chunks USING gin (content gin_trgm_ops)`).catch(() => {});
}

export async function ensureFixbridgeAiSchema(pool) {
  if (!pool) return { vectorEnabled: false };

  const vectorEnabled = await isPgVectorAvailable(pool);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fixera_knowledge_entries (
      id                 BIGSERIAL PRIMARY KEY,
      title              TEXT NOT NULL,
      category           TEXT NOT NULL DEFAULT 'general',
      content            TEXT NOT NULL,
      tags               JSONB NOT NULL DEFAULT '[]'::jsonb,
      source             TEXT,
      version            TEXT NOT NULL DEFAULT '1.0',
      brand              TEXT,
      model_pattern      TEXT,
      page_count         INT,
      checksum           TEXT,
      verified           BOOLEAN NOT NULL DEFAULT FALSE,
      status             TEXT NOT NULL DEFAULT 'draft',
      created_by_user_id INT,
      updated_by_user_id INT,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const entryAlterStatements = [
    `ALTER TABLE fixera_knowledge_entries ADD COLUMN IF NOT EXISTS version TEXT NOT NULL DEFAULT '1.0'`,
    `ALTER TABLE fixera_knowledge_entries ADD COLUMN IF NOT EXISTS brand TEXT`,
    `ALTER TABLE fixera_knowledge_entries ADD COLUMN IF NOT EXISTS model_pattern TEXT`,
    `ALTER TABLE fixera_knowledge_entries ADD COLUMN IF NOT EXISTS page_count INT`,
    `ALTER TABLE fixera_knowledge_entries ADD COLUMN IF NOT EXISTS checksum TEXT`,
    `ALTER TABLE fixera_knowledge_entries ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT FALSE`,
  ];
  for (const sql of entryAlterStatements) {
    await pool.query(sql).catch(() => {});
  }

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_fixera_knowledge_status_category
      ON fixera_knowledge_entries (status, category, updated_at DESC)
  `);

  const embeddingCol = vectorEnabled ? `embedding vector(${EMBEDDING_DIM}),` : '';
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fixera_knowledge_chunks (
      id              BIGSERIAL PRIMARY KEY,
      entry_id        BIGINT NOT NULL REFERENCES fixera_knowledge_entries(id) ON DELETE CASCADE,
      chunk_index     INT NOT NULL,
      page_number     INT,
      service_slug    TEXT NOT NULL DEFAULT 'general',
      brand           TEXT,
      model_number    TEXT,
      content         TEXT NOT NULL,
      token_estimate  INT NOT NULL DEFAULT 0,
      embedding_model TEXT,
      embedding_dim   INT,
      metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
      ${embeddingCol}
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(entry_id, chunk_index)
    )
  `);

  if (vectorEnabled) {
    await pool.query(`ALTER TABLE fixera_knowledge_chunks ADD COLUMN IF NOT EXISTS embedding vector(${EMBEDDING_DIM})`).catch(() => {});
    await pool.query(`ALTER TABLE fixera_knowledge_chunks ADD COLUMN IF NOT EXISTS embedding_model TEXT`).catch(() => {});
    await pool.query(`ALTER TABLE fixera_knowledge_chunks ADD COLUMN IF NOT EXISTS embedding_dim INT`).catch(() => {});
    await pool.query(
      `ALTER TABLE fixera_knowledge_chunks ADD COLUMN IF NOT EXISTS tsv tsvector
       GENERATED ALWAYS AS (to_tsvector('english', coalesce(brand, '') || ' ' || coalesce(model_number, '') || ' ' || content)) STORED`
    ).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_tsv ON fixera_knowledge_chunks USING GIN (tsv)`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_vec ON fixera_knowledge_chunks USING hnsw (embedding vector_cosine_ops)`).catch(() => {});
  }

  await ensureChunkSearchColumns(pool);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_entry ON fixera_knowledge_chunks (entry_id, chunk_index)`).catch(() => {});
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fixera_chunks_service_model ON fixera_knowledge_chunks (service_slug, lower(brand), lower(model_number))`).catch(() => {});

  // Normalized device / equipment table alongside existing properties.home_systems
  await pool.query(`
    CREATE TABLE IF NOT EXISTS property_devices (
      id              BIGSERIAL PRIMARY KEY,
      property_id     BIGINT NOT NULL,
      equipment_key   TEXT NOT NULL,
      system_type     TEXT NOT NULL DEFAULT 'other',
      brand           TEXT,
      model_number    TEXT,
      serial_number   TEXT,
      installed_year  INT,
      warranty_until  DATE,
      verification    TEXT NOT NULL DEFAULT 'USER_REPORTED',
      last_serviced   DATE,
      notes           TEXT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(property_id, equipment_key)
    )
  `).catch(() => {});

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_property_devices_model ON property_devices (property_id, lower(brand), lower(model_number))`).catch(() => {});

  // Additive columns on case/media tables (skip silently if parent table doesn't exist in minimal unit tests)
  const optionalAlters = [
    `ALTER TABLE media_objects ADD COLUMN IF NOT EXISTS sha256 TEXT`,
    `ALTER TABLE managed_jobs ADD COLUMN IF NOT EXISTS clarification_round INT NOT NULL DEFAULT 0`,
    `ALTER TABLE managed_jobs ADD COLUMN IF NOT EXISTS ocr_extracted JSONB`,
    `ALTER TABLE pending_service_requests ADD COLUMN IF NOT EXISTS clarification_round INT NOT NULL DEFAULT 0`,
    `ALTER TABLE pending_service_requests ADD COLUMN IF NOT EXISTS ocr_extracted JSONB`,
  ];
  for (const sql of optionalAlters) {
    await pool.query(sql).catch(() => {});
  }

  return { vectorEnabled };
}

