import { geminiAdapter, getGeminiChatModel } from '../../fixbridge-ai/providers/gemini.js';

export const GEMINI_MODEL = getGeminiChatModel();
export const isConfigured = () => geminiAdapter.isConfigured();
export const createCompletion = (...args) => geminiAdapter.createCompletion(...args);
export const analyze = (...args) => geminiAdapter.analyze(...args);
export const healthCheck = () => geminiAdapter.healthCheck();
export const geminiProvider = geminiAdapter;
export default geminiAdapter;
