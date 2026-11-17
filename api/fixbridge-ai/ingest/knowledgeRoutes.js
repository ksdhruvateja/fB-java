/**
 * Admin routes for the Fixera Knowledge Base (/api/admin/fixera/knowledge*).
 * Registered by api/app.js; kept in one module so they can be exercised in isolation.
 */
import { listKnowledgeEntries, writeKnowledgeEntry } from '../../fixa/knowledge/knowledgeWriter.js';
import { ingestKnowledgeDocument, backfillKnowledgeEmbeddings } from './manualIngestor.js';
import { hybridSearchKnowledge } from '../rag/hybridSearch.js';

export function registerKnowledgeAdminRoutes(app, { pool, requireAuth, requireAdmin, requireAdminWrite, requirePermission }) {
  app.get('/api/admin/fixera/knowledge', requireAuth, requireAdmin, requirePermission('settings.view'), async (_req, res) => {
    try {
      return res.json({ entries: await listKnowledgeEntries(pool) });
    } catch (error) {
      console.error('fixera knowledge list:', error?.message || error);
      return res.status(500).json({ ok: false, message: 'Fixera knowledge is unavailable.' });
    }
  });

  app.post('/api/admin/fixera/knowledge', requireAuth, requireAdmin, requireAdminWrite, async (req, res) => {
    try {
      const entry = await writeKnowledgeEntry(pool, req.body || {}, req.authUser.id);
      return res.json({ ok: true, entry });
    } catch (error) {
      const status = error?.code === 'KNOWLEDGE_CONTENT_REQUIRED' ? 400 : error?.code === 'KNOWLEDGE_ENTRY_NOT_FOUND' ? 404 : 500;
      if (status === 500) console.error('fixera knowledge save:', error?.message || error);
      return res.status(status).json({ ok: false, code: error?.code || 'KNOWLEDGE_SAVE_FAILED', message: error?.message || 'Fixera knowledge could not be saved.' });
    }
  });

  app.post('/api/admin/fixera/knowledge/ingest', requireAuth, requireAdmin, requireAdminWrite, async (req, res) => {
    try {
      const entry = await ingestKnowledgeDocument(pool, req.body || {}, req.authUser.id);
      return res.json({ ok: true, entry });
    } catch (error) {
      const status = error?.code === 'KNOWLEDGE_CONTENT_REQUIRED' || error?.code === 'EMPTY_PDF' ? 400 : 500;
      if (status === 500) console.error('fixera knowledge ingest:', error?.message || error);
      return res.status(status).json({ ok: false, code: error?.code || 'KNOWLEDGE_INGEST_FAILED', message: error?.message || 'Manual ingestion failed.' });
    }
  });

  app.post('/api/admin/fixera/knowledge/search', requireAuth, requireAdmin, requirePermission('settings.view'), async (req, res) => {
    try {
      const result = await hybridSearchKnowledge(pool, req.body || {});
      return res.json({ ok: true, ...result });
    } catch (error) {
      console.error('fixera knowledge search:', error?.message || error);
      return res.status(500).json({ ok: false, message: 'Hybrid RAG search failed.' });
    }
  });

  // Search health since this server started: how often vector / keyword / model search worked,
  // fell back or failed, plus the last errors. `healthy: false` means admins have been alerted.
  app.get('/api/admin/fixera/knowledge/health', requireAuth, requireAdmin, requirePermission('settings.view'), async (_req, res) => {
    const { getRagHealthStats } = await import('../observability/ragHealth.js');
    return res.json({ ok: true, ...getRagHealthStats() });
  });

  // ── Knowledge Base admin: stats, status, delete, portable export / import ─────────────────
  const knowledgeAdmin = () => import('./knowledgeAdmin.js');
  const knowledgeErrorStatus = (code) => ({
    KNOWLEDGE_ENTRY_NOT_FOUND: 404,
    KNOWLEDGE_STATUS_INVALID: 400,
    KNOWLEDGE_BUNDLE_INVALID: 400,
    KNOWLEDGE_BUNDLE_VERSION: 400,
    KNOWLEDGE_QUESTION_REQUIRED: 400,
  }[code] || 500);

  // Admin RAG preview: retrieve + answer only from the knowledge base, with citations.
  app.post('/api/admin/fixera/knowledge/ask', requireAuth, requireAdmin, requirePermission('settings.view'), async (req, res) => {
    try {
      const { askKnowledge } = await knowledgeAdmin();
      return res.json({ ok: true, ...(await askKnowledge(pool, req.body || {})) });
    } catch (error) {
      const status = knowledgeErrorStatus(error?.code);
      if (status === 500) console.error('fixera knowledge ask:', error?.message || error);
      return res.status(status).json({ ok: false, code: error?.code, message: error?.message || 'Could not answer.' });
    }
  });

  app.get('/api/admin/fixera/knowledge/library', requireAuth, requireAdmin, requirePermission('settings.view'), async (_req, res) => {
    try {
      const { listKnowledgeWithStats } = await knowledgeAdmin();
      return res.json({ ok: true, ...(await listKnowledgeWithStats(pool)) });
    } catch (error) {
      console.error('fixera knowledge library:', error?.message || error);
      return res.status(500).json({ ok: false, message: 'Knowledge library is unavailable.' });
    }
  });

  app.patch('/api/admin/fixera/knowledge/:id/status', requireAuth, requireAdmin, requireAdminWrite, async (req, res) => {
    try {
      const { setKnowledgeStatus } = await knowledgeAdmin();
      return res.json({ ok: true, entry: await setKnowledgeStatus(pool, req.params.id, String(req.body?.status || ''), req.authUser.id) });
    } catch (error) {
      const status = knowledgeErrorStatus(error?.code);
      if (status === 500) console.error('fixera knowledge status:', error?.message || error);
      return res.status(status).json({ ok: false, code: error?.code, message: error?.message || 'Status could not be changed.' });
    }
  });

  app.delete('/api/admin/fixera/knowledge/:id', requireAuth, requireAdmin, requireAdminWrite, async (req, res) => {
    try {
      const { deleteKnowledgeEntry } = await knowledgeAdmin();
      return res.json({ ok: true, ...(await deleteKnowledgeEntry(pool, req.params.id)) });
    } catch (error) {
      const status = knowledgeErrorStatus(error?.code);
      if (status === 500) console.error('fixera knowledge delete:', error?.message || error);
      return res.status(status).json({ ok: false, code: error?.code, message: error?.message || 'Entry could not be deleted.' });
    }
  });

  app.post('/api/admin/fixera/knowledge/export', requireAuth, requireAdmin, requirePermission('settings.view'), async (req, res) => {
    try {
      const { exportKnowledgeBundle } = await knowledgeAdmin();
      const bundle = await exportKnowledgeBundle(pool, {
        statuses: req.body?.statuses || ['active'],
        ids: req.body?.ids || null,
        includeEmbeddings: req.body?.includeEmbeddings !== false,
      });
      return res.json({ ok: true, bundle });
    } catch (error) {
      console.error('fixera knowledge export:', error?.message || error);
      return res.status(500).json({ ok: false, message: 'Knowledge export failed.' });
    }
  });

  app.post('/api/admin/fixera/knowledge/import', requireAuth, requireAdmin, requireAdminWrite, async (req, res) => {
    try {
      const { importKnowledgeBundle } = await knowledgeAdmin();
      const summary = await importKnowledgeBundle(pool, req.body?.bundle, {
        actorUserId: req.authUser.id,
        statusOverride: req.body?.statusOverride || null,
        dryRun: req.body?.dryRun === true,
      });
      return res.json({ ok: true, summary });
    } catch (error) {
      const status = knowledgeErrorStatus(error?.code);
      if (status === 500) console.error('fixera knowledge import:', error?.message || error);
      return res.status(status).json({ ok: false, code: error?.code, message: error?.message || 'Knowledge import failed.' });
    }
  });

  app.post('/api/admin/fixera/knowledge/backfill', requireAuth, requireAdmin, requireAdminWrite, async (req, res) => {
    try {
      const result = await backfillKnowledgeEmbeddings(pool, { limit: req.body?.limit });
      return res.json({ ok: true, ...result });
    } catch (error) {
      console.error('fixera knowledge backfill:', error?.message || error);
      return res.status(500).json({ ok: false, message: 'Embedding backfill failed.' });
    }
  });
}
