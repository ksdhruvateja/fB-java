/**
 * Architecture Guide conformance: the graph must follow the 9-phase flow, node map (§8.2) and
 * the Phase 6 safety-first rules. Each test names the guide step it checks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRepair, evaluateDiySafety, GRAPH_NODES, getAssessmentGraphDescriptor } from './index.js';
import { withholdUnconfirmedGuidance } from '../fixera/safety-confirmation.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p4sAAAAASUVORK5CYII=';
const HEAD = ['load_context', 'label_ocr', 'hybrid_retrieve', 'diagnose', 'validate_schema', 'safety_engine'];

function step(n, overrides = {}) {
  return {
    step_number: n,
    title: `Step ${n}`,
    instruction: 'Close the under-sink valves and unscrew the faucet aerator by hand.',
    expected_result: 'The aerator comes off cleanly.',
    if_not: 'Stop and choose Hire a Professional.',
    ...overrides,
  };
}

function plan(overrides = {}) {
  return {
    category: 'plumbing',
    summary: 'Worn faucet aerator washer causing a drip at the spout.',
    urgency: 'low',
    confidence: 0.9,
    recommended_trade: 'licensed_plumber',
    professional_required: false,
    safe_diy_allowed: true,
    risk_factors: [],
    photo_assessment: { photos_received: 1, usable_photo_count: 1, evidence_sufficient: true, issues: [], photo_requests: [] },
    complexity: 'low',
    diy_difficulty: 'easy',
    tools_required: [{ name: 'Cloth', required: true, reason: 'grip' }],
    materials_needed: [{ name: 'Aerator washer', required: true, estimated_cost_low_usd: 3, estimated_cost_high_usd: 8 }],
    diy_guide_steps: [step(1), step(2, { instruction: 'Replace the rubber washer and screw the aerator back on by hand.' })],
    ...overrides,
  };
}

/** Each fetch returns the next queued response body (string = raw model text). */
async function withGemini(responses, fn) {
  const keys = ['GEMINI_API_KEY', 'FIXERA_AI_PROVIDER', 'AI_PRIMARY_PROVIDER', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'EXPLABS_API_KEY'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = globalThis.fetch;
  const queue = [...responses];
  let calls = 0;
  try {
    for (const k of keys) delete process.env[k];
    process.env.FIXERA_AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'test-guide-flow-key';
    globalThis.fetch = async () => {
      calls += 1;
      const next = queue.length > 1 ? queue.shift() : queue[0];
      const text = typeof next === 'string' ? next : JSON.stringify(next);
      return { ok: true, status: 200, json: async () => ({ responseId: `r${calls}`, candidates: [{ content: { parts: [{ text }] } }] }) };
    };
    return await fn(() => calls);
  } finally {
    globalThis.fetch = origFetch;
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

function assertNoDiy(a) {
  assert.deepEqual(a.diy_steps, []);
  assert.deepEqual(a.diy_guide_steps, []);
  assert.deepEqual(a.tools_required, []);
  assert.deepEqual(a.materials_needed, []);
  assert.equal(a.safe_diy_allowed, false);
  assert.equal(a.mode_a_diy, undefined);
}

test('§8.2 descriptor lists every guide node', () => {
  for (const node of ['load_context', 'label_ocr', 'hybrid_retrieve', 'diagnose', 'validate_schema', 'safety_engine',
    'evidence_gate', 'clarify', 'yellow_confirm', 'build_diy_plan', 'guard_plan', 'red_response', 'build_pro_brief']) {
    assert.ok(GRAPH_NODES.includes(node), node);
  }
  assert.equal(getAssessmentGraphDescriptor().maxClarificationRounds, 2);
});

test('6.3–6.4: the selected Pro-Only service wins even if the model relabels the category', async () => {
  const unit = evaluateDiySafety(plan(), { serviceCategory: 'Pest Control' });
  assert.equal(unit.diy_risk_level, 'red');
  assert.ok(unit.diy_safety.reason_codes.includes('SERVICE_PRO_ONLY'));

  await withGemini([plan({ category: 'plumbing' })], async () => {
    const res = await assessRepair({ category: 'Pest Control', description: 'Small leak under the sink', imageDataUrl: PNG });
    assert.deepEqual(res.graphTrace, [...HEAD, 'red_response', 'build_pro_brief']);
    assert.equal(res.assessment.output_mode, 'pro_brief');
    assertNoDiy(res.assessment);
    assert.ok(res.assessment.mode_b_professional);
  });
});

test('6.10–6.13: YELLOW goes through yellow_confirm and steps stay locked until acknowledged', async () => {
  await withGemini([plan({ complexity: 'medium', diy_difficulty: 'moderate' })], async () => {
    const res = await assessRepair({ category: 'plumbing', description: 'Faucet drips from the spout', imageDataUrl: PNG });
    assert.deepEqual(res.graphTrace, [...HEAD, 'evidence_gate', 'yellow_confirm', 'build_diy_plan', 'guard_plan']);
    assert.equal(res.assessment.diy_risk_level, 'yellow');
    assert.equal(res.assessment.diy_safety.requires_confirmation, true);
    assert.equal(res.assessment.mode_a_diy.requires_confirmation, true);

    const view = withholdUnconfirmedGuidance(res.assessment, null);
    assert.equal(view.diy_steps_withheld, true);
    assert.deepEqual(view.diy_guide_steps, []);
  });
});

test('CL.6: at the clarification limit the case takes the professional path, not a dead end', async () => {
  const unclear = plan({
    confidence: 0.4,
    photo_assessment: { photos_received: 1, usable_photo_count: 0, evidence_sufficient: false, issues: ['blurry'], photo_requests: ['Closer photo'] },
  });
  await withGemini([unclear], async () => {
    const round1 = await assessRepair({ category: 'plumbing', description: 'Drip somewhere', imageDataUrl: PNG, clarificationRound: 1 });
    assert.equal(round1.assessment.output_mode, 'clarification');
    assert.deepEqual(round1.assessment.diy_guide_steps, []);

    const round2 = await assessRepair({ category: 'plumbing', description: 'Drip somewhere', imageDataUrl: PNG, clarificationRound: 2 });
    assert.deepEqual(round2.graphTrace, [...HEAD, 'evidence_gate', 'red_response', 'build_pro_brief']);
    assert.equal(round2.assessment.red_reason, 'clarification_limit');
    assert.equal(round2.assessment.evidence_check.limit_reached, true);
    assertNoDiy(round2.assessment);
  });
});

test('7.1–7.2 guard_plan: a plan that fails step validation goes to Mode B instead of erroring', async () => {
  const incomplete = plan({ diy_guide_steps: [{ step_number: 1, title: 'Fix it', instruction: 'Replace the washer in the aerator.' }] });
  await withGemini([incomplete], async () => {
    const res = await assessRepair({ category: 'plumbing', description: 'Faucet drips', imageDataUrl: PNG });
    assert.deepEqual(res.graphTrace, [...HEAD, 'evidence_gate', 'build_diy_plan', 'guard_plan', 'red_response', 'build_pro_brief']);
    assert.equal(res.assessment.red_reason, 'guard_plan');
    assert.ok(res.assessment.diy_safety.reason_codes.includes('PLAN_FAILED_VALIDATION'));
    assertNoDiy(res.assessment);
  });
});

test('2.3: a RED pre-screen passed from the API forces RED even if the model says GREEN', async () => {
  await withGemini([plan()], async () => {
    const res = await assessRepair({
      category: 'plumbing',
      description: 'Faucet drips',
      imageDataUrl: PNG,
      preScreen: { flagged: true, level: 'red', emergency: true, reasonCodes: ['GAS'], reasons: ['Gas smell reported.'], immediateSafetySteps: ['Leave the house now.'], doNotAttempt: ['Do not use switches.'], banner: 'Call 911' },
    });
    assert.deepEqual(res.graphTrace, [...HEAD, 'red_response', 'build_pro_brief']);
    assert.equal(res.assessment.output_mode, 'emergency');
    assert.deepEqual(res.assessment.immediate_safety_steps, ['Leave the house now.']);
    assertNoDiy(res.assessment);
  });
});

test('6.1: malformed JSON gets one same-provider retry before failover', async () => {
  await withGemini(['not json at all', plan()], async (calls) => {
    const res = await assessRepair({ category: 'plumbing', description: 'Faucet drips', imageDataUrl: PNG });
    assert.equal(res.assessment.output_mode, 'diy_plan');
    assert.equal(res.provider, 'gemini');
    assert.ok(calls() >= 2);
  });
});

test('5.9: when every provider fails the graph ends in a controlled failure', async () => {
  await withGemini(['still not json'], async () => {
    const res = await assessRepair({ category: 'plumbing', description: 'Faucet drips', imageDataUrl: PNG });
    assert.equal(res.assessment, null);
    assert.deepEqual(res.graphTrace, ['load_context', 'label_ocr', 'hybrid_retrieve', 'diagnose', 'validate_schema']);
  });
});

test('RED do-not list says each warning once (policy copy + rule labels are merged)', async () => {
  const { dedupeSafetyLines } = await import('./safety/safetyEngine.js');
  const out = dedupeSafetyLines([
    'Do not take apart, adjust or clean the burner, valve or gas parts yourself.',
    'Do not test for leaks with a flame.',
    'Taking apart or adjusting the gas valve or burners',
    'Testing for leaks with a flame',
  ]);
  assert.deepEqual(out, [
    'Do not take apart, adjust or clean the burner, valve or gas parts yourself.',
    'Do not test for leaks with a flame.',
  ]);
  assert.equal(dedupeSafetyLines(['Do not touch the panel.', 'Do not touch the wires.']).length, 2);
});

test('Mode B: top-level trade and urgency match the professional brief', async () => {
  const { alignAssessmentWithBrief } = await import('./index.js');
  const a = alignAssessmentWithBrief({
    recommended_trade: 'handyman',
    urgency: 'medium',
    mode_b_professional: { job_brief: { trade: 'licensed_gas_technician', urgency: 'high' } },
  });
  assert.equal(a.recommended_trade, 'licensed_gas_technician');
  assert.equal(a.urgency, 'high');
  const keep = alignAssessmentWithBrief({ urgency: 'emergency', mode_b_professional: { job_brief: { trade: 'electrician', urgency: 'high' } } });
  assert.equal(keep.urgency, 'emergency');
});

test('plug-in appliance gets appliance safety rules, not house-wiring rules (washer stopped mid-cycle)', () => {
  const out = evaluateDiySafety({
    category: 'appliances',
    summary: 'Kenmore top-load washing machine stopped running mid-cycle.',
    visual_findings: ['Kenmore top-load washer with mechanical timer control dial.'],
    likely_causes: ['Tripped circuit breaker or wall outlet failure', 'Broken lid switch'],
    risk_factors: [
      { code: 'mains_electrical', severity: 'medium', evidence: 'Washing machine is connected to 120V household mains power.' },
      { code: 'water_near_electrical', severity: 'low', evidence: 'Water present inside washer drum and supply hoses.' },
    ],
    diy_guide_steps: [
      { title: 'Unplug the washing machine', instruction: 'Pull the plug from the outlet.' },
      { title: 'Verify outlet power', instruction: 'Plug a lamp into the outlet to check it has power.' },
      { title: 'Inspect the lid switch pin', instruction: 'Check the lid strike pin is not broken.' },
    ],
  }, { description: 'washing machine stop suddenly', serviceCategory: 'appliances' });
  const codes = out.diy_safety.factors.map((f) => f.code);
  assert.ok(codes.includes('appliance_electrical'), codes.join(','));
  assert.ok(!codes.includes('mains_electrical'), codes.join(','));
  assert.ok(!codes.includes('water_near_electrical'), codes.join(','));
  const allowed = out.diy_safety.allowed_actions.join(' ');
  assert.match(allowed, /Unplug the appliance/);
  assert.doesNotMatch(allowed, /light fixture|away from the fixture/);
  assert.notEqual(out.diy_risk_level, 'red');
  assert.ok(out.diy_guide_steps.length >= 3);
});

test('appliance with real electrical damage keeps the household-electrical limits', () => {
  const out = evaluateDiySafety({
    category: 'appliances',
    summary: 'Dryer plug and outlet are melted and scorched.',
    risk_factors: [{ code: 'mains_electrical', severity: 'medium', evidence: 'Melted outlet behind the dryer.' }],
  }, { description: 'dryer outlet is melted', serviceCategory: 'appliances' });
  const codes = out.diy_safety.factors.map((f) => f.code);
  assert.ok(!codes.includes('appliance_electrical'), codes.join(','));
  assert.equal(out.diy_risk_level, 'red');
});

test('washer repair steps mentioning "outlet" and "turn on water" do not make it RED', () => {
  const out = evaluateDiySafety({
    category: 'appliances',
    summary: 'Kenmore top-load washing machine stopped operating suddenly mid-cycle.',
    visual_findings: ['Control dial and cycle selection knobs appear intact.'],
    risk_factors: [{ code: 'mains_electrical', severity: 'medium', evidence: 'Washer is plugged into 120V power.' }],
    diy_guide_steps: [
      { title: 'Restore power', instruction: 'Plug the cord back into the outlet, turn on water valves and start a rinse cycle.' },
      { title: 'Check the lid switch', instruction: 'Look for structural damage to the plastic lid strike before testing.' },
    ],
  }, { description: 'washing machine stop suddenly', serviceCategory: 'appliances' });
  const codes = out.diy_safety.factors.map((f) => f.code);
  assert.ok(!codes.includes('water_near_electrical'), codes.join(','));
  assert.ok(!codes.includes('structural'), codes.join(','));
  assert.notEqual(out.diy_risk_level, 'red');
});

test('washer actually leaking onto the outlet is still RED', () => {
  const out = evaluateDiySafety({
    category: 'appliances',
    summary: 'Washer is leaking and water is pooling around the outlet behind it.',
  }, { description: 'washer leaking water onto the outlet', serviceCategory: 'appliances' });
  assert.equal(out.diy_risk_level, 'red');
});

test('model over-rating a washer power cord as high is capped; a sparking outlet is not', () => {
  const base = {
    category: 'appliances',
    summary: 'Kenmore top-loading washing machine stopped operating mid-cycle.',
    diy_guide_steps: [{ title: 'Unplug the washer', instruction: 'Pull the plug from the wall.' }],
  };
  const capped = evaluateDiySafety({ ...base, risk_factors: [{ code: 'mains_electrical', severity: 'high', evidence: '120V standard appliance power cord and wall receptacle.' }] },
    { description: 'washing machine stop suddenly', serviceCategory: 'appliances' });
  assert.notEqual(capped.diy_risk_level, 'red');
  assert.ok(capped.diy_safety.factors.some((f) => f.code === 'appliance_electrical' && f.severity === 'medium'));

  const real = evaluateDiySafety({ ...base, risk_factors: [{ code: 'mains_electrical', severity: 'high', evidence: 'Outlet behind the washer is sparking and scorched.' }] },
    { description: 'washer stopped and the outlet sparked', serviceCategory: 'appliances' });
  assert.equal(real.diy_risk_level, 'red');
});

test('washer: "reset the breaker at the main panel" in a step is fine, opening the panel is not', () => {
  const base = { category: 'appliances', summary: 'Washing machine stopped mid-cycle.' };
  const ok = evaluateDiySafety({ ...base, diy_guide_steps: [
    { title: 'Check the breaker', instruction: 'Check whether the laundry breaker in the main panel has tripped and reset it once.' },
    { title: 'Inspect the lid switch', instruction: 'Unplug the washer and inspect the lid strike pin.' },
  ] }, { description: 'washing machine stop suddenly', serviceCategory: 'appliances' });
  assert.notEqual(ok.diy_risk_level, 'red');

  const bad = evaluateDiySafety({ ...base, diy_guide_steps: [
    { title: 'Replace breaker', instruction: 'Remove the electrical panel cover and replace the breaker.' },
  ] }, { description: 'washing machine stop suddenly', serviceCategory: 'appliances' });
  assert.equal(bad.diy_risk_level, 'red');
  assert.equal(bad.diy_guide_steps.length, 0);
});

test('washer "uses water and plugs in" is not water-near-electrical; a leak still is', () => {
  const run = (summary, evidence) => evaluateDiySafety({
    category: 'appliances', summary,
    risk_factors: [{ code: 'water_near_electrical', severity: 'medium', evidence }],
  }, { description: 'washing machine stop suddenly', serviceCategory: 'appliances' }).diy_safety.factors.map((f) => f.code);
  assert.ok(!run('Washer stopped mid-cycle.', 'Washing machine operates with water and is connected to a 120V outlet.').includes('water_near_electrical'));
  assert.ok(run('Washer is leaking under the cabinet.', 'Water leaking near the power cord.').includes('water_near_electrical'));
});

test('electric pressure washer that will not start is a plug-in appliance, not house wiring', () => {
  const out = evaluateDiySafety({
    category: 'other',
    summary: 'The electric pressure washer fails to turn on when the trigger is pulled.',
    risk_factors: [{ code: 'mains_electrical', severity: 'medium', evidence: 'Electric pressure washer plugs into a 120V outlet.' }],
    diy_guide_steps: [{ title: 'Check the GFCI plug', instruction: 'Press reset on the GFCI plug on the cord and try the outlet with a lamp.' }],
  }, { description: 'my electric pressure washer will not start when I press the trigger', serviceCategory: 'other' });
  assert.notEqual(out.diy_risk_level, 'red');
  assert.ok(out.diy_safety.factors.some((f) => f.code === 'appliance_electrical'));
});
