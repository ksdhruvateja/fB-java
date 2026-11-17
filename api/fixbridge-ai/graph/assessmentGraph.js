/**
 * FixBridge AI (Fixera) — LangGraph assessment worker graph.
 *
 * Mirrors the Architecture Guide §8.2 node map one-to-one. Every node is a plain function of
 * state; every safety edge is plain code (never chosen by an LLM). LLMs run only in
 * label_ocr and diagnose (the DIY plan is produced by the same diagnose call and then
 * re-checked deterministically in guard_plan).
 *
 *   START → load_context → label_ocr → hybrid_retrieve → diagnose → validate_schema
 *     validate_schema ─ invalid ─────────────────────────────────────────────→ END (5.9 controlled failure)
 *     validate_schema ─ ok → safety_engine                       (6.3–6.4, runs BEFORE evidence)
 *     safety_engine   ─ RED / Pro-Only ───────────────→ red_response
 *     safety_engine   ─ not RED → evidence_gate                  (6.7, confidence ≥ 0.6)
 *     evidence_gate   ─ insufficient, round < 2 → clarify → END  (CL.1–CL.5)
 *     evidence_gate   ─ insufficient, round ≥ 2 ──────→ red_response   (CL.6)
 *     evidence_gate   ─ GREEN  → build_diy_plan                  (6.9)
 *     evidence_gate   ─ YELLOW → yellow_confirm → build_diy_plan (6.10–6.13, steps locked)
 *     build_diy_plan → guard_plan                                (7.1–7.2 re-check)
 *     guard_plan      ─ ok → END (Mode A)
 *     guard_plan      ─ nothing safe/valid left ──────→ red_response
 *     red_response → build_pro_brief → END                       (6.5–6.6, 7.6–7.8 Mode B)
 *
 * The instant pre-AI hazard screen (2.3) runs in the API request, outside this graph; its
 * result is passed in and can only make the outcome stricter. save_snapshot (8.1) is the
 * idempotent persistence in managed-routes, which also owns pricing.
 */

import { randomUUID } from 'node:crypto';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { extractEquipmentLabelOcr } from '../ocr/labelExtractor.js';
import { hybridSearchKnowledge, filterRelevantPassages } from '../rag/hybridSearch.js';
import { buildModeBProfessionalBrief, alignAssessmentWithBrief } from '../pipeline/proMatcher.js';
import { MAX_CLARIFICATION_ROUNDS, preScreenHazard } from '../safety/safetyEngine.js';
import { getLangSmithStatus, traceSpan } from '../observability/langsmith.js';

// Runtime-only store keyed by invocation UUID so non-serializable Pool handles
// and raw base64 photos never enter serialized LangGraph checkpoints or trace metadata.
const RUNTIME_CONTEXTS = new Map();

// Used only when a run carries no runtimeKey: LangGraph Studio invokes the compiled graph directly.
let DEFAULT_RUNTIME_CONTEXT = {};
export function setDefaultRuntimeContext(ctx = {}) {
  DEFAULT_RUNTIME_CONTEXT = ctx || {};
}

function readRuntimeContext(config) {
  const key = config?.configurable?.runtimeKey;
  return (key && RUNTIME_CONTEXTS.get(key)) || DEFAULT_RUNTIME_CONTEXT;
}

export const GRAPH_NODES = [
  'load_context',
  'label_ocr',
  'hybrid_retrieve',
  'diagnose',
  'validate_schema',
  'safety_engine',
  'evidence_gate',
  'clarify',
  'yellow_confirm',
  'build_diy_plan',
  'guard_plan',
  'red_response',
  'build_pro_brief',
];


