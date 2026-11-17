/**
 * Fixa OpenAI Provider Connection Adapter
 * Supports switching via FIXERA_AI_PROVIDER=openai or automatic failover.
 * Reads API keys & model dynamically from process.env so runtime changes take effect immediately.
 */
import { randomUUID } from 'node:crypto';

const OPENAI_BASE_URL = 'https://api.openai.com/v1';

function readRawKey() {
  return String(process.env.OPENAI_API_KEY || '').trim();
}

function readOpenAiModel() {
  return String(process.env.OPENAI_MODEL || 'gpt-4.1-mini').trim();
}

function readTimeoutMs(override) {
  if (Number(override) > 0) return Number(override);
  return Number(process.env.OPENAI_TIMEOUT_MS || process.env.AI_FETCH_TIMEOUT_MS || 35000);
}

function isConfigured() {
  const key = readRawKey();
  return Boolean(key && key !== 'YOUR_OPENAI_API_KEY');
}

function normalizeContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      if (item.type === 'text') return String(item.text || '');
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeMessages(messages = []) {
  return messages.map((message) => ({
    role: ['system', 'assistant'].includes(message?.role) ? message.role : 'user',
    content:
      typeof message?.content === 'string'
        ? message.content
        : Array.isArray(message?.content)
          ? message.content
          : normalizeContent(message?.content),
  }));
}

async function createCompletion({ messages = [], temperature = 0.2, maxTokens = 4096, responseFormat, signal, timeoutMs } = {}) {
  const requestId = randomUUID();
  const model = readOpenAiModel();
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), readTimeoutMs(timeoutMs));
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const key = readRawKey();
    if (!key || key === 'YOUR_OPENAI_API_KEY') throw new Error('PROVIDER_NOT_CONFIGURED');

    const body = {
      model,
      messages: normalizeMessages(messages),
      temperature,
      max_tokens: maxTokens,
    };
    if (responseFormat) body.response_format = responseFormat;

    const response = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-client-request-id': requestId,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`PROVIDER_HTTP_${response.status}`);
    const content = payload?.choices?.[0]?.message?.content;
    const text = typeof content === 'string' ? content : normalizeContent(content);
    if (!text.trim()) throw new Error('EMPTY_RESPONSE_BODY');

    return {
      ok: true,
      provider: 'openai',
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
    return {
      ok: false,
      provider: 'openai',
      model,
      code: isTimeout
        ? 'provider_timeout'
        : error?.message === 'PROVIDER_NOT_CONFIGURED'
          ? 'provider_not_configured'
          : error?.message?.startsWith('PROVIDER_HTTP_')
            ? error.message.toLowerCase()
            : 'provider_exception',
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timeout);
  }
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

async function healthCheck() {
  return {
    ok: isConfigured(),
    provider: 'openai',
    model: readOpenAiModel(),
    code: isConfigured() ? 'configured' : 'not_connected',
  };
}

const OPENAI_MODEL = readOpenAiModel();

const openaiProvider = {
  id: 'openai',
  provider: 'openai',
  name: 'OpenAI',
  get model() {
    return readOpenAiModel();
  },
  get models() {
    return [readOpenAiModel()];
  },
  supportsVision: true,
  supportsStructuredOutput: true,
  isConfigured,
  analyze,
  createCompletion,
  complete: createCompletion,
  healthCheck,
};

export { OPENAI_MODEL, isConfigured, analyze, createCompletion, healthCheck, openaiProvider };
export default openaiProvider;
