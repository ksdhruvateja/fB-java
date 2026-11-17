/**
 * Live Vertex AI smoke test for the Fixera Gemini provider.
 *   npm run smoke:vertex
 * Reads .env. Checks: config → text JSON → vision (1px image) → embedding → full assessment graph.
 * Prints no secrets. Exit code 1 if any required check fails.
 */
import {
  getGeminiBackend,
  getGeminiChatModel,
  getGeminiEmbeddingModel,
  getVertexAuthMode,
  getVertexLocation,
  getVertexProject,
  isGeminiReady,
  embedText,
  assessRepair,
  EMBEDDING_DIM,
} from '../api/fixbridge-ai/index.js';
import { createCompletion } from '../api/fixbridge-ai/providers/gemini.js';

process.env.FIXERA_DEBUG_PROVIDER_ERRORS = 'true';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p4sAAAAASUVORK5CYII=';
let failed = false;
const line = (ok, label, detail = '') => {
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
};

console.log('\nFixera · Vertex AI smoke test\n');
console.log(`backend   ${getGeminiBackend()}`);
console.log(`auth      ${getVertexAuthMode() || 'none'}`);
console.log(`project   ${getVertexProject() || '(not set)'}`);
console.log(`location  ${getVertexLocation()}`);
console.log(`model     ${getGeminiChatModel()}`);
console.log(`embedding ${getGeminiEmbeddingModel()}\n`);

if (getGeminiBackend() !== 'vertex') {
  line(false, 'Vertex mode', 'set GOOGLE_GENAI_USE_VERTEXAI=true in .env');
  process.exit(1);
}
line(isGeminiReady(), 'credentials + project configured', isGeminiReady() ? '' : 'see the Vertex section in .env.example');
if (!isGeminiReady()) process.exit(1);

const text = await createCompletion({
  messages: [{ role: 'user', content: 'Reply with exactly {"ok":true}' }],
  temperature: 0, maxTokens: 64, responseFormat: { type: 'json_object' }, timeoutMs: 20000,
});
line(text.ok, 'text JSON generation', text.ok ? `${text.model} in ${text.latencyMs}ms` : `${text.code} (404 = model not in this region/project; 403 = API disabled or missing role)`);

const vision = await createCompletion({
  messages: [{ role: 'user', content: [{ type: 'text', text: 'What color is this pixel? One word.' }, { type: 'image_url', image_url: { url: PNG } }] }],
  temperature: 0, maxTokens: 32, timeoutMs: 20000,
});
line(vision.ok, 'vision (image input)', vision.ok ? vision.text.trim().slice(0, 40) : vision.code);

const vec = await embedText('Water heater pilot light keeps going out', { taskType: 'RETRIEVAL_QUERY' });
line(Array.isArray(vec) && vec.length === EMBEDDING_DIM, `embedding (${EMBEDDING_DIM} dims)`, vec ? '' : 'check GEMINI_EMBEDDING_MODEL is available on Vertex in this location');

if (text.ok && vision.ok) {
  const res = await assessRepair({ category: 'plumbing', description: 'Kitchen faucet drips from the spout when turned off.' });
  line(Boolean(res.assessment), 'full assessment graph', res.assessment
    ? `${res.assessment.output_mode} · risk ${res.assessment.diy_risk_level} · ${res.graphTrace.join(' → ')}`
    : res.code);
}

console.log(failed ? '\nSome checks failed.\n' : '\nVertex AI is connected.\n');
process.exit(failed ? 1 : 0);
