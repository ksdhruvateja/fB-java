/**
 * Knowledge Writer & Hybrid RAG Retrieval Adapter — backed by Neon pgvector + FTS in api/fixbridge-ai/.
 */
import {
  ingestKnowledgeDocument,
  listKnowledgeEntries,
  normalizeManualInput,
} from '../../fixbridge-ai/ingest/manualIngestor.js';
import { hybridSearchKnowledge } from '../../fixbridge-ai/rag/hybridSearch.js';

export function normalizeKnowledgeEntry(input = {}) {
  const norm = normalizeManualInput(input);
  return {
    title: norm.title,
    category: norm.rawCategory || norm.category,
    content: norm.content,
    tags: norm.tags,
    source: norm.source,
    status: norm.status,
  };
}

export async function writeKnowledgeEntry(pool, input, actorUserId) {
  // Minimal unit-test query stubs lack `.connect`; write directly to fixera_knowledge_entries
  if (typeof pool?.connect !== 'function') {
    const entry = normalizeKnowledgeEntry(input);
    const id = Number(input?.id);
    if (Number.isInteger(id) && id > 0) {
      const { rows } = await pool.query(
        `UPDATE fixera_knowledge_entries
            SET title=$1, category=$2, content=$3, tags=$4::jsonb, source=$5,
                status=$6, updated_by_user_id=$7, updated_at=NOW()
          WHERE id=$8
          RETURNING id, title, category, content, tags, source, status, created_at, updated_at`,
        [entry.title, entry.category, entry.content, JSON.stringify(entry.tags), entry.source, entry.status, actorUserId, id]
      );
      if (!rows[0]) throw Object.assign(new Error('Knowledge entry not found.'), { code: 'KNOWLEDGE_ENTRY_NOT_FOUND' });
      return rows[0];
    }
    const { rows } = await pool.query(
      `INSERT INTO fixera_knowledge_entries
         (title, category, content, tags, source, status, created_by_user_id, updated_by_user_id)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$7)
       RETURNING id, title, category, content, tags, source, status, created_at, updated_at`,
      [entry.title, entry.category, entry.content, JSON.stringify(entry.tags), entry.source, entry.status, actorUserId]
    );
    return rows[0];
  }
  return ingestKnowledgeDocument(pool, input, actorUserId);
}

export async function retrieveGlobalKnowledge(pool, { category = '', query = '', brand = '', modelNumbers = [], limit = 5 } = {}) {
  if (!pool) return { items: [], references: [] };
  if (typeof pool.connect !== 'function') {
    const normalizedCategory = String(category || '').trim().slice(0, 80).toLowerCase();
    const normalizedQuery = String(query || '').trim().slice(0, 500);
    const safeLimit = Math.min(8, Math.max(1, Number(limit) || 5));
    const { rows } = await pool.query(
      `SELECT id, title, category, content, tags, source
         FROM fixera_knowledge_entries
        WHERE status='active'
          AND ($1='' OR category='general' OR lower(category)=lower($1))
          AND ($2='' OR to_tsvector('english', concat_ws(' ', title, content, tags::text)) @@ plainto_tsquery('english', $2))
        ORDER BY CASE WHEN lower(category)=lower($1) THEN 0 ELSE 1 END, updated_at DESC
        LIMIT $3`,
      [normalizedCategory, normalizedQuery, safeLimit]
    );
    return {
      items: rows.map((row) => `${row.title}: ${row.content}`),
      references: rows.map((row) => ({ id: Number(row.id), title: row.title, category: row.category })),
    };
  }
  return hybridSearchKnowledge(pool, { category, query, brand, modelNumbers, limit });
}

export { listKnowledgeEntries };
