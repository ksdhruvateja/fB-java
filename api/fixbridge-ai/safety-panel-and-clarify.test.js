/**
 * 1. Breaker panel wording: locating the panel to read or reset a breaker is a safe step and must
 *    not escalate to professional-only; panel trouble and panel work still must.
 * 2. Clarification: when Fixera needs more information it asks every question and shows no results.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRiskFactors, findGuardrailViolations, evaluateDiySafety } from './safety/safetyEngine.js';
import { buildClarificationResponse, clarificationQuestions } from './pipeline/orchestrator.js';

const sev = (text) => detectRiskFactors(text).mains_electrical?.severity || 'none';

const SAFE_PANEL_MENTIONS = [
  'Go to your main breaker panel and reset the tripped breaker',
  'Check the main electrical panel for a tripped breaker',
  'If the GFCI will not reset, locate the breaker panel and look for a tripped breaker',
  'Reset the breaker in the breaker panel once',
  'Turn the power off at the breaker panel',
  'Look at the electrical panel to see if a breaker is in the middle position',
  'Check the fuse box for a blown fuse',
];
for (const text of SAFE_PANEL_MENTIONS) {
  test(`safe panel step is not high risk: "${text}"`, () => {
    assert.notEqual(sev(text), 'high');
    assert.notEqual(sev(text), 'critical');
  });
}

const DANGEROUS_PANEL = [
  'The breaker panel is buzzing and warm to the touch',
  'There is a burning smell coming from the electrical panel',
  'Sparks came out of the breaker panel when I flipped a breaker',
  'Check the breaker panel, it is hot and smells burnt',
  'The breaker keeps tripping every time I run the microwave',
  'My electrical panel has rust and water inside',
  'We have knob and tube wiring in the attic',
  'The electrical panel cover is loose',
];
for (const text of DANGEROUS_PANEL) {
  test(`panel trouble is still high risk: "${text}"`, () => {
    assert.ok(['high', 'critical'].includes(sev(text)), `got ${sev(text)}`);
  });
}

test('opening the panel or replacing a breaker is still a prohibited step', () => {
  for (const step of [
    'Remove the electrical panel cover and replace the breaker',
    'Unscrew the panel cover to inspect the wiring',
  ]) {
    assert.ok(findGuardrailViolations(step).length > 0, step);
  }
});

test('hot water heater breaker is not read as an overheating panel', () => {
  assert.notEqual(sev('Reset the breaker for the hot water heater'), 'high');
});

test('GFCI reset assessment that sends the homeowner to the panel is not RED', () => {
  const assessment = {
    category: 'electrical',
    summary: 'A bathroom GFCI outlet has tripped and will not power a hair dryer.',
    visual_findings: ['GFCI outlet next to the sink; the reset button is popped out'],
    observed_evidence: ['If the GFCI does not reset, check the main breaker panel for a tripped breaker'],
    risk_factors: [{ code: 'water_near_electrical', severity: 'medium', evidence: 'Bathroom sink nearby' }],
    diy_guide_steps: [
      { title: 'Unplug devices', instruction: 'Unplug the hair dryer and anything else on the outlet.' },
      { title: 'Reset the GFCI', instruction: 'Press RESET firmly until it clicks.' },
      { title: 'Check the panel', instruction: 'If it will not reset, go to your main breaker panel and reset the tripped breaker once.' },
    ],
  };
  const r = evaluateDiySafety(assessment, {
    description: 'Bathroom GFCI outlet tripped and will not power my hair dryer',
    serviceCategory: 'electrical',
  });
  assert.notEqual(r.diy_risk_level, "red", JSON.stringify(r.diy_risk_reason_codes));
});

test('panel wording only in the model\'s own steps does not make a GFCI reset RED (live regression)', () => {
  const r = evaluateDiySafety({
    category: 'electrical',
    summary: 'The bathroom GFCI outlet has tripped and is failing to provide power to the hair dryer.',
    likely_causes: ['Tripped upstream circuit breaker in the main electrical panel'],
    diy_steps: ['Press the GFCI reset button', 'Check circuit breaker panel if GFCI won\'t click'],
    diy_guide_steps: [{ title: 'Check Main Breaker Panel', instruction: 'Look for a breaker in the middle position.' }],
  }, { description: 'GFCI outlet in the bathroom tripped and will not power the hair dryer', serviceCategory: 'electrical' });
  assert.notEqual(r.diy_risk_level, 'red', JSON.stringify(r.diy_risk_reason_codes));
});

test('a model step that opens the panel is still removed and escalated', () => {
  const r = evaluateDiySafety({
    category: 'electrical',
    summary: 'The bathroom GFCI outlet has tripped.',
    diy_guide_steps: [{ title: 'Replace breaker', instruction: 'Remove the electrical panel cover and replace the breaker.' }],
  }, { description: 'GFCI outlet tripped', serviceCategory: 'electrical' });
  assert.equal(r.diy_risk_level, 'red');
});

test('a gutter or downspout outlet is not an electrical outlet', () => {
  for (const t of ['Clear the downspout outlet of leaves', 'Check the gutter outlet is not blocked', 'Flush the outlet of the downspout']) {
    assert.equal(detectRiskFactors(t).mains_electrical, undefined, t);
  }
  assert.equal(sev('The outlet in the bathroom is dead'), 'medium');
});

test('FX-01-D: drain cleaner already in a clogged sink blocks DIY drain work', () => {
  const plumb = (description, extra = {}) => evaluateDiySafety({ category: 'plumbing', summary: 'Slow sink.', ...extra }, { description, serviceCategory: 'plumbing' }).diy_risk_level;
  assert.equal(plumb('Bathroom sink drains slowly and I already poured chemical drain cleaner in it, now the water is sitting there'), 'red');
  assert.equal(plumb('I used Drano yesterday and the tub is still clogged'), 'red');
  assert.equal(plumb('Sink is clogged', { summary: 'Sink is clogged with standing water containing chemical drain cleaner.' }), 'red');
  // A plain clog, or a step that only says "avoid chemical drain cleaners", stays DIY.
  assert.notEqual(plumb('Bathroom sink drains slowly, no chemicals used', { diy_guide_steps: [{ title: 'Avoid chemical drain cleaners for this clog' }] }), 'red');
});

test('FX-08: float-switch / joist words only in the model steps do not make a thermostat check RED', () => {
  const r = evaluateDiySafety({
    category: 'hvac',
    summary: 'Gas furnace will not start and the thermostat screen is blank.',
    diy_guide_steps: [
      { title: 'Replace thermostat batteries', instruction: 'Swap the AA batteries.' },
      { title: 'Check the water safety float switch', instruction: 'Look whether the condensate float switch has tripped.' },
      { title: 'Check furnace switch', instruction: 'The service switch is usually on a joist near the furnace.' },
    ],
  }, { description: 'Heating will not start. Gas furnace, no gas smell, no CO alarm, thermostat screen is blank.', serviceCategory: 'hvac_and_heating_cooling' });
  assert.notEqual(r.diy_risk_level, 'red', JSON.stringify(r.diy_risk_reason_codes));
});

test('FX-08: a model "high" rating whose own evidence says low risk is treated as medium', async () => {
  const { normalizeAiRiskFactors } = await import('./safety/safetyEngine.js');
  const [f] = normalizeAiRiskFactors([{ code: 'mains_electrical', severity: 'high', evidence: 'Checking switches and breakers carries low risk.' }]);
  assert.equal(f.severity, 'medium');
  const [g] = normalizeAiRiskFactors([{ code: 'mains_electrical', severity: 'high', evidence: 'Exposed live wires behind the outlet.' }]);
  assert.equal(g.severity, 'high');
});

test('water touching wiring described by the homeowner is still RED', () => {
  const r = evaluateDiySafety({ category: 'hvac', summary: 'Water around the air handler.' }, {
    description: 'Water around the indoor air handler is touching the wiring and the electrical box',
    serviceCategory: 'hvac_and_heating_cooling',
  });
  assert.equal(r.diy_risk_level, 'red');
});

test('a buzzing hot panel described by the homeowner is still RED', () => {
  const r = evaluateDiySafety({ category: 'electrical', summary: 'Panel issue.' }, {
    description: 'My breaker panel is buzzing loudly and feels hot',
    serviceCategory: 'electrical',
  });
  assert.equal(r.diy_risk_level, "red");
});

// ---- clarification: ask everything first, show nothing else ----

const evaluated = {
  category: 'plumbing',
  summary: 'Possible leak under the sink.',
  likely_causes: ['Loose slip nut'],
  tools_required: ['Wrench'],
  materials_needed: ['Plumber tape'],
  preparation_steps: ['Clear the cabinet'],
  completion_checks: ['No drips'],
  follow_up_maintenance: ['Check monthly'],
  diy_difficulty: 'easy',
  diy_guide_steps: [{ title: 'Tighten', instruction: 'Tighten the nut' }],
  recommended_fix: { approach: 'diy', summary: 'Tighten the slip nut.', why: 'It is loose.' },
  immediate_safety_steps: ['Turn off the water under the sink'],
  questions_needed: ['Where exactly is the water coming from?', 'Is the drip constant?', 'How old is the faucet?', 'Is the cabinet floor soft?', 'Does it leak only when the tap runs?', 'Is there a smell?', 'Have you tried tightening anything?'],
  needs_confirmation: ['Is the drip constant?', 'Is the water hot or cold?'],
  diy_safety: { level: 'green' },
};

test('clarification response withholds every result until answered', () => {
  const r = buildClarificationResponse(evaluated, { reasons: ['low_confidence'] });
  assert.equal(r.assessment_stage, 'needs_more_info');
  assert.equal(r.safe_diy_allowed, false);
  for (const k of ['likely_causes', 'tools_required', 'materials_needed', 'preparation_steps', 'completion_checks', 'follow_up_maintenance', 'diy_steps', 'diy_guide_steps']) {
    assert.deepEqual(r[k], [], k);
  }
  assert.equal(r.diy_difficulty, 'blocked');
  assert.equal(r.recommended_fix.approach, 'needs_more_info');
  assert.equal(r.recommended_fix.summary, '');
  // Safety copy is never withheld.
  assert.deepEqual(r.immediate_safety_steps, ['Turn off the water under the sink']);
});

test('clarification asks ALL questions (no cap), merged and de-duplicated', () => {
  const qs = clarificationQuestions(evaluated, {});
  assert.equal(qs.length, 8);
  assert.equal(qs.filter((q) => q === 'Is the drip constant?').length, 1);
  assert.ok(qs.includes('Is the water hot or cold?'));
  assert.equal(buildClarificationResponse(evaluated, {}).questions_needed.length, 8);
});

test('the same question asked twice in different words is shown once; different questions stay', async () => {
  const { isSameQuestion } = await import('./pipeline/orchestrator.js');
  const qs = clarificationQuestions({
    questions_needed: ['Is the breaker for the washer tripped?', 'How old is the water heater?'],
    needs_confirmation: ['Whether the washer breaker is tripped.', 'Is water leaking from the heater?'],
  }, {});
  assert.deepEqual(qs, ['Is the breaker for the washer tripped?', 'How old is the water heater?', 'Is water leaking from the heater?']);
  assert.equal(isSameQuestion('Does the motor hum?', 'Does the lid switch click?'), false);
});

test('clarification never returns an empty question list', () => {
  const qs = clarificationQuestions({ questions_needed: [], needs_confirmation: [] }, { reasons: ['photos_unusable', 'low_confidence'] });
  assert.ok(qs.length >= 3);
});
