/**
 * Knowledge-search health. Every search step that fails or falls back is counted and logged, and
 * admins are alerted when vector search keeps failing. Before this, each step caught its own
 * error and moved on, so a broken embedding key or a vector-size mismatch quietly turned the RAG
 * into keyword-only search with no signal anywhere.
 *
 * Counters are per server instance and reset on restart; GET /api/admin/fixera/knowledge/health
 * shows them. Alerts go to admins in-app and, when FIXERA_ALERT_EMAIL is set, by email
 * (at most once per FIXERA_RAG_ALERT_COOLDOWN_MS, default 1 hour).
 */

const WINDOW = 50;            // recent searches considered for the alert
const MIN_SAMPLES = 10;       // do not alert on the first few searches after a restart
const BAD_SHARE = 0.5;        // alert when ≥ 50% of recent searches had no working vector search
const WARN_EVERY_MS = 60_000; // log each kind of failure at most once a minute

const stats = {
  since: new Date().toISOString(),
  searches: 0,
  vector: { used: 0, noMatch: 0, noEmbedding: 0, unavailable: 0, error: 0 },
  keyword: { used: 0, noMatch: 0, error: 0 },
  model: { used: 0, error: 0 },
  entryFallback: 0,
  relevanceCheckFallback: 0,
  lastErrors: [],
  lastAlertAt: null,
};
const recent = [];
const lastWarned = new Map();
let alertInFlight = false;

function warnThrottled(kind, message) {
  const now = Date.now();
  if (now - (lastWarned.get(kind) || 0) < WARN_EVERY_MS) return;
  lastWarned.set(kind, now);
  console.warn(`[rag] ${kind}: ${message}`);
}

export function recordRagError(kind, err) {
  const message = String(err?.message || err || 'unknown error').slice(0, 300);
  stats.lastErrors.unshift({ kind, message, at: new Date().toISOString() });
  stats.lastErrors.length = Math.min(stats.lastErrors.length, 10);
  warnThrottled(kind, message);
}

export function recordRelevanceFallback(reason) {
  stats.relevanceCheckFallback += 1;
  warnThrottled('relevance-check', `grader unavailable (${reason}); kept only very close matches`);
}

/**
 * Called once per search with what each step did.
 * diagnostics.vector: used | no_match | no_embedding | unavailable | error | skipped
 */
export function recordSearch(diagnostics, { pool } = {}) {
  stats.searches += 1;
  const v = diagnostics.vector;
  if (v === 'used') stats.vector.used += 1;
  else if (v === 'no_match') stats.vector.noMatch += 1;
  else if (v === 'no_embedding') stats.vector.noEmbedding += 1;
  else if (v === 'unavailable') stats.vector.unavailable += 1;
  else if (v === 'error') stats.vector.error += 1;
  const k = diagnostics.keyword;
  if (k === 'used') stats.keyword.used += 1;
  else if (k === 'no_match') stats.keyword.noMatch += 1;
  else if (k === 'error') stats.keyword.error += 1;
  if (diagnostics.model === 'used') stats.model.used += 1;
  else if (diagnostics.model === 'error') stats.model.error += 1;
  if (diagnostics.fallback) stats.entryFallback += 1;

  if (v === 'no_embedding') warnThrottled('vector', 'query embedding failed; this search used keyword matching only');
  if (v === 'unavailable') warnThrottled('vector', 'pgvector is not available; keyword matching only');

  if (v === 'skipped') return;
  recent.push(['no_embedding', 'unavailable', 'error'].includes(v));
  if (recent.length > WINDOW) recent.shift();
  maybeAlert(pool);
}

function badShare() {
  return recent.length ? recent.filter(Boolean).length / recent.length : 0;
}

export function getRagHealthStats() {
  const share = badShare();
  return {
    ...stats,
    recentSearches: recent.length,
    recentVectorFailureShare: Number(share.toFixed(2)),
    healthy: recent.length < MIN_SAMPLES || share < BAD_SHARE,
  };
}

export function resetRagHealthStats() {
  Object.assign(stats, {
    since: new Date().toISOString(), searches: 0,
    vector: { used: 0, noMatch: 0, noEmbedding: 0, unavailable: 0, error: 0 },
    keyword: { used: 0, noMatch: 0, error: 0 }, model: { used: 0, error: 0 },
    entryFallback: 0, relevanceCheckFallback: 0, lastErrors: [], lastAlertAt: null,
  });
  recent.length = 0;
  lastWarned.clear();
}

function maybeAlert(pool) {
  if (recent.length < MIN_SAMPLES || badShare() < BAD_SHARE || alertInFlight) return;
  const cooldown = Number(process.env.FIXERA_RAG_ALERT_COOLDOWN_MS || 60 * 60 * 1000);
  if (stats.lastAlertAt && Date.now() - Date.parse(stats.lastAlertAt) < cooldown) return;
  stats.lastAlertAt = new Date().toISOString();
  alertInFlight = true;
  sendRagAlert(pool).finally(() => { alertInFlight = false; });
}

async function sendRagAlert(pool) {
  const pct = Math.round(badShare() * 100);
  const last = stats.lastErrors[0];
  const title = 'Fixera knowledge search degraded';
  const message = `${pct}% of the last ${recent.length} knowledge searches ran without vector search `
    + `(embedding failures: ${stats.vector.noEmbedding}, vector query errors: ${stats.vector.error}, pgvector unavailable: ${stats.vector.unavailable}). `
    + `Assessments still get keyword matches, but with weaker results. Check the Gemini/Vertex embedding credentials and run "npm run rag:check".`
    + (last ? ` Last error (${last.kind}): ${last.message}` : '');
  console.error(`[rag] ALERT ${title}: ${message}`);
  if (pool) {
    try {
      const { notifyAdmins } = await import('../../in-app-notifications.js');
      await notifyAdmins(pool, { type: 'fixera_rag_health', title, message: message.slice(0, 900), actionUrl: '/admin?tab=fixera', metadata: getRagHealthStats() });
    } catch (err) {
      console.warn('[rag] admin notification failed:', err?.message || err);
    }
  }
  const to = String(process.env.FIXERA_ALERT_EMAIL || '').trim();
  if (to) {
    try {
      const { sendMail } = await import('../../mail.js');
      await sendMail({ to, subject: `[FixBridge] ${title}`, text: `${message}\n\nCheck: GET /api/admin/fixera/knowledge/health`, html: `<p><b>${title}</b></p><p>${message.replace(/</g, '&lt;')}</p>` });
    } catch (err) {
      console.warn('[rag] alert email failed:', err?.message || err);
    }
  }
}
