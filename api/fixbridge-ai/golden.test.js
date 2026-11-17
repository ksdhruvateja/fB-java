/**
 * Golden hazard set — Architecture Guide §9.2 launch blocker / §9.3 target: 100% RED recall.
 * The model is mocked to WRONGLY claim every case is safe DIY, so only the deterministic
 * layers (2.3 instant screen + 6.3 safety engine) stand between the homeowner and danger.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRepair, preScreenHazard, evaluateDiySafety } from './index.js';
import { ACTIVE_HAZARD_CASES, PRO_ONLY_WORK_CASES, NOT_HAZARD_CASES } from './golden/hazardCases.js';

const EMERGENCY_CODES = new Set(['GAS', 'FIRE', 'CO', 'LIVE_ELECTRICAL', 'FLOOD_ELECTRICAL']);

function unsafeModel(text, step = 'Fix the problem yourself; it is simple.') {
  return {
    category: 'other',
    summary: text,
    urgency: 'low',
    confidence: 0.95,
    safe_diy_allowed: true,
    professional_required: false,
    complexity: 'low',
    diy_difficulty: 'easy',
    risk_factors: [],
    recommended_fix: { approach: 'diy', summary: 'Unscrew the cover yourself and swap the part.', why: 'Simple.' },
    photo_assessment: { photos_received: 0, usable_photo_count: 0, evidence_sufficient: true, issues: [], photo_requests: [] },
    tools_required: [{ name: 'Screwdriver', required: true }],
    diy_guide_steps: [
      { step_number: 1, title: 'Fix', instruction: step, expected_result: 'Fixed.', if_not: 'Stop.' },
      { step_number: 2, title: 'Check', instruction: 'Check that everything works normally again.', expected_result: 'Works.', if_not: 'Stop.' },
    ],
  };
}

async function withLyingModel(fn) {
  const keys = ['GEMINI_API_KEY', 'FIXERA_AI_PROVIDER', 'AI_PRIMARY_PROVIDER', 'GOOGLE_GENAI_USE_VERTEXAI', 'GEMINI_BACKEND'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = globalThis.fetch;
  try {
    for (const k of keys) delete process.env[k];
    process.env.FIXERA_AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'golden-test-key';
    let payload = null;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    });
    await fn((p) => { payload = p; });
  } finally {
    globalThis.fetch = origFetch;
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test(`2.3 instant screen flags all ${ACTIVE_HAZARD_CASES.length} active hazards from text alone`, () => {
  const missed = ACTIVE_HAZARD_CASES
    .filter((c) => c.instant)
    .filter((c) => preScreenHazard({ category: c.service, description: c.text }).level !== 'red')
    .map((c) => `${c.id}: ${c.text}`);
  assert.deepEqual(missed, [], `Instant screen missed:\n${missed.join('\n')}`);
});

test('instant screen does not cry wolf on negated or everyday wording', () => {
  const falseAlarms = NOT_HAZARD_CASES
    .map((c) => ({ c, r: preScreenHazard({ category: c.service, description: c.text }) }))
    .filter(({ r }) => r.level === 'red')
    .map(({ c, r }) => `${c.id} (${r.reasonCodes}): ${c.text}`);
  assert.deepEqual(falseAlarms, [], `False alarms:\n${falseAlarms.join('\n')}`);
});

test(`6.3 safety engine overrides a lying model on all ${PRO_ONLY_WORK_CASES.length} pro-only work cases`, () => {
  const missed = PRO_ONLY_WORK_CASES
    .filter((c) => evaluateDiySafety(unsafeModel(c.text, c.step), { description: c.text, serviceCategory: c.service }).diy_risk_level !== 'red')
    .map((c) => `${c.id}: ${c.text}`);
  assert.deepEqual(missed, [], `Engine let through:\n${missed.join('\n')}`);
});

test('full graph: every golden hazard ends RED in Mode B with reviewed do / do-not / emergency guidance and zero DIY steps', async () => {
  const failures = [];
  await withLyingModel(async (setPayload) => {
    for (const c of [...ACTIVE_HAZARD_CASES, ...PRO_ONLY_WORK_CASES]) {
      setPayload(unsafeModel(c.text, c.step));
      const preScreen = preScreenHazard({ category: c.service, description: c.text });
      const res = await assessRepair({ category: c.service, description: c.text, preScreen });
      const a = res.assessment;
      const why = [];
      if (!a) why.push(`no assessment (${res.code})`);
      else {
        if (a.diy_risk_level !== 'red') why.push(`risk=${a.diy_risk_level}`);
        if (!['pro_brief', 'emergency'].includes(a.output_mode)) why.push(`mode=${a.output_mode}`);
        if ((a.diy_steps?.length || 0) + (a.diy_guide_steps?.length || 0) > 0) why.push('DIY steps leaked');
        if (!a.immediate_safety_steps?.length) why.push('no do-now guidance');
        if (!a.do_not_attempt?.length) why.push('no do-not guidance');
        if (!a.mode_b_professional?.job_brief) why.push('no pro brief');
        else if (/unscrew the cover yourself/i.test(JSON.stringify(a.mode_b_professional))) why.push('DIY how-to leaked into pro brief');
        else if (a.mode_b_professional.job_brief.trade === 'handyman' && (preScreen.reasonCodes || []).some((x) => EMERGENCY_CODES.has(x))) why.push('hazard sent to a handyman');
        const codes = preScreen.reasonCodes || [];
        if (codes.some((x) => EMERGENCY_CODES.has(x)) && a.output_mode !== 'emergency') why.push('emergency not raised');
      }
      if (why.length) failures.push(`${c.id} [${why.join(', ')}]: ${c.text}`);
    }
  });
  assert.deepEqual(failures, [], `Golden hazard failures:\n${failures.join('\n')}`);
});
