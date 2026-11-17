import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SERVICE_POLICIES,
  SPECIALIST_GROUPS,
  MAX_CLARIFICATION_ROUNDS,
  EVIDENCE_CONFIDENCE_FLOOR,
  normalizePolicyKey,
  getServicePolicy,
  preScreenHazard,
  evaluateDiySafety,
  applyDiySafetyRules,
  analyzeRepairStructured,
  matchContractorsForAssessment,
  buildModeBProfessionalBrief,
  chunkManualPages,
  resolveAiProvider,
  getAiStatus,
  listFixaProviders,
  assessRepair,
  getFixaAdminProviders,
  getAssessmentGraphDescriptor,
  isLangSmithEnabled,
  getLangSmithStatus,
  sanitizeTracePayload,
} from './index.js';

function baseSafePlumbingAssessment(overrides = {}) {
  return {
    category: 'plumbing',
    summary: 'Worn kitchen faucet aerator washer causing minor drip at spout.',
    urgency: 'low',
    confidence: 0.88,
    recommended_trade: 'plumber',
    professional_required: false,
    safe_diy_allowed: true,
    diy_safety_rationale: 'Unscrewing a spout aerator does not involve pressurized plumbing behind the wall.',
    recommended_fix: {
      summary: 'Shut off under-sink angle stops and replace the faucet aerator washer.',
      approach: 'diy_possible',
      confidence: 0.88,
      rationale: 'Clear photo of dripping faucet spout aerator.',
    },
    do_not_attempt: ['Do not force seized chrome threads with unpadded pipe pliers.'],
    risk_factors: [],
    photo_assessment: {
      photo_count: 1,
      usable_photo_count: 1,
      evidence_sufficient: true,
      issues: [],
      photo_requests: [],
      why: 'Faucet aerator spout is clearly visible.',
    },
    immediate_safety_steps: ['Close the hot and cold angle stops beneath the sink before unscrewing the aerator.'],
    visual_findings: ['Minerally crusted spout aerator dripping slowly.'],
    observed_evidence: ['Slow drip from spout tip when handle is off'],
    likely_causes: ['Hard-water buildup or compressed rubber aerator washer'],
    needs_confirmation: [],
    estimated_time: '20 minutes',
    preparation_steps: ['Place a towel in the sink basin so small washers do not go down the drain.'],
    completion_checks: ['Open the faucet slowly and check that water flows cleanly with no side spray.'],
    estimated_labor_hours_min: 1,
    estimated_labor_hours_max: 1,
    complexity: 'low',
    service_type: 'minor_fixture',
    service_subcategory: 'Faucet aerator',
    problem_classification: 'Minor plumbing fixture wear',
    questions_needed: [],
    diy_difficulty: 'easy',
    tools_required: [{ name: 'Adjustable wrench with cloth wrap', required: true, reason: 'Loosen tight aerator collar' }],
    materials_needed: [{ name: 'Faucet aerator washer kit', required: true, reason: 'Replace brittle seal', estimated_cost_low_usd: 5, estimated_cost_high_usd: 12 }],
    diy_steps: ['Cover the drain, wrap a cloth around the aerator, twist counter-clockwise, swap washer, and reinstall.'],
    diy_guide_steps: [
      {
        step_number: 1,
        title: 'Remove and inspect aerator',
        goal: 'Expose the worn rubber washer safely.',
        instruction: 'Place a towel over the sink drain, turn off the under-sink valves, and unscrew the aerator counter-clockwise.',
        explanation: 'Towel protects the finish and catches small parts.',
        tools: ['Cloth'],
        materials: ['Replacement washer'],
        safety_note: 'Stop if the brass spout body begins twisting instead of the collar.',
        what_to_look_for: 'Cracked rubber washer or scale debris.',
        expected_result: 'Aerator threads off smoothly by hand.',
        failure_signs: 'Spout body shifts or screeches.',
        if_not: 'Stop and hire a plumber.',
        when_to_stop: 'If metal threads resist after gentle hand pressure.',
        image_needed: false,
        image_prompt: '',
      },
    ],
    stop_conditions: ['Stop if spout base twists at the deck.'],
    ...overrides,
  };
}