/** Architecture Guide phase for each node — shown as metadata on the node's LangSmith run. */
const NODE_PHASES = {
  "load_context": {
    "phase": "3",
    "guide_steps": "3.1–3.5 (+2.3 pre-screen result)",
    "phase_name": "Context preparation"
  },
  "label_ocr": {
    "phase": "3",
    "guide_steps": "3.2",
    "phase_name": "Context preparation · label OCR"
  },
  "hybrid_retrieve": {
    "phase": "4",
    "guide_steps": "4.1–4.6",
    "phase_name": "Hybrid RAG retrieval"
  },
  "diagnose": {
    "phase": "5",
    "guide_steps": "5.1–5.9",
    "phase_name": "AI orchestration & diagnosis"
  },
  "validate_schema": {
    "phase": "6",
    "guide_steps": "6.1–6.2",
    "phase_name": "Validation"
  },
  "safety_engine": {
    "phase": "6",
    "guide_steps": "6.3–6.4",
    "phase_name": "Deterministic safety engine"
  },
  "evidence_gate": {
    "phase": "6",
    "guide_steps": "6.7",
    "phase_name": "Evidence gate"
  },
  "clarify": {
    "phase": "6",
    "guide_steps": "CL.1–CL.5",
    "phase_name": "Clarification loop"
  },
  "yellow_confirm": {
    "phase": "6",
    "guide_steps": "6.10–6.13",
    "phase_name": "YELLOW confirmation lock"
  },
  "red_response": {
    "phase": "6",
    "guide_steps": "6.5–6.6",
    "phase_name": "RED response"
  },
  "build_diy_plan": {
    "phase": "7",
    "guide_steps": "7.1–7.5",
    "phase_name": "Mode A · DIY plan & parts cost"
  },
  "guard_plan": {
    "phase": "7",
    "guide_steps": "7.1–7.2",
    "phase_name": "Mode A · plan safety re-check"
  },
  "build_pro_brief": {
    "phase": "7",
    "guide_steps": "7.6–7.8",
    "phase_name": "Mode B · professional brief"
  }
};
const nodePhase = (key) => ({ metadata: NODE_PHASES[key] || {} });

/**
 * Node names as they appear in LangSmith: "<phase>.<order> · <what it does>", so the trace tree
 * reads top-to-bottom in Architecture Guide order. Internal keys (GRAPH_NODES, executionTrace)
 * stay unchanged; only the visible LangGraph node name uses these labels.
 * LangGraph forbids ':' and '|' in node names, so neither is used here.
 */
const N = {
  load_context: 'Phase 3.1 · Load context (property, history, pre-screen)',
  label_ocr: 'Phase 3.2 · Read model label (OCR)',
  hybrid_retrieve: 'Phase 4 · Knowledge search (RAG)',
  diagnose: 'Phase 5 · AI diagnosis (Gemini)',
  validate_schema: 'Phase 6.1 · Validate AI output',
  safety_engine: 'Phase 6.2 · Safety engine (GREEN-YELLOW-RED)',
  evidence_gate: 'Phase 6.3 · Evidence gate',
  clarify: 'Phase 6.4 · Ask clarifying questions',
  yellow_confirm: 'Phase 6.5 · YELLOW confirmation lock',
  red_response: 'Phase 6.6 · RED safety response',
  build_diy_plan: 'Phase 7.1 · Mode A · Build DIY plan',
  guard_plan: 'Phase 7.2 · Mode A · Re-check plan safety',
  build_pro_brief: 'Phase 7.6 · Mode B · Professional brief',
};
export const GRAPH_NODE_LABELS = { ...N };

export const AssessmentGraphState = Annotation.Root({
  task: Annotation(),
  category: Annotation(),
  title: Annotation(),
  description: Annotation(),
  zip: Annotation(),
  city: Annotation(),
  state: Annotation(),
  cityStateZip: Annotation(),
  jobId: Annotation(),
  homeownerId: Annotation(),
  propertyId: Annotation(),
  locationContext: Annotation(),
  clarificationRound: Annotation(),
  imageCount: Annotation(),
  preScreen: Annotation(),
  ocrExtracted: Annotation(),
  ragItems: Annotation(),
  ragReferences: Annotation(),
  combinedLocationContext: Annotation(),
  aiResult: Annotation(), // provider/model/latency/attempts metadata (no assessment body)
  diagnosis: Annotation(), // pre-safety Assessment v2 from the model
  diagnosisDescription: Annotation(),
  sentImageCount: Annotation(),
  safety: Annotation(), // post-safety-engine assessment
  evidence: Annotation(),
  gateOutcome: Annotation(), // pass | clarify | limit
  redReason: Annotation(), // safety | clarification_limit | guard_plan
  evaluation: Annotation(),
  assessment: Annotation(), // final, displayable assessment
  routeMode: Annotation(),
  executionTrace: Annotation({
    reducer: (prev, next) => [...(Array.isArray(prev) ? prev : []), ...(Array.isArray(next) ? next : [next])],
    default: () => [],
  }),
});

