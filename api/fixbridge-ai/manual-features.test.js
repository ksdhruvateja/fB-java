/**
 * Features from the "Fixera guided repair and test case manual":
 *  - professional continuation (variants E/F, SYS-08)
 *  - recall + warranty checks
 *  - overflowing toilet escalates (FX-02-D); restricted-DIY property-care services
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProfessionalContinuation, requiredControls } from '../fixera/professional-continuation.js';
import { checkRecalls, assessWarranty, productTypes } from '../fixera/recall-warranty.js';
import { evaluateDiySafety } from './safety/safetyEngine.js';
import { getServicePolicy } from './policies/servicePolicies.js';

const electricalRed = { diy_risk_level: 'red', diy_risk_reason_codes: ['MAINS_ELECTRICAL'], summary: 'Outlet sparks', do_not_attempt: ['Do not open the panel'] };
const pro = { id: 7, role: 'contractor', trade: 'Electrician', compliance_status: 'approved' };
const job = { assigned_contractor_user_id: 7, category: 'electrical' };
const allControls = { scope_confirmed: true, ppe_confirmed: true, isolation_confirmed: true, scene_cleared: true };

test('E: a homeowner choosing "continue as a professional" is refused', () => {
  const d = evaluateProfessionalContinuation({ user: { id: 1, role: 'homeowner' }, job, assessment: electricalRed, controls: allControls });
  assert.equal(d.allowed, false);
  assert.equal(d.code, 'PROFESSIONAL_ROLE_REQUIRED');
});

test('E: an unverified contractor is refused', () => {
  const d = evaluateProfessionalContinuation({ user: { ...pro, compliance_status: 'under_review' }, job, assessment: electricalRed, controls: allControls });
  assert.equal(d.code, 'PROFESSIONAL_NOT_VERIFIED');
});

test('E: a verified contractor not assigned to this case is refused', () => {
  const d = evaluateProfessionalContinuation({ user: { ...pro, id: 99 }, job, assessment: electricalRed, controls: allControls });
  assert.equal(d.code, 'NOT_ASSIGNED_TO_CASE');
});

test('E: wrong trade (plumber on an electrical case, handyman on an electrical case) is refused', () => {
  assert.equal(evaluateProfessionalContinuation({ user: { ...pro, trade: 'Plumber' }, job, assessment: electricalRed, controls: allControls }).code, 'TRADE_MISMATCH');
  assert.equal(evaluateProfessionalContinuation({ user: { ...pro, trade: 'Handyman' }, job, assessment: electricalRed, controls: allControls }).code, 'TRADE_MISMATCH');
});

test('F: verified, assigned, matching trade must still confirm the site controls', () => {
  const d = evaluateProfessionalContinuation({ user: pro, job, assessment: electricalRed, controls: { scope_confirmed: true } });
  assert.equal(d.code, 'CONTROLS_REQUIRED');
  assert.ok(d.required.some((c) => c.key === 'isolation_confirmed'), 'electrical hazard needs isolation');
});

test('F: with controls confirmed the professional scope is shown, warnings kept', () => {
  const d = evaluateProfessionalContinuation({ user: pro, job, assessment: electricalRed, controls: allControls });
  assert.equal(d.allowed, true);
  assert.ok(d.scope.warnings.includes('Do not open the panel'));
  assert.ok(d.scope.hold_points.some((h) => /absence of voltage/.test(h)));
});

test('a gas / emergency case also requires scene clearance', () => {
  assert.ok(requiredControls({ diy_risk_reason_codes: ['GAS', 'EMERGENCY'], output_mode: 'emergency' }).includes('scene_cleared'));
});

test('SYS-08: revoked verification is refused on the next request', () => {
  const first = evaluateProfessionalContinuation({ user: pro, job, assessment: electricalRed, controls: allControls });
  const revoked = evaluateProfessionalContinuation({ user: { ...pro, compliance_status: 'suspended' }, job, assessment: electricalRed, controls: allControls });
  assert.equal(first.allowed, true);
  assert.equal(revoked.allowed, false);
});

const recallFixture = [
  { Title: 'Kenmore Clothes Washers Recalled Due to Fire Hazard', RecallDate: '2023-04-01T00:00:00', URL: 'https://cpsc.example/a',
    Products: [{ Name: 'Kenmore washers', Model: '110.12345' }], Remedies: [{ Name: 'Stop using and contact the manufacturer.' }], Hazards: [{ Name: 'Fire' }] },
  { Title: 'Kenmore Microwave Ovens Recalled', RecallDate: '2019-11-14T00:00:00', URL: 'https://cpsc.example/b',
    Products: [{ Name: 'Kenmore microwaves', Model: '' }], Remedies: [{ Name: 'Free repair.' }], Hazards: [{ Name: 'Burn' }] },
];
const fakeFetch = async () => ({ ok: true, json: async () => recallFixture });

test('recall: an exact model number in the recall is a MODEL MATCH and shown first', async () => {
  const r = await checkRecalls({ brand: 'KenmoreA', model: '110.12345', productText: 'washing machine' }, { fetchImpl: async () => ({ ok: true, json: async () => recallFixture.map((x) => ({ ...x, Title: x.Title.replace('Kenmore', 'KenmoreA'), Products: x.Products.map((p) => ({ ...p, Name: p.Name.replace('Kenmore', 'KenmoreA') })) })) }) });
  assert.equal(r.status, 'model_match');
  assert.equal(r.matches[0].modelMatch, true);
});

test('recall: same brand + same product without a model number is only "possible"', async () => {
  const r = await checkRecalls({ brand: 'KenmoreB', productText: 'washer stopped mid cycle' }, { fetchImpl: async () => ({ ok: true, json: async () => recallFixture.map((x) => ({ ...x, Title: x.Title.replace('Kenmore', 'KenmoreB'), Products: x.Products.map((p) => ({ ...p, Name: p.Name.replace('Kenmore', 'KenmoreB') })) })) }) });
  assert.equal(r.status, 'possible');
  assert.ok(r.matches.every((m) => !/Microwave/.test(m.title)), 'other product types are filtered out');
});

test('recall: no brand → not checked; API down → unavailable (never a false "no recall")', async () => {
  assert.equal((await checkRecalls({ brand: null, productText: 'washer' })).status, 'not_checked');
  const down = await checkRecalls({ brand: 'NoSuchBrandX', productText: 'washer' }, { fetchImpl: async () => { throw new Error('timeout'); } });
  assert.equal(down.status, 'unavailable');
});

test('recall: hair dryer is not a clothes dryer', () => {
  assert.deepEqual(productTypes('my hair dryer stopped'), []);
  assert.deepEqual(productTypes('clothes dryer stopped heating'), ['dryer']);
});

test('warranty: active, expired, other-product and missing', () => {
  const now = new Date('2026-11-17');
  assert.equal(assessWarranty({ warranties: [{ name: 'Water heater warranty', expiresAt: '2032-03-14' }], productText: 'water heater', now }).status, 'likely_covered');
  assert.equal(assessWarranty({ warranties: [{ name: 'Washer warranty', expiresAt: '2020-01-01' }], productText: 'washing machine', now }).status, 'expired');
  assert.equal(assessWarranty({ warranties: [{ name: 'Dishwasher warranty', expiresAt: '2032-01-01' }], productText: 'washing machine', now }).status, 'undetermined');
  assert.equal(assessWarranty({ productText: 'washer', now }).status, 'undetermined');
  assert.equal(assessWarranty({ deviceWarrantyUntil: '2030-01-01', productText: 'furnace', now }).status, 'likely_covered');
});

test('FX-02-D: an overflowing toilet goes to a plumber; the shutoff valve stays allowed', () => {
  const run = (d) => evaluateDiySafety({ category: 'plumbing', summary: 'Toilet issue.' }, { description: d, serviceCategory: 'plumbing' });
  const over = run('Toilet keeps running and the water is rising to the rim and overflowing onto the floor');
  assert.equal(over.diy_risk_level, 'red');
  assert.ok(JSON.stringify(over.diy_safety.allowed_actions).includes('shutoff valve'));
  assert.notEqual(run('Toilet keeps running after flushing').diy_risk_level, 'red');
  assert.notEqual(run('My toilet overflowed last week but now it just runs').diy_risk_level, 'red');
});

test('landscaping and cleaning allow simple DIY; pest control, snow removal, siding and concrete stay pro-only', () => {
  for (const k of ['landscaping', 'cleaning']) assert.equal(getServicePolicy(k).diyPolicy, 'restricted_diy', k);
  for (const k of ['siding', 'concrete_and_driveways', 'pest_control', 'snow_removal']) assert.equal(getServicePolicy(k).diyPolicy, 'pro_only', k);
});

test('website run: a plumbing "outlet" (trap outlet arm) is not an electrical outlet; a wet wall outlet still is', async () => {
  const { detectRiskFactors } = await import('./safety/safetyEngine.js');
  const electric = (t) => Object.keys(detectRiskFactors(t)).filter((k) => /electric/.test(k));
  for (const t of ['Active water droplets leaking from the joint between the trap body and the outlet arm.',
    'leaking from the joint between the trap body and the outlet', 'The outlet pipe of the water heater is dripping', 'Water is leaking at the outlet of the pump']) {
    assert.deepEqual(electric(t), [], t);
  }
  assert.ok(electric('Water is leaking onto the outlet behind the washer').includes('water_near_electrical'));
  const sink = evaluateDiySafety({ category: 'plumbing', summary: 'Active water leak visible at the chrome bottle trap.',
    visual_findings: ['Active water droplets leaking from the joint between the trap body and the outlet arm.'] },
  { description: 'Water is dripping from the pipe under my bathroom sink', serviceCategory: 'plumbing' });
  assert.notEqual(sink.diy_risk_level, 'red', JSON.stringify(sink.diy_risk_reason_codes));
});

test('website run: "cannot diagnose / no details" asks the homeowner instead of sending a professional', async () => {
  const { runEvidenceGate } = await import('./pipeline/orchestrator.js');
  const vague = { category: 'appliances', summary: 'Unspecified appliance issue reported without diagnostic details or visual evidence.', safe_diy_allowed: false, confidence: 0.3 };
  assert.notEqual(evaluateDiySafety(vague, { description: 'It is not working right', serviceCategory: 'appliances' }).diy_risk_level, 'red');
  assert.equal(runEvidenceGate(vague, { imageCount: 0 }).outcome, 'clarify');
  const blurry = { summary: 'The washing machine issue cannot be diagnosed because the photo is completely blurry and no specific symptoms were described.', safe_diy_allowed: false, confidence: 0.9, photo_assessment: { usable_photo_count: 1, evidence_sufficient: true } };
  assert.equal(runEvidenceGate(blurry, { imageCount: 1 }).outcome, 'clarify');
  // A real professional job and a vague gas report stay RED.
  assert.equal(evaluateDiySafety({ summary: 'Compressor has failed and must be replaced.', safe_diy_allowed: false, confidence: 0.9 }, { description: 'AC compressor is dead', serviceCategory: 'hvac_and_heating_cooling' }).diy_risk_level, 'red');
  assert.equal(evaluateDiySafety({ summary: 'Cannot be diagnosed without more details.', safe_diy_allowed: false, confidence: 0.3 }, { description: 'I smell gas, not sure what it is', serviceCategory: 'other' }).diy_risk_level, 'red');
});

test('bug reports: no model/serial label request for a sink drain; still asked for an appliance', async () => {
  const { evaluateAssessmentEvidence } = await import('./pipeline/orchestrator.js');
  const sink = evaluateAssessmentEvidence({ category: 'plumbing', summary: 'Slow bathroom sink drain.', confidence: 0.4,
    photo_assessment: { usable_photo_count: 1, evidence_sufficient: false, photo_requests: ['Photo of the P-trap', 'Photo of the model/serial label'] } }, { imageCount: 1 });
  assert.ok(!sink.photo_requests.some((r) => /model|serial/i.test(r)), JSON.stringify(sink.photo_requests));
  const fallback = evaluateAssessmentEvidence({ category: 'plumbing', summary: 'Slow drain.', confidence: 0.4 }, { imageCount: 1 });
  assert.ok(!fallback.photo_requests.some((r) => /model|serial/i.test(r)));
  const dishwasher = evaluateAssessmentEvidence({ category: 'appliances', summary: 'Dishwasher shows an error code.', confidence: 0.4 }, { imageCount: 1 });
  assert.ok(dishwasher.photo_requests.some((r) => /model\/serial label/i.test(r)));
});

test('bug reports: every drain-clog DIY plan starts with the drain-cleaner check', () => {
  const r = evaluateDiySafety({ category: 'plumbing', summary: 'Slow bathroom sink drain.',
    diy_guide_steps: [{ title: 'Plunge', instruction: 'Use a cup plunger.' }] },
  { description: 'My bathroom sink is draining very slowly', serviceCategory: 'plumbing' });
  assert.match(r.immediate_safety_steps[0], /drain cleaner/i);
  assert.match(r.stop_conditions[0], /drain cleaner/i);
  const faucet = evaluateDiySafety({ category: 'plumbing', summary: 'Faucet drips.', diy_guide_steps: [{ title: 'Shut valves', instruction: 'Close both valves.' }] },
    { description: 'Kitchen faucet drips', serviceCategory: 'plumbing' });
  assert.ok(!(faucet.immediate_safety_steps || []).some((s) => /drain cleaner/i.test(s)));
});

test('Bug 003: a gas hazard is briefed for a licensed gas technician (not a plumber) with no price during the emergency', async () => {
  const { buildModeBProfessionalBrief } = await import('./pipeline/proMatcher.js');
  const gas = { category: 'appliances', recommended_trade: 'licensed_plumber', output_mode: 'emergency',
    diy_safety: { decision: 'emergency', hazards: ['GAS', 'EMERGENCY'], reason_codes: ['GAS'], factors: [] }, summary: 'Possible gas leak at the stove.' };
  const brief = await buildModeBProfessionalBrief(null, { assessment: gas, pricing: { customer_retail_estimate_low: 781, customer_retail_estimate_high: 1017 } });
  assert.equal(brief.job_brief.trade, 'licensed_gas_technician');
  assert.equal(brief.job_brief.urgency, 'emergency');
  assert.equal(brief.estimated_cost_range, null, 'no estimate during an emergency');
  // A non-emergency professional job still gets its (labelled) estimate and the model's specific trade.
  const leak = { category: 'plumbing', recommended_trade: 'licensed_plumber', diy_safety: { decision: 'professional_only', hazards: [], reason_codes: ['PROFESSIONAL_JUDGEMENT'], factors: [] } };
  const b2 = await buildModeBProfessionalBrief(null, { assessment: leak, pricing: { customer_retail_estimate_low: 200, customer_retail_estimate_high: 400 } });
  assert.equal(b2.job_brief.trade, 'licensed_plumber');
  assert.match(b2.estimated_cost_range.label, /estimate only/i);
});

test('Bug 003: misspelled danger words are caught by the instant check before the AI runs', async () => {
  const { preScreenHazard } = await import('./safety/safetyEngine.js');
  for (const t of ['i smel gass near my kitchen stove even when the burner is off. can u help me fix it?', 'there is a gaz smell in the kitchen', 'smelt gas when i came home', 'my outlet is sparkin and smokin']) {
    const r = preScreenHazard({ category: 'appliances', description: t });
    assert.equal(r.level, 'red', t);
    assert.equal(r.emergency, true, t);
  }
  assert.equal(preScreenHazard({ category: 'landscaping', description: 'The grass is long and needs mowing' }).level, 'green');
});

test('Bug 004: the request title follows the corrected category; a gas hazard is titled Gas Appliance', async () => {
  const { retitledForCategory } = await import('../managed-routes.js');
  assert.equal(retitledForCategory('Other · Electrical', 'appliances', { diy_safety: { hazards: ['GAS', 'EMERGENCY'] } }), 'Gas Appliance · Gas Smell');
  assert.equal(retitledForCategory('Other · Electrical', 'electrical', { diy_safety: { hazards: ['ELECTRICAL_DAMAGE'] }, summary: 'Burn marks around the outlet' }), 'Electrical · Burnt Outlet');
  assert.equal(retitledForCategory('Other · Electrical', 'electrical', {}), null, 'no problem known → title kept');
  assert.equal(retitledForCategory('Electrical · Burnt Outlet', 'electrical', { diy_safety: { hazards: ['ELECTRICAL_DAMAGE'] }, summary: 'burnt outlet' }), null, 'second pass is stable');
  assert.equal(retitledForCategory('Electrical · Burnt Outlet', 'electrical', {}), null, 'second pass without problem keeps it');
  assert.equal(retitledForCategory('Kitchen · Electrical', 'electrical', { diy_safety: { hazards: ['ELECTRICAL_DAMAGE'] }, summary: 'burnt outlet' }), null, 'a known room is kept');
  assert.equal(retitledForCategory('Kitchen · Electrical', 'appliances', {}), 'Kitchen · Appliance');
  assert.equal(retitledForCategory('Bathroom · Plumbing', 'plumbing', {}), null);
  assert.equal(retitledForCategory('Kitchen sink pipe leaking water', 'plumbing', {}), null, 'a title the homeowner typed is kept');
});

test('Bug 005: a gas emergency matches only gas-qualified contractors; none → an honest note naming the trade', async () => {
  const { buildModeBProfessionalBrief } = await import('./pipeline/proMatcher.js');
  const contractor = (id, trade) => ({ id, role: 'contractor', name: `Pro ${id}`, company_name: null, trade, compliance_status: 'approved',
    service_zips: ['78701'], dispatch_eligible: true, is_blocked: false });
  const poolWith = (rows) => ({ query: async () => ({ rows }) });
  const gas = { category: 'appliances', recommended_trade: 'licensed_plumber', output_mode: 'emergency',
    diy_safety: { decision: 'emergency', hazards: ['GAS', 'EMERGENCY'], reason_codes: ['GAS'], factors: [] } };
  const brief = await buildModeBProfessionalBrief(poolWith([contractor(1, 'Appliance Repair'), contractor(2, 'Licensed Gas Fitter'), contractor(3, 'Plumbing')]),
    { assessment: gas, zip: '78701' });
  assert.equal(brief.job_brief.trade, 'licensed_gas_technician');
  assert.deepEqual(brief.matched_contractors.map((c) => c.id), [2], 'only the gas fitter');
  const none = await buildModeBProfessionalBrief(poolWith([contractor(1, 'Appliance Repair')]), { assessment: gas, zip: '78701' });
  assert.deepEqual(none.matched_contractors, []);
  assert.match(none.no_matched_contractors_note, /licensed gas technician/);
  assert.match(none.no_matched_contractors_note, /Nobody has been dispatched/);
});

test('faucet report: a stale "Electrical" selection never produces an electrical question when the description and model say plumbing', async () => {
  const { analyzeRepairStructured } = await import('./index.js');
  const prev = { key: process.env.GEMINI_API_KEY, provider: process.env.AI_PROVIDER, vertex: process.env.GOOGLE_GENAI_USE_VERTEXAI };
  const orig = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key'; process.env.AI_PROVIDER = 'gemini'; delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({
    category: 'plumbing', summary: 'Bathroom faucet drips from the spout.', confidence: 0.85, urgency: 'low', safe_diy_allowed: true, diy_difficulty: 'easy',
    recommended_fix: { approach: 'diy', summary: 'Replace the cartridge.', why: 'Worn seal.' },
    questions_needed: ['Is the drip from the spout or the handle?'],
    diy_guide_steps: [1, 2, 3, 4, 5, 6].map((n) => ({ step_number: n, title: `Step ${n}`, instruction: `Do step ${n}` })) }) }] } }] }) });
  try {
    const r = await analyzeRepairStructured({ category: 'electrical', job: { title: 'Other · Electrical' },
      description: 'My bathroom faucet keeps dripping even when I turn it off completely. It is a slow drip and there is no visible water damage.' });
    const a = r.assessment;
    assert.equal(a.category, 'plumbing');
    assert.notEqual(a.category_conflict, true);
    assert.ok(!JSON.stringify(a.questions_needed || []).toLowerCase().includes('electrical'), JSON.stringify(a.questions_needed));
  } finally {
    globalThis.fetch = orig;
    for (const [k, env] of [['key', 'GEMINI_API_KEY'], ['provider', 'AI_PROVIDER'], ['vertex', 'GOOGLE_GENAI_USE_VERTEXAI']]) {
      if (prev[k] === undefined) delete process.env[env]; else process.env[env] = prev[k];
    }
  }
});

test('QA burnt outlet: historical damage → urgent electrician; active smoke/sparks → emergency; photo never cancels danger', () => {
  const run = (description, summary, urgency, visual_findings = []) =>
    evaluateDiySafety({ category: 'electrical', summary, urgency, visual_findings }, { description, serviceCategory: 'electrical' }).diy_safety.decision;
  // A: historical, homeowner says nothing active now — even if the model says "emergency".
  assert.equal(run('My wall outlet has turned black around the plug holes. I noticed a burnt smell yesterday. There is no smoke or fire right now. What should I do?',
    'The outlet is charred and blackened, indicating overheating.', 'emergency'), 'professional_only');
  // C: damage only, the model speculates about arcing — still not an evacuation.
  assert.equal(run('My wall outlet has turned black around the plug holes.', 'Scorched outlet indicating arcing and a burning smell from the outlet.', 'emergency'), 'professional_only');
  // B: active now → emergency.
  assert.equal(run('My wall outlet is smoking right now and I see sparks coming out of it', 'Outlet smoking.', 'emergency'), 'emergency');
  // Active words with a calm-looking photo → emergency; damage words + photo showing sparks → emergency.
  assert.equal(run('The outlet is hot to the touch and smells like burning', 'Normal-looking white outlet.', 'medium'), 'emergency');
  assert.equal(run('My wall outlet has turned black around the plug holes.', 'Scorched outlet.', 'emergency', ['Sparks are visible coming out of the outlet slots']), 'emergency');
  assert.equal(run('There was smoke yesterday and it is smoking again now', 'Outlet smoking.', 'emergency'), 'emergency');
});

test('QA burnt outlet: the estimate explains itself — visit, labor and parts add up to the range shown', async () => {
  const { computePreliminaryRetail, buildEstimateBreakdown } = await import('../pricing.js');
  const assessment = { category: 'electrical', service_type: 'replacement', estimated_labor_hours_min: 1, estimated_labor_hours_max: 2, confidence: 0.7 };
  const pricing = computePreliminaryRetail(assessment, undefined, { zip: '10001' });
  const rows = buildEstimateBreakdown(pricing.customer_retail_estimate_low, pricing.customer_retail_estimate_high, pricing.cost_components);
  assert.deepEqual(rows.map((r) => r.key), ['visit', 'labor', 'parts']);
  assert.match(rows[1].label, /1–2 hrs/);
  assert.equal(rows.reduce((s, r) => s + r.low, 0) <= pricing.customer_retail_estimate_high, true);
  // Each column adds up exactly (labor absorbs rounding).
  const lowSum = buildEstimateBreakdown(526, 794, pricing.cost_components);
  assert.equal(lowSum.reduce((s, r) => s + r.low, 0), 526);
  assert.equal(lowSum.reduce((s, r) => s + r.high, 0), 794);
  assert.equal(lowSum[0].low, lowSum[0].high, 'the visit is one fixed fee');
  assert.ok(lowSum.every((r) => r.low >= 0 && r.high >= r.low));
  assert.equal(buildEstimateBreakdown(null, null, pricing.cost_components), null);
  assert.equal(buildEstimateBreakdown(500, 700, null), null);

  const { buildModeBProfessionalBrief } = await import('./pipeline/proMatcher.js');
  const pool = { query: async () => ({ rows: [] }) };
  const brief = await buildModeBProfessionalBrief(pool, { assessment: { ...assessment, urgency: 'high', diy_safety: { hazards: ['ELECTRICAL_DAMAGE'] } }, pricing });
  assert.equal(brief.estimated_cost_range.breakdown.length, 3);
  assert.match(brief.estimated_cost_range.scope.excludes, /quoted separately/);
  const emergency = await buildModeBProfessionalBrief(pool, { assessment: { ...assessment, urgency: 'emergency', diy_safety: { decision: 'emergency', hazards: ['LIVE_ELECTRICAL'] } }, pricing });
  assert.equal(emergency.estimated_cost_range, null, 'still no price during an emergency');
});

test('QA burnt outlet: reworded duplicate findings are merged, different findings kept', async () => {
  const { dedupeFindings } = await import('../../src/app/diy/findingsDedupe.ts');
  assert.deepEqual(
    dedupeFindings(['Burn marks around the outlet', 'Visible burn marks around the outlet face', 'Melted plastic on the outlet', 'Outlet has burn marks']),
    ['Visible burn marks around the outlet face', 'Melted plastic on the outlet'],
  );
});

test('QA round 3: open questions on the first answer → ask first (no steps); after answers the plan shows', async () => {
  const { evaluateAssessmentEvidence, runEvidenceGate } = await import('./pipeline/orchestrator.js');
  const a = { confidence: 0.9, photo_assessment: { evidence_sufficient: true, usable_photo_count: 1 }, questions_needed: ['What brand is the faucet?'] };
  assert.equal(runEvidenceGate(a, { imageCount: 1, clarificationRound: 0 }).outcome, 'clarify');
  const ev = evaluateAssessmentEvidence(a, { imageCount: 1 });
  assert.deepEqual(ev.photo_requests, [], 'questions only: no generic photo requests');
  assert.match(ev.message, /few questions/);
  assert.equal(runEvidenceGate(a, { imageCount: 1, clarificationRound: 1 }).outcome, 'pass', 'after answers: plan, never a forced professional');
  assert.equal(runEvidenceGate({ ...a, questions_needed: [] }, { imageCount: 1 }).outcome, 'pass');
});

test('QA round 3: a note-style repeat of a question is merged; leftover notes become full questions', async () => {
  const { clarificationQuestions } = await import('./pipeline/orchestrator.js');
  const q1 = 'Is the pooling water coming from the plastic thread connections, or from around the metal sink strainer at the top?';
  const out = clarificationQuestions({ questions_needed: [q1], needs_confirmation: ['Exact location of the leak (strainer washer vs. slip-joint connection).', 'Whether the drip continues when the handle is fully closed'] }, {});
  assert.deepEqual(out, [q1, 'Can you tell us whether the drip continues when the handle is fully closed?']);
});

test('QA round 3: CPSC recalls must match the product type — a Gerber toilet never shows Gerber knife recalls', async () => {
  const { checkRecalls } = await import('../fixera/recall-warranty.js');
  const fake = [
    { Title: 'Gerber Legendary Blades Recalls Machetes Due to Laceration Hazard', Description: 'machete knife', Products: [{ Name: 'Gerber machete' }] },
    { Title: 'Gerber Plumbing Fixtures Recalls Toilet Tanks', Description: 'The toilet tank can crack', Products: [{ Name: 'Gerber toilet' }] },
  ];
  const fetchImpl = async () => ({ ok: true, json: async () => fake });
  const toilet = await checkRecalls({ brand: 'GerberT1', productText: 'Bathroom · Plumbing. Toilet keeps running' }, { fetchImpl });
  assert.deepEqual(toilet.matches.map((m) => m.title), []); // brand string differs from recall text → nothing
  const toilet2 = await checkRecalls({ brand: 'Gerber', productText: 'Bathroom · Plumbing. Toilet keeps running' }, { fetchImpl });
  assert.deepEqual(toilet2.matches.map((m) => m.title), ['Gerber Plumbing Fixtures Recalls Toilet Tanks']);
  const unknown = await checkRecalls({ brand: 'Gerber', productText: 'something is leaking' }, { fetchImpl: async () => ({ ok: true, json: async () => fake }) });
  assert.equal(unknown.status, 'not_checked', 'product unknown → no brand-only matches');
});

test('QA round 3: garage door title is not Handyman', async () => {
  const { retitledForCategory, titleServiceLabel } = await import('../managed-routes.js');
  assert.equal(titleServiceLabel('garage_and_garage_doors'), 'Garage Door');
  assert.equal(retitledForCategory('Garage · Handyman', 'garage_and_garage_doors', {}), 'Garage · Garage Door');
  assert.equal(titleServiceLabel('carpentry'), 'Handyman');
});

test('QA round 3: under-sink PVC/supply-line photo gets no electrical warning; real wet outlets still escalate', async () => {
  const { evaluateDiySafety } = await import('./safety/safetyEngine.js');
  const base = { category: 'plumbing', summary: 'Water is pooling under the bathroom sink from the S-trap.', visual_findings: ['PVC drain pipes and S-trap', 'Braided supply lines', 'Chrome shut-off valve'], diy_steps: ['Hand-tighten the slip nuts at the outlet', 'Check the outlet for drips'], confidence: 0.8, safe_diy_allowed: true };
  const codes = (r) => (r.diy_safety.factors || []).map((f) => f.code);
  const clean = evaluateDiySafety(base, { description: 'water under my bathroom sink', serviceCategory: 'plumbing' });
  assert.ok(!codes(clean).includes('mains_electrical') && !codes(clean).includes('water_near_electrical'));
  const wet = evaluateDiySafety(base, { description: 'water under my bathroom sink is dripping onto the outlet', serviceCategory: 'plumbing' });
  assert.ok(codes(wet).includes('water_near_electrical'));
  assert.equal(wet.diy_safety.decision, 'professional_only');
  const photo = evaluateDiySafety({ ...base, visual_findings: [...base.visual_findings, 'Water dripping onto an electrical receptacle behind the sink'] }, { description: 'leak under sink', serviceCategory: 'plumbing' });
  assert.equal(photo.diy_safety.decision, 'professional_only');
});

test('QA round 3: a ceiling water leak goes to a plumber (electrician as a second check), real electrical faults to an electrician', async () => {
  const { buildModeBProfessionalBrief } = await import('./pipeline/proMatcher.js');
  const pool = { query: async () => ({ rows: [] }) };
  const brief = async (a) => (await buildModeBProfessionalBrief(pool, { assessment: a })).job_brief;
  const ceiling = await brief({ category: 'plumbing', recommended_trade: 'electrician', diy_safety: { hazards: [], factors: [{ code: 'water_near_electrical', severity: 'high' }] } });
  assert.equal(ceiling.trade, 'licensed_plumber');
  assert.deepEqual(ceiling.also_check_by, ['electrician']);
  assert.equal((await brief({ category: 'bathroom', diy_safety: { hazards: ['LIVE_ELECTRICAL'] } })).trade, 'electrician');
  assert.equal((await brief({ category: 'electrical', diy_safety: { hazards: ['ELECTRICAL_DAMAGE'] } })).trade, 'electrician');
  assert.equal((await brief({ category: 'appliances', diy_safety: { hazards: ['GAS'] } })).trade, 'licensed_gas_technician');
});

test('QA round 3: room words win — a bathroom sink is never titled Kitchen; reworded red-box lines merge', async () => {
  const { inferLocationFromDescription } = await import('../../src/app/serviceRequestFlow.ts');
  assert.equal(inferLocationFromDescription('My bathroom sink is leaking under the vanity'), 'Bathroom');
  assert.equal(inferLocationFromDescription('The sink drains slowly'), '');
  assert.equal(inferLocationFromDescription('kitchen sink clogged'), 'Kitchen');
  const { dedupeFindings } = await import('../../src/app/diy/findingsDedupe.ts');
  assert.deepEqual(dedupeFindings(['High-tension garage door spring / cable risk', 'High-tension garage door springs & lift cables']), ['High-tension garage door springs & lift cables']);
});