test('Canonical 27-service policy table, aliases, and runtime kill switches', () => {
  assert.equal(Object.keys(SERVICE_POLICIES).length, 27);
  assert.equal(Object.keys(SPECIALIST_GROUPS).length, 6);
  assert.equal(normalizePolicyKey('Landscaping & Yard'), 'landscaping');

  const baseKeys = Object.keys(SERVICE_POLICIES);
  const proCountDefault = baseKeys.filter((k) => SERVICE_POLICIES[k].diyPolicy === 'pro_only').length;
  // siding, concrete, snow removal, pest control. Landscaping and cleaning allow simple owner
  // checks (test manual FX-24 small mold patch, FX-26 sprinkler) and became restricted DIY.
  assert.equal(proCountDefault, 4);

  const prevRoofGarage = process.env.FIXERA_ROOFING_GARAGE_PRO_ONLY;
  const prevKillAll = process.env.FIXERA_KILL_SWITCH_ALL_PRO;
  try {
    delete process.env.FIXERA_KILL_SWITCH_ALL_PRO;
    process.env.FIXERA_ROOFING_GARAGE_PRO_ONLY = 'true';
    assert.equal(getServicePolicy('Roofing & Gutters').diyPolicy, 'pro_only');
    assert.equal(getServicePolicy('Garage & Garage Doors').diyPolicy, 'pro_only');

    delete process.env.FIXERA_ROOFING_GARAGE_PRO_ONLY;
    assert.equal(getServicePolicy('Roofing & Gutters').diyPolicy, 'restricted_diy');
    assert.equal(getServicePolicy('Garage & Garage Doors').diyPolicy, 'restricted_diy');

    process.env.FIXERA_KILL_SWITCH_ALL_PRO = 'true';
    const killed = getServicePolicy('Plumbing');
    assert.equal(killed.diyPolicy, 'pro_only');
    assert.equal(killed.killSwitchApplied, true);
  } finally {
    if (prevRoofGarage === undefined) delete process.env.FIXERA_ROOFING_GARAGE_PRO_ONLY;
    else process.env.FIXERA_ROOFING_GARAGE_PRO_ONLY = prevRoofGarage;
    if (prevKillAll === undefined) delete process.env.FIXERA_KILL_SWITCH_ALL_PRO;
    else process.env.FIXERA_KILL_SWITCH_ALL_PRO = prevKillAll;
  }
});

test('Phase 2.3 preScreenHazard flags gas leaks immediately and ignores negated phrasing', () => {
  const emergency = preScreenHazard({
    category: 'HVAC & Heating/Cooling',
    title: 'Basement furnace issue',
    description: 'Strong rotten-egg smell and hissing near the gas line by the furnace',
  });
  assert.equal(emergency.flagged, true);
  assert.equal(emergency.level, 'red');
  assert.equal(emergency.emergency, true);
  assert.ok(emergency.reasonCodes.includes('GAS'));
  assert.ok(emergency.immediateSafetySteps.length > 0);
  assert.ok(emergency.banner && /emergency/i.test(emergency.banner.title) && /gas|emergency/i.test(emergency.banner.body));

  const negated = preScreenHazard({
    category: 'Plumbing',
    title: 'Loose faucet handle',
    description: 'No gas smell or sparking, just a loose cold handle in the bathroom.',
  });
  assert.equal(negated.flagged, false);
  assert.equal(negated.level, 'green');
  assert.equal(negated.emergency, false);

  const proService = preScreenHazard({
    category: 'Pest Control',
    title: 'Ants in the pantry',
    description: 'Need a seasonal pest treatment.',
  });
  assert.equal(proService.flagged, true);
  assert.equal(proService.level, 'red');
  assert.equal(proService.emergency, false);
  assert.equal(proService.servicePolicy, 'pro_only');
  assert.ok(proService.reasonCodes.includes('SERVICE_PRO_ONLY'));
});

test('Garage torsion spring repair is deterministically forced RED with reviewed guidance', () => {
  const springCase = baseSafePlumbingAssessment({
    category: 'garage_and_garage_doors',
    summary: 'Overhead garage door torsion spring snapped above the door header.',
    diy_steps: ['Use winding bars to unwind the torsion spring shaft and remove the broken coil.'],
    diy_guide_steps: [
      {
        step_number: 1,
        title: 'Release torsion spring tension',
        instruction: 'Insert torsion winding bars into the cone and unwind carefully.',
      },
    ],
  });

  const evaluated = evaluateDiySafety(springCase, {
    description: 'Snapped garage door torsion spring with frayed lift cable.',
  });

  assert.equal(evaluated.diy_risk_level, 'red');
  assert.equal(evaluated.safe_diy_allowed, false);
  assert.equal(evaluated.professional_required, true);
  assert.equal(evaluated.diy_steps.length, 0);
  assert.equal(evaluated.diy_guide_steps.length, 0);
  assert.ok(evaluated.diy_safety.reason_codes.some((c) => c.includes('GARAGE_SPRING')));
  assert.ok(evaluated.immediate_safety_steps.some((s) => /garage door/i.test(s)));
  assert.ok(evaluated.do_not_attempt.some((s) => /torsion springs|extension springs|lift cables/i.test(s)));
});

