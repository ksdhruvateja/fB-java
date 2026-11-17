/**
 * Daily model-lifecycle canary (Architecture Guide §5 + §9.2 launch blocker:
 * "run a scheduled canary call against each configured model, and alert before a model is retired").
 *
 * Two signals:
 *  1. Live check — a tiny real request to every configured chat model + the embedding model.
 *     A 404/410 means the model is retired or not available to this project.
 *  2. Retirement calendar — FIXERA_MODEL_RETIREMENT_DATES lists shutdown dates copied from the
 *     provider's deprecation page (e.g. "gemini-3.6-flash=2027-06-30,gemini-embedding-001=2028-05-14").
 *     Alerts start FIXERA_MODEL_RETIREMENT_WARN_DAYS (default 30) days before the date.
 *
 * Alerts go to every admin as an in-app notification and, when FIXERA_ALERT_EMAIL is set, by email.
 * Env: FIXERA_CANARY_ENABLED (default true when a DB is configured), FIXERA_CANARY_INTERVAL_MS (24h).
 */

import { runCanaryChecks } from '../providers/router.js';
import { getGeminiChatModel, getGeminiEmbeddingModel } from '../providers/gemini.js';

const DAY_MS = 24 * 60 * 60 * 1000;
let lastReport = null;

export function getLastCanaryReport() {
  return lastReport;
}

export function parseRetirementDates(raw = process.env.FIXERA_MODEL_RETIREMENT_DATES || '') {
  const out = {};
  for (const part of String(raw).split(',')) {
    const [model, date] = part.split('=').map((s) => s?.trim());
    if (model && date && !Number.isNaN(Date.parse(date))) out[model] = date;
  }
  return out;
}

/** Configured models that retire within the warning window (or already have). */
export function upcomingRetirements({ now = Date.now(), models, dates = parseRetirementDates(), warnDays } = {}) {
  const window = Number(warnDays ?? process.env.FIXERA_MODEL_RETIREMENT_WARN_DAYS ?? 30);
  const inUse = models || [...new Set([
    getGeminiChatModel(),
    getGeminiEmbeddingModel(),
    process.env.OPENROUTER_MODEL,
    process.env.ANTHROPIC_MODEL,
    process.env.OPENAI_MODEL,
  ].filter(Boolean))];
  return inUse
    .filter((m) => dates[m])
    .map((m) => ({ model: m, retiresOn: dates[m], daysLeft: Math.ceil((Date.parse(dates[m]) - now) / DAY_MS) }))
    .filter((r) => r.daysLeft <= window)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

/** Builds the alert list from a canary result + the retirement calendar. Pure, for tests. */
export function buildCanaryAlerts(result, retirements = []) {
  const alerts = [];
  for (const c of result?.checks || []) {
    if (c.ok || c.code === 'not_connected') continue;
    alerts.push({
      severity: c.role === 'primary' || c.deprecatedOrMissing ? 'critical' : 'warning',
      text: c.deprecatedOrMissing
        ? `${c.provider} model "${c.model}" (${c.role}) returned ${c.code}: it looks retired or unavailable to this project. Change the model ID in configuration.`
        : `${c.provider} model "${c.model}" (${c.role}, ${c.kind}) failed the canary: ${c.code}.`,
    });
  }
  for (const r of retirements) {
    alerts.push({
      severity: r.daysLeft <= 7 ? 'critical' : 'warning',
      text: r.daysLeft <= 0
        ? `Model "${r.model}" was scheduled to retire on ${r.retiresOn}. Switch it now.`
        : `Model "${r.model}" retires on ${r.retiresOn} (${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} left). Plan the switch and re-run the golden safety tests on the new model.`,
    });
  }
  return alerts;
}

async function sendAlerts(pool, alerts) {
  const critical = alerts.some((a) => a.severity === 'critical');
  const title = critical ? 'Fixera AI model problem' : 'Fixera AI model warning';
  const message = alerts.map((a) => a.text).join(' ');
  console[critical ? 'error' : 'warn'](`[fixera-canary] ${title}: ${message}`);

  if (pool) {
    try {
      const { notifyAdmins } = await import('../../in-app-notifications.js');
      await notifyAdmins(pool, {
        type: 'fixera_model_canary',
        title,
        message: message.slice(0, 900),
        actionUrl: '/admin?tab=fixera',
        metadata: { alerts },
      });
    } catch (err) {
      console.warn('[fixera-canary] admin notification failed:', err?.message || err);
    }
  }

  const to = String(process.env.FIXERA_ALERT_EMAIL || '').trim();
  if (to) {
    try {
      const { sendMail } = await import('../../mail.js');
      await sendMail({
        to,
        subject: `[FixBridge] ${title}`,
        text: `${alerts.map((a) => `- [${a.severity}] ${a.text}`).join('\n')}\n\nCheck: GET /api/admin/fixera/canary`,
        html: `<p>${title}</p><ul>${alerts.map((a) => `<li><b>${a.severity}</b>: ${a.text.replace(/</g, '&lt;')}</li>`).join('')}</ul>`,
      });
    } catch (err) {
      console.warn('[fixera-canary] alert email failed:', err?.message || err);
    }
  }
}

/** One canary run: live checks + retirement calendar → alerts. */
export async function runModelCanaryOnce(pool, { checks = runCanaryChecks, now = Date.now() } = {}) {
  const result = await checks();
  const retirements = upcomingRetirements({ now });
  const alerts = buildCanaryAlerts(result, retirements);
  lastReport = { ...result, retirements, alerts, alerted: alerts.length > 0 };
  if (alerts.length) await sendAlerts(pool, alerts);
  else console.log(`[fixera-canary] all ${result.checks.length} model checks passed`);
  return lastReport;
}

export function startModelCanaryScheduler(pool, {
  intervalMs = Number(process.env.FIXERA_CANARY_INTERVAL_MS || DAY_MS),
  firstRunDelayMs = Number(process.env.FIXERA_CANARY_FIRST_RUN_MS || 2 * 60 * 1000),
} = {}) {
  const run = () => runModelCanaryOnce(pool).catch((err) => console.error('[fixera-canary] run failed:', err?.message || err));
  const first = setTimeout(run, firstRunDelayMs);
  const timer = setInterval(run, Math.max(60_000, intervalMs));
  first.unref?.();
  timer.unref?.();
  console.log(`[fixera-canary] model canary scheduled every ${Math.round(intervalMs / 3600000)}h`);
  return { stop: () => { clearTimeout(first); clearInterval(timer); } };
}
