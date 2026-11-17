/**
 * Fixa Anthropic (Claude) Connection Adapter
 * Supports switching via FIXERA_AI_PROVIDER=anthropic or automatic failover.
 * Reads API keys & model dynamically from process.env so runtime changes take effect immediately.
 */
import { randomUUID } from 'node:crypto';

const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
const ANTHROPIC_VERSION = '2023-06-01';

function readRawKey() {
  return String(process.env.ANTHROPIC_API_KEY || '').trim();
}

function readAnthropicModel() {
  return String(process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6').trim();
}

function readTimeoutMs(override) {
  if (Number(override) > 0) return Number(override);
  return Number(process.env.ANTHROPIC_TIMEOUT_MS || process.env.AI_FETCH_TIMEOUT_MS || 35000);
}

function isConfigured() {
  const key = readRawKey();
  return Boolean(key && key !== 'YOUR_ANTHROPIC_API_KEY');
}

function readAnthropicKey() {
  return isConfigured() ? readRawKey() : '';
}

function getHeaders(requestId) {
  return {
    'x-api-key': readAnthropicKey(),
    'anthropic-version': ANTHROPIC_VERSION,
    'content-type': 'application/json',
    accept: 'application/json',
    'x-client-request-id': requestId,
  };
}

function normalizeText(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map((item) => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      if (item.type === 'text') return String(item.text || '');
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeImage(image) {
  if (!image) return null;
  const imageUrl = image.type === 'image_url' ? image.image_url?.url : null;
  const dataUrlMatch = typeof imageUrl === 'string'
    ? imageUrl.match(/^data:([^;,]+);base64,(.+)$/i)
    : null;
  const mime = String(dataUrlMatch?.[1] || image.mime || image.mimeType || image.contentType || '').trim().toLowerCase();
  let data = dataUrlMatch?.[2] || image.data || image.base64 || image.content || null;
  if (typeof data !== 'string') return null;
  if (data.includes(',')) {
    const parts = data.split(',');
    if (parts?.[0]?.toLowerCase().includes('base64')) data = parts.slice(1).join(',');
  }
  if (!data) return null;
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
  if (!allowedTypes.has(mime)) return null;
  return { type: 'image', source: { type: 'base64', media_type: mime, data } };
}

function normalizeMessages(messages = []) {
  return messages.map((message) => {
    const role = message?.role === 'assistant' ? 'assistant' : 'user';
    const content = message?.content;
    if (typeof content === 'string') return { role, content };
    if (!Array.isArray(content)) return { role, content: normalizeText(content) };
    const blocks = [];
    for (const item of content) {
      if (!item) continue;
      if (typeof item === 'string') { blocks.push({ type: 'text', text: item }); continue; }
      if (item.type === 'text') { blocks.push({ type: 'text', text: String(item.text || '') }); continue; }
      if (item.type === 'image' || item.type === 'image_url' || item.mime || item.mimeType || item.base64 || item.data) {
        const image = normalizeImage(item);
        if (image) blocks.push(image);
      }
    }
    return { role, content: blocks.length > 0 ? blocks : '' };
  });
}

function extractSystem(messages, system) {
  if (system) return String(system);
  return messages
    .filter((message) => message?.role === 'system')
    .map((message) => normalizeText(message?.content))
    .filter(Boolean)
    .join('\n\n');
}

function removeSystemMessages(messages) {
  return messages.filter((message) => message?.role !== 'system');
}

function convertResponseFormat(responseFormat) {
  if (!responseFormat) return '';
  if (responseFormat.type === 'json_object') return '\n\nReturn ONLY valid JSON. Do not use markdown fences.';
  return '';
}

async function createCompletion({ messages = [], system, temperature = 0.2, maxTokens = 4096, responseFormat, signal, timeoutMs } = {}) {
  const requestId = randomUUID();
  const model = readAnthropicModel();
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), readTimeoutMs(timeoutMs));
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    if (!isConfigured()) throw new Error('PROVIDER_NOT_CONFIGURED');

    const extractedSystem = extractSystem(messages, system);
    const userMessages = removeSystemMessages(messages);
    const normalizedMessages = normalizeMessages(userMessages);
    const finalSystem = `${extractedSystem || ''}${convertResponseFormat(responseFormat)}`.trim();

    const body = {
      model,
      max_tokens: Math.max(256, Number(maxTokens || 4096)),
      temperature: Number(temperature ?? 0.2),
      messages: normalizedMessages,
      ...(finalSystem ? { system: finalSystem } : {}),
    };

    const response = await fetch(`${ANTHROPIC_BASE_URL}/messages`, {
      method: 'POST',
      headers: getHeaders(requestId),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let payload;
    try {
      payload = rawText ? JSON.parse(rawText) : {};
    } catch {
      payload = { raw: rawText };
    }

    if (!response.ok) throw new Error(`PROVIDER_HTTP_${response.status}`);
    if (rawText.includes('credit balance is too low')) throw new Error('PROVIDER_BILLING_EXHAUSTED');

    const text = normalizeText(payload?.content);
    if (!text.trim()) throw new Error('EMPTY_RESPONSE_BODY');

    return {
      ok: true,
      provider: 'anthropic',
      model: payload?.model || model,
      status: response.status,
      code: 'ok',
      text,
      message: { role: 'assistant', content: text },
      usage: payload?.usage || null,
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const isTimeout = error?.name === 'AbortError';
    const status = Number(error?.message?.match(/PROVIDER_HTTP_(\d+)/)?.[1]) || null;
    return {
      ok: false,
      provider: 'anthropic',
      model,
      status,
      code: isTimeout
        ? 'provider_timeout'
        : error?.message === 'PROVIDER_NOT_CONFIGURED'
          ? 'provider_not_configured'
          : error?.message === 'PROVIDER_BILLING_EXHAUSTED'
            ? 'provider_billing_exhausted'
            : status
              ? `provider_http_${status}`
              : 'provider_exception',
      error: true,
      usage: null,
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function healthCheck() {
  return {
    ok: isConfigured(),
    provider: 'anthropic',
    model: readAnthropicModel(),
    code: isConfigured() ? 'configured' : 'not_connected',
  };
}

async function analyze({ messages = [], temperature = 0.2, maxTokens = 4096, json = false, signal, timeoutMs } = {}) {
  return createCompletion({
    timeoutMs,
    messages,
    temperature,
    maxTokens,
    signal,
    responseFormat: json ? { type: 'json_object' } : undefined,
  });
}

const ANTHROPIC_MODEL = readAnthropicModel();

const anthropicProvider = {
  id: 'anthropic',
  provider: 'anthropic',
  name: 'Anthropic Claude',
  get model() {
    return readAnthropicModel();
  },
  get models() {
    return [readAnthropicModel()];
  },
  supportsVision: true,
  supportsStructuredOutput: true,
  isConfigured,
  analyze,
  createCompletion,
  complete: createCompletion,
  healthCheck,
};

export {
  ANTHROPIC_MODEL,
  isConfigured,
  analyze,
  createCompletion,
  healthCheck,
  anthropicProvider,
  readAnthropicKey,
};
export default anthropicProvider;
