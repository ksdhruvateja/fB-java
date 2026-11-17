/**
 * FixBridge DIY Safety Engine — delegates to the 9-phase safety engine in api/fixbridge-ai.
 */
export {
  MAX_CLARIFICATION_ROUNDS,
  EVIDENCE_CONFIDENCE_FLOOR,
  RISK_FACTORS,
  DIY_RISK_REASON_CODES,
  preScreenHazard,
  evaluateDiySafety,
  classifyDiyRiskLevel,
  classifyDiyRisk,
  detectActiveHazards,
  detectRiskFactors,
  findGuardrailViolations,
  enforceGuardrailsOnText,
  detectPromptInjection,
  detectUserDiyStopRequest,
  normalizeAiRiskFactors,
  confidenceBand,
  isEmergencyHazard,
  emergencyBannerCopy,
  guidancePolicyForRisk,
  redSafetyReply,
  yellowStopReply,
  safetySystemPrompt,
  stripDangerousGuidanceFromAssessment,
} from './fixbridge-ai/safety/safetyEngine.js';