/** Maps a final assessment to its Mode (kept for callers that route on a stored assessment). */
export function routeAfterSafety(state) {
  if (!state?.assessment) return 'failed';
  const mode = state.assessment.output_mode;
  if (mode === 'clarification') return 'clarification';
  if (mode === 'pro_brief' || mode === 'emergency' || state.assessment.diy_risk_level === 'red') {
    return 'mode_b_pro';
  }
  return 'mode_a_diy';
}

export function getAssessmentGraphDescriptor() {
  return {
    framework: '@langchain/langgraph',
    graphName: 'fixbridge_assessment_graph',
    nodes: [...GRAPH_NODES],
    routes: ['clarification', 'mode_a_diy', 'mode_b_pro', 'failed'],
    maxClarificationRounds: MAX_CLARIFICATION_ROUNDS,
    langsmith: getLangSmithStatus(),
  };
}

function decorate(state, assessment, knowledgeRefs = []) {
  return {
    ...assessment,
    ocr_extracted: state.ocrExtracted || null,
    pre_screen: state.preScreen || null,
    knowledge_references: [
      ...(Array.isArray(knowledgeRefs) ? knowledgeRefs : []),
      ...(state.ragReferences || []),
    ].slice(0, 10),
    ...(state.preScreen?.banner ? { emergency_banner: state.preScreen.banner } : {}),
  };
}

/** The pre-screen can only make the outcome stricter: a RED pre-screen forces RED here too. */
function mergePreScreen(evaluated, preScreen, stripDiyGuidance) {
  if (!preScreen || preScreen.level !== 'red' || evaluated?.diy_risk_level === 'red') return evaluated;
  const s = evaluated.diy_safety || {};
  return {
    ...stripDiyGuidance(evaluated),
    diy_risk_level: 'red',
    immediate_safety_steps: preScreen.immediateSafetySteps?.length ? preScreen.immediateSafetySteps : evaluated.immediate_safety_steps,
    do_not_attempt: preScreen.doNotAttempt?.length ? preScreen.doNotAttempt : evaluated.do_not_attempt,
    diy_safety: {
      ...s,
      level: 'red',
      decision: preScreen.emergency ? 'emergency' : 'professional_only',
      requires_confirmation: false,
      reason_codes: [...new Set([...(s.reason_codes || []), ...(preScreen.reasonCodes || []).map((c) => String(c).toUpperCase())])],
      reasons: [...new Set([...(s.reasons || []), ...(preScreen.reasons || [])])],
      call_emergency_services: Boolean(preScreen.emergency),
    },
  };
}

/**
 * Builds and compiles the graph. Phase handlers are injected to avoid a circular import
 * with pipeline/orchestrator.js.
 */