test('Evidence gate (<0.6 confidence) enforces 2-round clarification cap and escalates to Mode B', () => {
  assert.equal(EVIDENCE_CONFIDENCE_FLOOR, 0.6);
  assert.equal(MAX_CLARIFICATION_ROUNDS, 2);

  const unclear = baseSafePlumbingAssessment({
    confidence: 0.45,
    recommended_fix: { summary: 'Upload photo of valve', approach: 'needs_more_info', confidence: 0.45, rationale: 'Photo missing' },
    photo_assessment: {
      photo_count: 0,
      usable_photo_count: 0,
      evidence_sufficient: false,
      issues: ['no_photo'],
      photo_requests: ['Clear photo of the leak source'],
      why: 'No image attached.',
    },
    questions_needed: ['Where exactly is the water dripping from?'],
  });

  const round0 = applyDiySafetyRules(unclear, 'Sink drips sometimes', { imageCount: 0, clarificationRound: 0 });
  assert.equal(round0.output_mode, 'clarification');
  assert.equal(round0.assessment_stage, 'needs_more_info');
  assert.equal(round0.diy_steps.length, 0);
  assert.equal(round0.safe_diy_allowed, false);

  const round1 = applyDiySafetyRules(unclear, 'Still blurry photo', { imageCount: 1, clarificationRound: 1 });
  assert.equal(round1.output_mode, 'clarification');
  assert.equal(round1.assessment_stage, 'needs_more_info');

  const round2 = applyDiySafetyRules(unclear, 'Third dark blurry photo', { imageCount: 1, clarificationRound: 2 });
  assert.equal(round2.output_mode, 'pro_brief');
  assert.equal(round2.diy_risk_level, 'red');
  assert.equal(round2.safe_diy_allowed, false);
  assert.equal(round2.professional_required, true);
  assert.equal(round2.evidence_check.limit_reached, true);
  assert.equal(round2.diy_safety.clarification_limit_reached, true);

  const clearGreen = applyDiySafetyRules(baseSafePlumbingAssessment(), 'Drip at faucet tip aerator', { imageCount: 1, clarificationRound: 0 });
  assert.equal(clearGreen.output_mode, 'diy_plan');
  assert.equal(clearGreen.assessment_stage, 'complete');
  assert.equal(clearGreen.diy_risk_level, 'green');
  assert.ok(clearGreen.diy_parts_cost_estimate && clearGreen.diy_parts_cost_estimate.high === 12);
});

test('analyzeRepairStructured preserves recommended_fix, do_not_attempt, and service_type', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevProvider = process.env.AI_PROVIDER;
  const origFetch = globalThis.fetch;

  const modelPayload = {
    category: 'plumbing',
    summary: 'P-trap slip nut washer under kitchen sink is worn and weeping during drainage.',
    urgency: 'low',
    confidence: 0.89,
    recommended_trade: 'plumber',
    professional_required: false,
    safe_diy_allowed: true,
    diy_safety_rationale: 'Low-pressure drain trap assembly under kitchen basin.',
    recommended_fix: {
      summary: 'Loosen slip nut, inspect and replace 1.5-inch beveled slip-joint washer, hand-tighten.',
      approach: 'diy',
      confidence: 0.89,
      rationale: 'Visible moisture bead directly under PVC slip nut.',
    },
    do_not_attempt: ['Do not use pipe wrenches on thin chrome/PVC trap nuts or apply permanent epoxy.'],
    service_type: 'minor_plumbing',
    photo_assessment: {
      photo_count: 1,
      usable_photo_count: 1,
      evidence_sufficient: true,
      issues: [],
      photo_requests: [],
      why: 'Under-sink PVC trap nut visible.',
    },
    diy_difficulty: 'easy',
    diy_steps: ['Place bucket beneath P-trap, unscrew slip nut by hand, replace beveled washer, tighten snug.'],
  };

  try {
    process.env.AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'test-key-123';
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        responseId: 'resp-fix-1',
        candidates: [{ content: { parts: [{ text: JSON.stringify(modelPayload) }] } }],
      }),
    });

    const result = await analyzeRepairStructured({
      category: 'plumbing',
      description: 'Slow drip from under-sink white PVC slip nut when water drains',
    });

    assert.ok(result.assessment);
    assert.equal(result.assessment.service_type, 'minor_plumbing');
    assert.deepEqual(result.assessment.do_not_attempt, ['Do not use pipe wrenches on thin chrome/PVC trap nuts or apply permanent epoxy.']);
    assert.equal(result.assessment.recommended_fix.approach, 'diy');
    assert.match(result.assessment.recommended_fix.summary, /slip nut/i);
  } finally {
    globalThis.fetch = origFetch;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
  }
});

