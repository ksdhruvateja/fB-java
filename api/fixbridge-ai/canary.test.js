import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRetirementDates,
  upcomingRetirements,
  buildCanaryAlerts,
  runModelCanaryOnce,
  getLastCanaryReport,
} from './observability/modelCanary.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-11T00:00:00Z');

test('retirement calendar warns inside the window and ignores models not in use', () => {
  const dates = parseRetirementDates('gemini-3.6-flash=2026-11-25, gemini-embedding-001=2028-05-14, old-model=2026-11-12, bad=notadate');
  assert.deepEqual(Object.keys(dates).sort(), ['gemini-3.6-flash', 'gemini-embedding-001', 'old-model']);
  const soon = upcomingRetirements({ now: NOW, models: ['gemini-3.6-flash', 'gemini-embedding-001'], dates, warnDays: 30 });
  assert.equal(soon.length, 1);
  assert.equal(soon[0].model, 'gemini-3.6-flash');
  assert.equal(soon[0].daysLeft, 14);
});

test('alerts: retired primary is critical, a healthy run has no alerts, unconfigured providers are ignored', () => {
  const healthy = { checks: [{ ok: true, provider: 'gemini', model: 'm', role: 'primary', kind: 'chat' }, { ok: false, code: 'not_connected', provider: 'openai', role: 'fallback' }] };
  assert.deepEqual(buildCanaryAlerts(healthy, []), []);

  const retired = { checks: [{ ok: false, code: 'provider_http_404', deprecatedOrMissing: true, provider: 'gemini', model: 'gemini-old', role: 'primary', kind: 'chat' }] };
  const [a] = buildCanaryAlerts(retired, []);
  assert.equal(a.severity, 'critical');
  assert.match(a.text, /retired or unavailable/);

  const fallbackDown = { checks: [{ ok: false, code: 'provider_timeout', provider: 'openrouter', model: 'x', role: 'fallback', kind: 'chat' }] };
  assert.equal(buildCanaryAlerts(fallbackDown, [])[0].severity, 'warning');

  const week = buildCanaryAlerts(healthy, [{ model: 'gemini-3.6-flash', retiresOn: '2026-11-15', daysLeft: 4 }]);
  assert.equal(week[0].severity, 'critical');
});

test('a failing run notifies every admin in-app', async () => {
  const inserted = [];
  const pool = {
    async query(sql, params) {
      if (/FROM users WHERE role='admin'/.test(sql)) return { rows: [{ id: 1, role: 'admin' }, { id: 2, role: 'admin' }] };
      if (/INSERT INTO notifications/i.test(sql)) {
        inserted.push(params);
        return { rows: [{ id: inserted.length }] };
      }
      return { rows: [] };
    },
  };
  const report = await runModelCanaryOnce(pool, {
    now: NOW,
    checks: async () => ({ ok: false, checks: [{ ok: false, code: 'provider_http_404', deprecatedOrMissing: true, provider: 'gemini', model: 'gemini-old', role: 'primary', kind: 'chat' }] }),
  });
  assert.equal(report.alerted, true);
  assert.equal(getLastCanaryReport(), report);
  assert.equal(inserted.length, 2, 'both admins notified');
});
