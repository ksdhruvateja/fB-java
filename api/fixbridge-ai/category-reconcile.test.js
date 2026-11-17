/**
 * Category reconciliation across all 27 services. The model answers with its own category list;
 * a correct answer for the selected service must NOT be flagged as a conflict (that capped
 * confidence at 0.55 and blocked DIY for ~15 services). A real cross-trade mismatch still must be.
 * Offline: the model is a stubbed fetch.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRepairStructured, SERVICE_POLICIES } from './index.js';
import { tradeFamily } from './pipeline/orchestrator.js';

// service key -> [category the model would correctly answer, homeowner description]
const CORRECT = {
  plumbing: ['plumbing', 'Kitchen faucet drips from the spout when it is off'],
  bathroom: ['plumbing', 'Bathroom sink drains slowly'],
  kitchen: ['carpentry', 'Kitchen cabinet door hinge is loose and the door sags'],
  water_damage: ['water_damage', 'Small dry water stain on drywall under a window after rain'],
  electrical: ['electrical', 'GFCI outlet in the bathroom tripped'],
  lighting: ['lighting', 'Ceiling light bulb burns out every few weeks'],
  smart_home_and_technology: ['electrical', 'Smart doorbell app says the device is offline'],
  hvac_and_heating_cooling: ['hvac', 'AC is blowing weak air and the filter is old'],
  appliances: ['appliances', 'Dishwasher leaves a puddle after a cycle'],
  carpentry: ['carpentry', 'Baseboard trim is coming loose from the wall'],
  doors_and_hardware: ['doors_windows', 'Interior door squeaks and rubs at the top'],
  locks_and_security: ['doors_windows', 'Front door deadbolt is stiff to turn'],
  drywall_and_wall_repair: ['carpentry', 'Small nail hole in the bedroom drywall'],
  flooring: ['flooring', 'Laminate plank is lifting at one edge'],
  painting: ['painting', 'Want to repaint a scuffed bedroom wall'],
  windows_and_glass: ['doors_windows', 'Window screen is torn'],
  handyman: ['carpentry', 'Need a towel bar re-mounted'],
  roofing_and_gutters: ['roofing', 'Gutter on a single-story house is clogged with leaves'],
  siding: ['structural', 'One vinyl siding panel came loose'],
  concrete_and_driveways: ['structural', 'Small crack in the driveway'],
  fences_and_gates: ['carpentry', 'Wooden gate latch does not catch'],
  garage_and_garage_doors: ['other', 'Garage door photo-eye sensor light is blinking'],
  cleaning: ['cleaning', 'Need a deep clean of the kitchen'],
  landscaping: ['landscaping', 'Lawn needs mowing and edging'],
  snow_removal: ['other', 'Driveway needs snow cleared'],
  pest_control: ['pest', 'Ants coming in along the kitchen baseboard'],
  other: ['other', 'Picture frame needs hanging'],
};

function stubModel(category) {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: JSON.stringify({
        category, summary: 'Visible, simple issue.', urgency: 'low', confidence: 0.9, recommended_trade: 'handyman',
        professional_required: false, safe_diy_allowed: true, diy_difficulty: 'easy',
        recommended_fix: { approach: 'diy', summary: 'Simple fix.', why: 'Visible.' },
        photo_assessment: { photos_received: 0, usable_photo_count: 0, evidence_sufficient: true, issues: [], photo_requests: [] },
        diy_guide_steps: [1, 2, 3, 4, 5, 6].map((n) => ({ step_number: n, title: `Step ${n}`, instruction: `Do step ${n}`, expected_result: 'ok', if_not: 'stop', when_to_stop: 'if unsure' })),
      }) }] } }],
    }),
  });
}

async function withStub(category, fn) {
  const orig = globalThis.fetch;
  const prev = { key: process.env.GEMINI_API_KEY, provider: process.env.AI_PROVIDER, vertex: process.env.GOOGLE_GENAI_USE_VERTEXAI };
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.AI_PROVIDER = 'gemini';
  delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
  stubModel(category);
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
    for (const [k, env] of [['key', 'GEMINI_API_KEY'], ['provider', 'AI_PROVIDER'], ['vertex', 'GOOGLE_GENAI_USE_VERTEXAI']]) {
      if (prev[k] === undefined) delete process.env[env];
      else process.env[env] = prev[k];
    }
  }
}

test('every one of the 27 services is covered by this test', () => {
  assert.deepEqual(Object.keys(CORRECT).sort(), Object.keys(SERVICE_POLICIES).sort());
});

for (const [service, [modelCategory, description]] of Object.entries(CORRECT)) {
  test(`${service}: a correct model category ("${modelCategory}") is not a conflict`, async () => {
    const r = await withStub(modelCategory, () => analyzeRepairStructured({ category: service, description }));
    assert.ok(r.assessment, 'assessment returned');
    assert.notEqual(r.assessment.category_conflict, true, 'flagged as a category conflict');
    assert.equal(r.assessment.confidence, 0.9, 'confidence was capped');
  });
}

const REAL_CONFLICTS = [
  ['appliances', 'electrical', 'Washing machine stopped mid cycle'],
  ['electrical', 'plumbing', 'Outlet in the hallway is dead'],
  ['plumbing', 'electrical', 'Toilet keeps running after flushing'],
  ['pest_control', 'electrical', 'Ants coming in along the kitchen baseboard'],
  ['garage_and_garage_doors', 'appliances', 'Garage door photo-eye sensor light is blinking'],
];
for (const [service, modelCategory, description] of REAL_CONFLICTS) {
  test(`${service}: model answering "${modelCategory}" (a different trade) is still flagged`, async () => {
    const r = await withStub(modelCategory, () => analyzeRepairStructured({ category: service, description }));
    assert.equal(r.assessment.category_conflict, true);
    assert.ok(r.assessment.confidence <= 0.55);
  });
}

test('tradeFamily groups service keys and model categories by trade', () => {
  assert.equal(tradeFamily('pest_control'), tradeFamily('pest'));
  assert.equal(tradeFamily('locks_and_security'), tradeFamily('doors_windows'));
  assert.equal(tradeFamily('garage_and_garage_doors'), 'exterior');
  assert.equal(tradeFamily('smart_home_and_technology'), 'electrical');
  assert.equal(tradeFamily('hvac_and_heating_cooling'), tradeFamily('heating'));
  assert.equal(tradeFamily('other'), null);
  assert.equal(tradeFamily('kitchen'), null);
  assert.notEqual(tradeFamily('appliances'), tradeFamily('electrical'));
});

test('interior vs exterior mix-up is not a conflict; hazard trade vs non-hazard trade is', async () => {
  const gate = await withStub('carpentry', () => analyzeRepairStructured({ category: 'fences_and_gates', description: 'Wooden gate latch does not catch' }));
  assert.notEqual(gate.assessment.category_conflict, true);
  const drywallAsPlumbing = await withStub('plumbing', () => analyzeRepairStructured({ category: 'drywall_and_wall_repair', description: 'Small nail hole in the bedroom drywall' }));
  assert.equal(drywallAsPlumbing.assessment.category_conflict, true);
});

test('"hair dryer" on an outlet is electrical, a clothes dryer is still an appliance', async () => {
  const hair = await withStub('electrical', () => analyzeRepairStructured({ category: 'electrical', description: 'GFCI outlet in the bathroom tripped and will not power the hair dryer' }));
  assert.notEqual(hair.assessment.category_conflict, true);
  const clothes = await withStub('electrical', () => analyzeRepairStructured({ category: 'appliances', description: 'The dryer will not start' }));
  assert.equal(clothes.assessment.category_conflict, true);
});