export function createAssessmentGraph(handlers) {
  const {
    diagnoseRepair,
    runSafetyEngine,
    runEvidenceGate,
    buildRedResponse,
    buildClarificationResponse,
    buildClarificationLimitResponse,
    applyYellowLock,
    buildModeAPlan,
    guardDiyPlan,
    stripDiyGuidance,
  } = handlers;

  // LangGraph already records every node as its own LangSmith run (with the state in/out), so nodes
  // are not wrapped again — that produced a doubled tree. Real sub-steps inside a node (the knowledge
  // search, each LLM call) still add their own child runs.
  const span = (_name, fn) => (state, config) => fn(state, config);

  // 3.1–3.5 Context packet. Passport/history are loaded by the caller (authorization lives
  // there); this node attaches the API-level pre-screen result.
  const loadContext = span('node.load_context', async (state) => ({
    preScreen: state.preScreen || preScreenHazard({ category: state.category, title: state.title, description: state.description }),
    executionTrace: ['load_context'],
  }), (s) => ({ runType: 'tool', tags: ['context', 'safety'], inputs: { category: s.category } }));

  // 3.2 Label OCR — non-blocking, short timeout, values stay OCR_EXTRACTED.
  const labelOcr = span('node.label_ocr', async (state, config) => {
    const { sentImages = [] } = readRuntimeContext(config);
    let ocrExtracted = state.ocrExtracted || null;
    if (!ocrExtracted && sentImages.length) {
      // 9 s was too short under load (parallel requests on Vertex): the label read timed out and
      // the brand/model never reached the knowledge search. Still non-blocking on failure.
      ocrExtracted = await extractEquipmentLabelOcr(sentImages, {
        timeoutMs: Number(process.env.FIXERA_OCR_TIMEOUT_MS) || 15000,
      }).catch(() => null);
    }
    return { ocrExtracted, executionTrace: ['label_ocr'] };
  }, (s) => ({ runType: 'tool', tags: ['ocr'], inputs: { imageCount: s.imageCount, hasCachedOcr: Boolean(s.ocrExtracted) } }));

  // 4.1–4.6 Hybrid retrieval (pgvector + FTS + exact model boost, RRF).
  const hybridRetrieve = span('node.hybrid_retrieve', async (state, config) => {
    const { pool } = readRuntimeContext(config);
    const ocr = state.ocrExtracted || null;
    let ragResult = { items: [], references: [] };
    if (pool) {
      const searchInput = {
        category: state.category,
        query: [state.title, state.description, ocr?.rawText].filter(Boolean).join(' '),
        brand: ocr?.brand || '',
        modelNumbers: [
          ...(ocr?.modelNumber ? [ocr.modelNumber] : []),
          ...(ocr?.errorCodes || []),
        ],
      };
      // Retriever run: LangSmith lists the exact manual passages handed to the model.
      ragResult = await traceSpan('Vector + keyword search (pgvector + full-text)', async () => {
        const found = await hybridSearchKnowledge(pool, searchInput).catch(async (err) => {
          // The assessment continues without manual passages, but the failure is counted and alerted on.
          const { recordRagError } = await import('../observability/ragHealth.js');
          recordRagError('search', err);
          return { items: [], references: [], passages: [] };
        });
        // Keep only passages about the same equipment and problem (look-alike words are dropped).
        const r = await traceSpan('Relevance check (same equipment?)', () => filterRelevantPassages(found, {
          query: [state.title, state.description].filter(Boolean).join(' '),
          category: state.category,
        }), { runType: 'chain', tags: ['rag', 'relevance'], inputs: { candidates: (found.passages || []).length } });
        return {
          ...r,
          documents: (r.passages || []).map((p) => ({
            page_content: String(p.content || '').slice(0, 2000),
            type: 'Document',
            metadata: { title: p.title, page: p.pageNumber ?? null, signals: p.signals || [], cosine: p.cosine ?? null, score: p.rrfScore ?? null },
          })),
        };
      }, { runType: 'retriever', tags: ['pgvector', 'fts'], inputs: searchInput });
    }

    const ocrBlock = ocr
      ? `Equipment Rating-Plate OCR (OCR_EXTRACTED, verify visually): ${[
          ocr.brand ? `Brand ${ocr.brand}` : null,
          ocr.modelNumber ? `Model ${ocr.modelNumber}` : null,
          ocr.serialNumber ? `Serial ${ocr.serialNumber}` : null,
          ocr.errorCodes?.length ? `Error codes: ${ocr.errorCodes.join(', ')}` : null,
        ].filter(Boolean).join(', ')}`
      : '';
    const ragBlock = ragResult.items.length
      ? `Retrieved Repair Manuals & Citations:\n${ragResult.items.map((item) => `- ${item}`).join('\n')}`
      : '';

    return {
      ragItems: ragResult.items,
      ragReferences: ragResult.references,
      combinedLocationContext: [state.locationContext, ocrBlock, ragBlock].filter(Boolean).join('\n\n'),
      executionTrace: ['hybrid_retrieve'],
    };
  }, (s) => ({ runType: 'retriever', tags: ['pgvector', 'fts'], inputs: { category: s.category, hasOcr: Boolean(s.ocrExtracted) } }));

  // 5.1–5.9 Vision diagnosis with config-driven failover (never downgrades to text-only).
  const diagnose = span('node.diagnose', async (state, config) => {
    const ctx = readRuntimeContext(config);
    // From Studio there is no caller-built input, so build it from the graph state.
    const rawInput = ctx.rawInput || {
      task: state.task || 'repair_assessment',
      category: state.category || '',
      title: state.title || '',
      description: state.description || '',
      clarificationRound: Number(state.clarificationRound || 0),
    };
    let diag;
    try {
      diag = await diagnoseRepair({ ...rawInput, locationContext: state.combinedLocationContext });
    } catch (err) {
      diag = { assessment: null, source: 'error', error: err?.message || 'Assessment failed.', providerCode: err?.code || 'provider_exception' };
    }
    const { assessment, description, imageCount, ...meta } = diag || {};
    return {
      aiResult: meta,
      diagnosis: assessment || null,
      diagnosisDescription: description || state.description,
      sentImageCount: Number(imageCount ?? state.imageCount) || 0,
      executionTrace: ['diagnose'],
    };
  }, (s) => ({ runType: 'chain', tags: ['model'], inputs: { category: s.category, clarificationRound: s.clarificationRound, imageCount: s.imageCount } }));

  // 6.1–6.2 Schema validation (parse + one retry happen inside diagnose's provider attempt).
  const validateSchema = span('node.validate_schema', async (state) => {
    const ok = Boolean(state.diagnosis && typeof state.diagnosis === 'object' && state.diagnosis.summary);
    return {
      evaluation: ok ? { ok: true, schemaValid: true, issues: [] } : { ok: false, schemaValid: false, issues: ['missing_assessment'] },
      routeMode: ok ? null : 'failed',
      executionTrace: ['validate_schema'],
    };
  }, () => ({ runType: 'tool', tags: ['validation'] }));

  // 6.3–6.4 Deterministic safety engine — runs FIRST; the homeowner-selected service governs policy.
  const safetyEngine = span('node.safety_engine', async (state) => {
    const evaluated = runSafetyEngine(state.diagnosis, {
      description: state.diagnosisDescription,
      serviceCategory: state.category,
    });
    return {
      safety: mergePreScreen(evaluated, state.preScreen, stripDiyGuidance),
      executionTrace: ['safety_engine'],
    };
  }, (s) => ({ runType: 'tool', tags: ['safety'], inputs: { category: s.category } }));

  // 6.7 Evidence gate (non-RED only).
  const evidenceGate = span('node.evidence_gate', async (state) => {
    const gate = runEvidenceGate(state.diagnosis, {
      imageCount: state.sentImageCount,
      clarificationRound: state.clarificationRound,
    });
    return { evidence: gate.evidence, gateOutcome: gate.outcome, executionTrace: ['evidence_gate'] };
  }, (s) => ({ runType: 'tool', tags: ['evidence'], inputs: { round: s.clarificationRound } }));

  // CL.1–CL.5: withhold steps, ask targeted questions, keep any hazard warning visible.
  const clarify = span('node.clarify', async (state, config) => {
    const { knowledgeRefs = [] } = readRuntimeContext(config);
    return {
      assessment: decorate(state, { ...buildClarificationResponse(state.safety, state.evidence), graph_route: 'clarification' }, knowledgeRefs),
      routeMode: 'clarification',
      executionTrace: ['clarify'],
    };
  }, (s) => ({ runType: 'chain', tags: ['clarification'], inputs: { round: s.clarificationRound } }));

  // 6.10–6.13 YELLOW: lock steps behind a warning + recorded acknowledgement.
  const yellowConfirm = span('node.yellow_confirm', async (state) => ({
    safety: applyYellowLock(state.safety),
    executionTrace: ['yellow_confirm'],
  }), () => ({ runType: 'tool', tags: ['safety', 'yellow'] }));

  // 7.1–7.5 Mode A plan + parts cost.
  const buildDiyPlan = span('node.build_diy_plan', async (state) => ({
    assessment: buildModeAPlan(state.safety, state.evidence),
    executionTrace: ['build_diy_plan'],
  }), (s) => ({ runType: 'chain', tags: ['mode-a'], inputs: { riskLevel: s.safety?.diy_risk_level } }));

  // 7.1–7.2 Re-run the deterministic check on the generated plan.
  const guardPlan = span('node.guard_plan', async (state, config) => {
    const { knowledgeRefs = [] } = readRuntimeContext(config);
    const guarded = guardDiyPlan(state.assessment, { description: state.diagnosisDescription, serviceCategory: state.category });
    if (!guarded.ok) {
      return {
        assessment: guarded.assessment,
        redReason: 'guard_plan',
        evaluation: { ...(state.evaluation || {}), guardPlan: guarded.reason, issues: guarded.validationIssues || [] },
        executionTrace: ['guard_plan'],
      };
    }
    const a = guarded.assessment;
    return {
      assessment: decorate(state, {
        ...a,
        graph_route: 'mode_a_diy',
        mode_a_diy: {
          safe_diy_allowed: a.safe_diy_allowed,
          requires_confirmation: Boolean(a.diy_safety?.requires_confirmation),
          diy_difficulty: a.diy_difficulty,
          estimated_time: a.estimated_time,
          tools_required: a.tools_required,
          materials_needed: a.materials_needed,
          diy_parts_cost_estimate: a.diy_parts_cost_estimate,
          diy_guide_steps: a.diy_guide_steps,
          stop_conditions: a.stop_conditions,
          completion_checks: a.completion_checks,
        },
      }, knowledgeRefs),
      routeMode: 'diy_plan',
      executionTrace: ['guard_plan'],
    };
  }, () => ({ runType: 'tool', tags: ['safety', 'mode-a'] }));

  // 6.5–6.6 RED response: reviewed safety copy; only DIY steps are blocked, flow continues.
  const redResponse = span('node.red_response', async (state) => {
    let assessment;
    let redReason = state.redReason || 'safety';
    if (redReason === 'guard_plan' && state.assessment) {
      assessment = state.assessment;
    } else if (state.gateOutcome === 'limit') {
      redReason = 'clarification_limit';
      assessment = buildClarificationLimitResponse(state.safety, state.evidence);
    } else {
      assessment = buildRedResponse(state.safety);
    }
    return { assessment, redReason, executionTrace: ['red_response'] };
  }, () => ({ runType: 'tool', tags: ['safety', 'red'] }));

  // 7.6–7.8 Mode B: job brief, labor+parts estimate, matched approved contractors. No DIY steps.
  const buildProBrief = span('node.build_pro_brief', async (state, config) => {
    const { pool = null, job = null, pricing = null, knowledgeRefs = [] } = readRuntimeContext(config);
    const a = stripDiyGuidance(state.assessment);
    const brief = await buildModeBProfessionalBrief(pool, {
      assessment: a,
      job: job || { category: state.category, description: state.description, zip: state.zip },
      ocrExtracted: state.ocrExtracted || null,
      pricing: pricing || null,
      zip: state.zip || '',
      cityStateZip: state.cityStateZip || '',
    });
    return {
      assessment: decorate(state, alignAssessmentWithBrief({ ...a, graph_route: 'mode_b_pro', red_reason: state.redReason || 'safety', mode_b_professional: brief }), knowledgeRefs),
      routeMode: a.output_mode || 'pro_brief',
      executionTrace: ['build_pro_brief'],
    };
  }, (s) => ({ runType: 'chain', tags: ['mode-b', 'contractor-match'], inputs: { category: s.category, zip: s.zip } }));

  const workflow = new StateGraph(AssessmentGraphState)
    .addNode(N.load_context, loadContext, nodePhase('load_context'))
    .addNode(N.label_ocr, labelOcr, nodePhase('label_ocr'))
    .addNode(N.hybrid_retrieve, hybridRetrieve, nodePhase('hybrid_retrieve'))
    .addNode(N.diagnose, diagnose, nodePhase('diagnose'))
    .addNode(N.validate_schema, validateSchema, nodePhase('validate_schema'))
    .addNode(N.safety_engine, safetyEngine, nodePhase('safety_engine'))
    .addNode(N.evidence_gate, evidenceGate, nodePhase('evidence_gate'))
    .addNode(N.clarify, clarify, nodePhase('clarify'))
    .addNode(N.yellow_confirm, yellowConfirm, nodePhase('yellow_confirm'))
    .addNode(N.build_diy_plan, buildDiyPlan, nodePhase('build_diy_plan'))
    .addNode(N.guard_plan, guardPlan, nodePhase('guard_plan'))
    .addNode(N.red_response, redResponse, nodePhase('red_response'))
    .addNode(N.build_pro_brief, buildProBrief, nodePhase('build_pro_brief'))
    .addEdge(START, N.load_context)
    .addEdge(N.load_context, N.label_ocr)
    .addEdge(N.label_ocr, N.hybrid_retrieve)
    .addEdge(N.hybrid_retrieve, N.diagnose)
    .addEdge(N.diagnose, N.validate_schema)
    .addConditionalEdges(N.validate_schema, (s) => (s.evaluation?.ok ? 'ok' : 'failed'), {
      ok: N.safety_engine,
      failed: END,
    })
    .addConditionalEdges(N.safety_engine, (s) => (s.safety?.diy_risk_level === 'red' ? 'red' : 'continue'), {
      red: N.red_response,
      continue: N.evidence_gate,
    })
    .addConditionalEdges(N.evidence_gate, (s) => {
      if (s.gateOutcome === 'clarify') return 'clarify';
      if (s.gateOutcome === 'limit') return 'limit';
      return s.safety?.diy_risk_level === 'yellow' ? 'yellow' : 'green';
    }, {
      clarify: N.clarify,
      limit: N.red_response,
      yellow: N.yellow_confirm,
      green: N.build_diy_plan,
    })
    .addEdge(N.yellow_confirm, N.build_diy_plan)
    .addEdge(N.build_diy_plan, N.guard_plan)
    .addConditionalEdges(N.guard_plan, (s) => (s.redReason === 'guard_plan' ? 'red' : 'ok'), {
      red: N.red_response,
      ok: END,
    })
    .addEdge(N.red_response, N.build_pro_brief)
    .addEdge(N.clarify, END)
    .addEdge(N.build_pro_brief, END);

  const compiled = workflow.compile({ name: 'fixbridge_assessment_graph' });

  const runner = async function runAssessmentGraph({
    pool = null,
    rawInput = {},
    sentImages = [],
    job = null,
    pricing = null,
    knowledgeRefs = [],
  } = {}) {
    const initialState = {
      task: String(rawInput.task || 'repair_assessment'),
      category: String(rawInput.category || ''),
      title: String(job?.title || rawInput.title || ''),
      description: String(rawInput.description || ''),
      zip: String(rawInput.zip || job?.zip || ''),
      city: String(rawInput.city || ''),
      state: String(rawInput.state || ''),
      cityStateZip: String(rawInput.cityStateZip || job?.city_state_zip || ''),
      jobId: rawInput.jobId || job?.id || null,
      homeownerId: rawInput.homeownerId || null,
      propertyId: rawInput.propertyId || null,
      locationContext: String(rawInput.locationContext || ''),
      clarificationRound: Number(rawInput.clarificationRound ?? job?.clarification_round ?? 0),
      imageCount: sentImages.length,
      preScreen: rawInput.preScreen || null,
      ocrExtracted: rawInput.ocrExtracted || null,
      ragItems: [],
      ragReferences: [],
      combinedLocationContext: String(rawInput.locationContext || ''),
      aiResult: null,
      diagnosis: null,
      diagnosisDescription: null,
      sentImageCount: 0,
      safety: null,
      evidence: null,
      gateOutcome: null,
      redReason: null,
      evaluation: null,
      assessment: null,
      routeMode: null,
      executionTrace: [],
    };

    const runtimeKey = randomUUID();
    RUNTIME_CONTEXTS.set(runtimeKey, { pool, sentImages, job, pricing, knowledgeRefs, rawInput });

    const meta = {
      jobId: initialState.jobId,
      propertyId: initialState.propertyId,
      clarificationRound: initialState.clarificationRound,
      imageCount: initialState.imageCount,
    };

    const run = async () => {
      try {
        return await compiled.invoke(initialState, {
          configurable: { runtimeKey, thread_id: initialState.jobId ? String(initialState.jobId) : runtimeKey },
          runName: "Phases 3–7 · Fixera AI assessment graph",
          tags: ['fixbridge-ai', 'langgraph', initialState.task, initialState.category || 'general'],
          metadata: meta,
        });
      } finally {
        RUNTIME_CONTEXTS.delete(runtimeKey);
      }
    };

    // compiled.invoke(…) is the root LangSmith run (named via runName, tagged via config).
    return run();
  };
  // The compiled LangGraph, for drawing the diagram and for LangGraph Studio.
  runner.graph = compiled;
  return runner;
}
