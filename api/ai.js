/**
 * FixBridge AI entry point — replaced legacy monolithic engine with api/fixbridge-ai/.
 */
import * as ai from './fixbridge-ai/index.js';

export const {
  FIXERA_PROMPT_VERSION,
  FIXERA_MAX_PHOTOS,
  FIXA_UNAVAILABLE,
  STRUCTURED_PROMPT,
  SUMMARY_PROMPT,
  DETAIL_PROMPT,
  PROMPT,
  computeDiyPartsCostEstimate,
  parseStructuredAssessment,
  parseAssessment,
  evaluateRepairAssessment,
  evaluateAssessmentEvidence,
  applyDiySafetyRules,
  analyzeRepair,
  analyzeRepairStructured,
  chatWithCustomer,
  extractPropertyDocumentFields,
  resolveAiProvider,
  isAiConfigured,
  getAiStatus,
} = ai;

export function isGeminiConfigured() {
  return ai.isAiConfigured();
}

export function getGeminiApiKey() {
  return ai.readGeminiApiKey();
}

export function getGcpProjectId() {
  return (process.env.GCP_PROJECT_ID?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || process.env.VITE_GCP_PROJECT_ID?.trim() || '');
}

export function getGcpLocation() {
  return (process.env.GCP_LOCATION?.trim() || process.env.VITE_GCP_LOCATION?.trim() || 'us-central1');
}

export async function analyzeWithAi(input = {}) {
  return ai.analyzeRepair(input);
}

export async function chatWithAi(input = {}) {
  return ai.chatWithCustomer(input);
}

export default {
  analyzeRepair,
  analyzeRepairStructured,
  chatWithCustomer,
  extractPropertyDocumentFields,
  analyzeWithAi,
  chatWithAi,
  resolveAiProvider,
  isAiConfigured,
  isGeminiConfigured,
  getAiStatus,
  getGeminiApiKey,
  getGcpProjectId,
  getGcpLocation,
  parseAssessment,
  parseStructuredAssessment,
  applyDiySafetyRules,
  STRUCTURED_PROMPT,
  SUMMARY_PROMPT,
  DETAIL_PROMPT,
  PROMPT,
};