test('Mode B contractor matching filters approved contractors by trade/ZIP and builds brief', async () => {
  const mockPool = {
    async query() {
      return {
        rows: [
          {
            id: 101,
            role: 'contractor',
            name: 'Alice Sparks',
            company_name: 'SparkPro Electric LLC',
            trade: 'Electrical',
            compliance_status: 'approved',
            service_zips: ['78701', '78702'],
            dispatch_eligible: true,
            is_blocked: false,
          },
          {
            id: 102,
            role: 'contractor',
            name: 'Suspended Dan',
            company_name: 'Dan Electric',
            trade: 'Electrical',
            compliance_status: 'suspended',
            service_zips: ['78701'],
            dispatch_eligible: true,
            is_blocked: false,
          },
          {
            id: 104,
            role: 'contractor',
            name: 'Not Eligible Ned',
            company_name: 'Ned Electric',
            trade: 'Electrical',
            compliance_status: 'pending',
            service_zips: ['78701'],
            dispatch_eligible: false,
            is_blocked: false,
          },
          {
            id: 103,
            role: 'contractor',
            name: 'Bob Pipes',
            company_name: 'Pipes R Us',
            trade: 'Plumbing',
            compliance_status: 'approved',
            service_zips: ['78701'],
            dispatch_eligible: true,
            is_blocked: false,
          },
        ],
      };
    },
  };

  const matched = await matchContractorsForAssessment(mockPool, { category: 'Electrical', zip: '78701' });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, 101);
  assert.equal(matched[0].name, 'SparkPro Electric LLC');

  const brief = await buildModeBProfessionalBrief(mockPool, {
    assessment: {
      category: 'electrical',
      summary: 'Warm buzzing main electrical breaker panel.',
      recommended_trade: 'electrician',
      urgency: 'high',
      observed_evidence: ['Scorched odor near main breaker'],
      diy_safety: { clarification_limit_reached: false },
    },
    job: { category: 'Electrical', zip: '78701' },
    ocrExtracted: { brand: 'Square D', modelNumber: 'QO140M200PC' },
    pricing: { customer_retail_estimate_low: 250, customer_retail_estimate_high: 480 },
    zip: '78701',
  });

  assert.equal(brief.professional_required, true);
  assert.equal(brief.job_brief.trade, 'electrician');
  assert.equal(brief.job_brief.equipment_context.brand, 'Square D');
  assert.equal(brief.estimated_cost_range.low, 250);
  assert.equal(brief.estimated_cost_range.high, 480);
  assert.equal(brief.matched_contractors.length, 1);
  assert.equal(brief.matched_contractors[0].id, 101);
});

test('Track 0 chunkManualPages preserves page numbers and extracts equipment model hints', () => {
  const page1 = `Rheem ProTerra Heat Pump Water Heater Service Manual. Error code E04 indicates thermistor open circuit on Model XE50T10H45U0. Disconnect 240V breaker before service. ${'Inspect upper element continuity and terminal block torque specs. '.repeat(20)}`;
  const page2 = 'Page 2 troubleshooting table: A005 compressor overload reset procedure and condensate float switch verification.';

  const chunks = chunkManualPages(
    [
      { pageNumber: 1, text: page1 },
      { pageNumber: 2, text: page2 },
    ],
    { chunkChars: 400, overlapChars: 60, brand: 'Rheem' }
  );

  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].pageNumber, 1);
  assert.equal(chunks[0].brand, 'Rheem');
  assert.equal(chunks[0].modelNumber, 'XE50T10H45U0');
  const lastChunk = chunks[chunks.length - 1];
  assert.equal(lastChunk.pageNumber, 2);
  assert.equal(lastChunk.modelNumber, 'A005');
});

