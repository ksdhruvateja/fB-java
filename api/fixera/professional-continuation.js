/**
 * "Continue as a professional" (test manual variants E and F, platform test SYS-08).
 *
 * A hazard or professional-only result never unlocks homeowner DIY. A professional may continue
 * past it only when ALL of these are true, checked on the server on every request:
 *   1. signed in as a contractor (a checkbox saying "I am a professional" is not enough)
 *   2. FixBridge has verified them (compliance_status = 'approved')
 *   3. they are the contractor assigned to this case
 *   4. their trade matches the case (an electrician cannot continue a gas or plumbing case)
 *   5. they confirmed the controls the hazard needs (scope, PPE, isolation, scene clearance)
 * Then only the professional scope is shown — warnings stay visible and the decision is logged.
 */
import { tradeFamily } from '../fixbridge-ai/pipeline/orchestrator.js';

const ELECTRICAL_CODES = /MAINS_ELECTRICAL|WATER_NEAR_ELECTRICAL|ELECTRIC/i;
const SCENE_CODES = /GAS|CARBON_MONOXIDE|CO_ALARM|FIRE|SMOKE|EMERGENCY|STRUCTURAL|COLLAPSE|SEWAGE|FLOOD/i;

export const CONTROL_LABELS = {
  scope_confirmed: 'I will work only within the professional scope shown for this case.',
  ppe_confirmed: 'I have the PPE this work requires.',
  isolation_confirmed: 'The circuit/supply is isolated and verified de-energized (tested, not assumed).',
  scene_cleared: 'Emergency responders or the utility have cleared the scene for work.',
};

/** Hazard codes recorded on an assessment (rules, AI factors and a reported new hazard). */
export function caseHazardCodes(assessment = {}) {
  const codes = [
    ...(assessment.diy_risk_reason_codes || []),
    ...(assessment.diy_safety?.hazards || []),
    ...(assessment.diy_safety?.reason_codes || []),
    ...((assessment.diy_safety?.factors || []).map((f) => f?.code)),
    ...(assessment.hazard_reported?.reasonCodes || []),
  ];
  return [...new Set(codes.filter(Boolean).map((c) => String(c).toUpperCase()))];
}

/** Controls a professional must confirm before the scope is shown. */
export function requiredControls(assessment = {}) {
  const codes = caseHazardCodes(assessment).join(' ');
  const required = ['scope_confirmed', 'ppe_confirmed'];
  if (ELECTRICAL_CODES.test(codes)) required.push('isolation_confirmed');
  if (SCENE_CODES.test(codes) || assessment.output_mode === 'emergency' || assessment.hazard_reported?.emergency) required.push('scene_cleared');
  return required;
}

/**
 * Pure decision. `user` = { id, role, trade, compliance_status }; `job` = { assigned_contractor_user_id,
 * category }; `controls` = { scope_confirmed: true, ... } from the request.
 */
export function evaluateProfessionalContinuation({ user, job, assessment = {}, controls = {} }) {
  const deny = (code, message, extra = {}) => ({ allowed: false, code, message, ...extra });
  if (!user || user.role !== 'contractor') {
    return deny('PROFESSIONAL_ROLE_REQUIRED', 'Only a FixBridge professional assigned to this case can continue past this warning. You can still request a professional.');
  }
  if (String(user.compliance_status || '').toLowerCase() !== 'approved') {
    return deny('PROFESSIONAL_NOT_VERIFIED', 'Your FixBridge verification (license, insurance and ID) is not approved yet, so restricted repair guidance stays locked.');
  }
  if (!job || Number(job.assigned_contractor_user_id) !== Number(user.id)) {
    return deny('NOT_ASSIGNED_TO_CASE', 'You are not the professional assigned to this case.');
  }
  const proTrade = tradeFamily(user.trade || '');
  const caseTrade = tradeFamily(job.category || '');
  // Hazardous trades need the matching trade; a general handyman cannot continue an electrical case.
  const licensedTrades = new Set(['electrical', 'plumbing', 'hvac', 'appliances']);
  if (caseTrade && proTrade !== caseTrade && (proTrade || licensedTrades.has(caseTrade))) {
    return deny('TRADE_MISMATCH', `This case needs a ${caseTrade} professional; your verified trade is ${proTrade || user.trade || 'not set'}.`);
  }
  const required = requiredControls(assessment);
  const missing = required.filter((c) => controls?.[c] !== true);
  if (missing.length) {
    return deny('CONTROLS_REQUIRED', 'Confirm the required site controls before the professional scope is shown.', {
      required: required.map((key) => ({ key, label: CONTROL_LABELS[key], confirmed: controls?.[key] === true })),
    });
  }
  const brief = assessment.mode_b_professional || assessment.professional_brief || null;
  return {
    allowed: true,
    code: 'PROFESSIONAL_CONTINUATION_ALLOWED',
    scope: {
      summary: assessment.summary || null,
      job_brief: brief?.job_brief || brief || null,
      hazards: caseHazardCodes(assessment),
      // Warnings stay visible to the professional; nothing here unlocks homeowner DIY.
      warnings: [...(assessment.immediate_safety_steps || []), ...(assessment.do_not_attempt || [])].slice(0, 20),
      // Work the homeowner guardrails removed is exactly the professional's scope to assess.
      removed_homeowner_steps: (assessment.diy_safety?.removed_steps || []).map((s) => s.step).slice(0, 10),
      hold_points: [
        'Re-check the hazard on arrival; if it is worse than reported, stop and escalate.',
        ...(required.includes('isolation_confirmed') ? ['Verify absence of voltage with a tested meter before touching conductors.'] : []),
        ...(required.includes('scene_cleared') ? ['Do not start until responders/utility clearance is recorded on the case.'] : []),
        'Never bypass interlocks, safety switches or protective devices.',
      ],
    },
    controls: required,
  };
}
