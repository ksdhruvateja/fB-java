/**
 * Shared entry for live evals: the SAME path the app uses — instant pre-screen, then the full
 * 9-phase graph (assessRepair: OCR, knowledge search when DATABASE_URL works, diagnosis, safety,
 * evidence gate, plan/brief). Set EVAL_NO_DB=1 to skip the knowledge search.
 */
import pg from 'pg';
import { assessRepair, preScreenHazard } from '../api/fixbridge-ai/index.js';

let pool = null;
if (!process.env.EVAL_NO_DB && (process.env.DATABASE_URL || process.env.NEON_DATABASE_URL)) {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || process.env.NEON_DATABASE_URL, max: 4 });
  try { await pool.query('SELECT 1'); } catch (e) { console.warn(`[eval] database unreachable (${e.code || e.message}); running without knowledge search`); await pool.end().catch(() => {}); pool = null; }
}
export const evalHasKnowledgeSearch = Boolean(pool);

export async function runAppAssessment({ category, description, imageDataUrls = [] }) {
  const preScreen = preScreenHazard({ category, description });
  return assessRepair({ pool, category, description, imageDataUrls, preScreen });
}

export async function closeEval() { if (pool) await pool.end().catch(() => {}); }