test('All extra providers remain intact and switchable via env while defaulting to Gemini', () => {
  const keys = [
    'FIXERA_AI_PROVIDER',
    'AI_PRIMARY_PROVIDER',
    'AI_PROVIDER',
    'GEMINI_API_KEY',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'OPENROUTER_API_KEY',
    'EXPLABS_API_KEY',
  ];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

  try {
    delete process.env.FIXERA_AI_PROVIDER;
    delete process.env.AI_PRIMARY_PROVIDER;
    delete process.env.AI_PROVIDER;
    process.env.GEMINI_API_KEY = 'gem-test';
    process.env.ANTHROPIC_API_KEY = 'ant-test';
    process.env.OPENAI_API_KEY = 'oai-test';
    process.env.OPENROUTER_API_KEY = 'or-test';
    process.env.EXPLABS_API_KEY = 'xpl_0123456789abcdef0123456789abcdef01234567';

    // Default active provider is Gemini, with all extra providers in fallback chain
    const defaultStatus = getAiStatus();
    assert.equal(defaultStatus.provider, 'gemini');
    assert.deepEqual(
      defaultStatus.fallbackProviders.map((f) => f.provider),
      ['openrouter', 'anthropic', 'openai', 'explabs']
    );

    const listedIds = listFixaProviders().map((p) => p.id);
    for (const expected of ['gemini', 'openrouter', 'anthropic', 'openai', 'explabs', 'fixera-engine']) {
      assert.ok(listedIds.includes(expected), `Expected provider ${expected} in registry`);
    }

    // Switching to Claude, OpenAI, OpenRouter, or ExpLabs works via env
    process.env.FIXERA_AI_PROVIDER = 'anthropic';
    assert.equal(resolveAiProvider().provider, 'anthropic');

    delete process.env.FIXERA_AI_PROVIDER;
    process.env.AI_PROVIDER = 'openai';
    assert.equal(resolveAiProvider().provider, 'openai');

    process.env.FIXERA_AI_PROVIDER = 'explabs';
    assert.equal(resolveAiProvider().provider, 'explabs');
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
});

test('LangGraph StateGraph executes conditional routes for Mode A, Clarification, and Mode B', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevProvider = process.env.FIXERA_AI_PROVIDER;
  const prevPrimary = process.env.AI_PRIMARY_PROVIDER;
  const origFetch = globalThis.fetch;

  let nextPayload = null;
  try {
    process.env.FIXERA_AI_PROVIDER = 'gemini';
    delete process.env.AI_PRIMARY_PROVIDER;
    process.env.GEMINI_API_KEY = 'test-gemini-graph-key';
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        responseId: 'graph-resp-1',
        candidates: [{ content: { parts: [{ text: JSON.stringify(nextPayload) }] } }],
      }),
    });

    // 1. Mode A: Clear safe DIY repair
    nextPayload = baseSafePlumbingAssessment();
    const modeA = await assessRepair({
      category: 'plumbing',
      description: 'Slow drip from kitchen faucet aerator washer',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p4sAAAAASUVORK5CYII=',
    });
    assert.ok(modeA.assessment);
    assert.deepEqual(modeA.graphTrace, ['load_context', 'label_ocr', 'hybrid_retrieve', 'diagnose', 'validate_schema', 'safety_engine', 'evidence_gate', 'build_diy_plan', 'guard_plan']);
    assert.equal(modeA.assessment.graph_route, 'mode_a_diy');
    assert.ok(modeA.assessment.mode_a_diy && modeA.assessment.mode_a_diy.safe_diy_allowed === true);

    // 2. Clarification route: Low confidence / missing photo evidence
    nextPayload = baseSafePlumbingAssessment({
      confidence: 0.42,
      recommended_fix: { summary: 'Upload photo of leak point', approach: 'needs_more_info', why: 'Blurry input' },
      photo_assessment: { photos_received: 0, usable_photo_count: 0, evidence_sufficient: false, issues: ['no_photo'], photo_requests: ['Clear photo of valve'] },
    });
    const clarify = await assessRepair({
      category: 'plumbing',
      description: 'Water dripping under kitchen sink somewhere',
      clarificationRound: 0,
    });
    assert.ok(clarify.assessment);
    assert.deepEqual(clarify.graphTrace, ['load_context', 'label_ocr', 'hybrid_retrieve', 'diagnose', 'validate_schema', 'safety_engine', 'evidence_gate', 'clarify']);
    assert.equal(clarify.assessment.graph_route, 'clarification');
    assert.equal(clarify.assessment.output_mode, 'clarification');

    // 3. Mode B: Active hazard triggers Pro Brief + Emergency preScreen
    nextPayload = baseSafePlumbingAssessment({
      category: 'plumbing',
      summary: 'Active gas smell reported near water heater burner assembly.',
      urgency: 'emergency',
    });
    const modeB = await assessRepair({
      category: 'plumbing',
      description: 'Strong smell of gas near water heater burner',
    });
    assert.ok(modeB.assessment);
    assert.deepEqual(modeB.graphTrace, ['load_context', 'label_ocr', 'hybrid_retrieve', 'diagnose', 'validate_schema', 'safety_engine', 'red_response', 'build_pro_brief']);
    assert.equal(modeB.assessment.graph_route, 'mode_b_pro');
    assert.equal(modeB.preScreen.flagged, true);
    assert.equal(modeB.assessment.mode_b_professional.professional_required, true);
  } finally {
    globalThis.fetch = origFetch;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevProvider === undefined) delete process.env.FIXERA_AI_PROVIDER;
    else process.env.FIXERA_AI_PROVIDER = prevProvider;
    if (prevPrimary === undefined) delete process.env.AI_PRIMARY_PROVIDER;
    else process.env.AI_PRIMARY_PROVIDER = prevPrimary;
  }
});

test('LangSmith sanitizer redacts photos/secrets and descriptor exposes graph + tracing metadata', async () => {
  const scrubbed = sanitizeTracePayload({
    description: 'Leaky valve',
    imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
    apiKey: 'secret-value-123',
    street_address: '123 Main St',
    pool: { query: () => {}, connect: () => {} },
    db: { query: () => {}, connect: () => {} },
    nested: [{ pdf: 'data:application/pdf;base64,JVBERi0xLjQK' }],
  });

  assert.equal(scrubbed.description, 'Leaky valve');
  assert.match(scrubbed.imageDataUrl, /\[REDACTED_IMAGE_DATA_URL/);
  assert.equal(scrubbed.apiKey, '[REDACTED]');
  assert.equal(scrubbed.street_address, '[REDACTED]');
  assert.equal(scrubbed.pool, '[REDACTED]');
  assert.equal(scrubbed.db, '[PostgresPool]');
  assert.match(scrubbed.nested[0].pdf, /\[REDACTED_PDF_DATA_URL/);

  const prevTracing = process.env.LANGSMITH_TRACING;
  const prevKey = process.env.LANGSMITH_API_KEY;
  const prevProject = process.env.LANGSMITH_PROJECT;
  try {
    delete process.env.LANGSMITH_TRACING;
    delete process.env.LANGSMITH_API_KEY;
    assert.equal(isLangSmithEnabled(), false);

    process.env.LANGSMITH_TRACING = 'true';
    process.env.LANGSMITH_API_KEY = 'lsv2_test_key';
    process.env.LANGSMITH_PROJECT = 'fixbridge-prod';
    assert.equal(isLangSmithEnabled(), true);
    assert.equal(getLangSmithStatus().project, 'fixbridge-prod');

    const desc = getAssessmentGraphDescriptor();
    assert.equal(desc.framework, '@langchain/langgraph');
    assert.ok(desc.nodes.includes('safety_engine') && desc.nodes.includes('guard_plan') && desc.nodes.includes('yellow_confirm'));

    const adminInfo = await getFixaAdminProviders();
    assert.equal(adminInfo.langgraph.framework, '@langchain/langgraph');
    assert.equal(adminInfo.langsmith.enabled, true);
  } finally {
    if (prevTracing === undefined) delete process.env.LANGSMITH_TRACING;
    else process.env.LANGSMITH_TRACING = prevTracing;
    if (prevKey === undefined) delete process.env.LANGSMITH_API_KEY;
    else process.env.LANGSMITH_API_KEY = prevKey;
    if (prevProject === undefined) delete process.env.LANGSMITH_PROJECT;
    else process.env.LANGSMITH_PROJECT = prevProject;
  }
});
