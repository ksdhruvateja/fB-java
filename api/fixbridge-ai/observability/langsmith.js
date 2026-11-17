/**
 * FixBridge AI — Opt-In LangSmith Observability & Privacy Sanitizer.
 *
 * Activated strictly when LANGSMITH_TRACING=true (or LANGCHAIN_TRACING_V2=true)
 * and LANGSMITH_API_KEY (or LANGCHAIN_API_KEY) is present.
 * Never logs raw base64 photos, PDF buffers, API keys, or PostgreSQL Pool handles,
 * and never blocks or fails a homeowner repair assessment if tracing fails.
 */

import { Client } from 'langsmith';
import { traceable } from 'langsmith/traceable';

const REDACTED_KEYS = new Set([
  'apikey',
  'api_key',
  'secret',
  'password',
  'authorization',
  'token',
  'pool',
  'abortsignal',
  'signal',
  'full_address',
  'street_address',
  'contact_phone',
  'email',
]);

let cachedClient = null;
let cachedClientSignature = '';

function readLangSmithApiKey() {
  const k = String(process.env.LANGSMITH_API_KEY || process.env.LANGCHAIN_API_KEY || '').trim();
  return k && !k.startsWith('YOUR_') ? k : '';
}

export function getLangSmithProject() {
  return String(process.env.LANGSMITH_PROJECT || process.env.LANGCHAIN_PROJECT || 'fixbridge-ai').trim() || 'fixbridge-ai';
}

export function isLangSmithEnabled() {
  const flag = String(process.env.LANGSMITH_TRACING || process.env.LANGCHAIN_TRACING_V2 || '').trim().toLowerCase();
  return flag === 'true' && Boolean(readLangSmithApiKey());
}

export function getLangSmithStatus() {
  const keyPresent = Boolean(readLangSmithApiKey());
  return {
    enabled: isLangSmithEnabled(),
    configured: keyPresent,
    project: getLangSmithProject(),
    endpoint: String(process.env.LANGSMITH_ENDPOINT || process.env.LANGCHAIN_ENDPOINT || 'https://api.smith.langchain.com').trim(),
  };
}

export function sanitizeTracePayload(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'function') return '[Function]';
  if (typeof value === 'string') {
    if (/^data:image\//i.test(value)) {
      return `[REDACTED_IMAGE_DATA_URL chars=${value.length}]`;
    }
    if (/^data:application\/pdf/i.test(value)) {
      return `[REDACTED_PDF_DATA_URL chars=${value.length}]`;
    }
    if (value.length > 16000) {
      return `${value.slice(0, 16000)}... [TRUNCATED total=${value.length}]`;
    }
    return value;
  }
  if (typeof value !== 'object') return String(value);
  if (Buffer.isBuffer(value)) return `[Buffer bytes=${value.length}]`;
  if (typeof value.query === 'function' && typeof value.connect === 'function') return '[PostgresPool]';
  if (value instanceof Error) return { name: value.name, message: value.message, code: value.code || null };
  if (seen.has(value)) return '[Circular]';
  if (depth >= 6) return '[MaxDepth]';

  seen.add(value);
  if (Array.isArray(value)) {
    // Embedding vectors are noise in a trace: show their size, not 768 numbers.
    if (value.length > 32 && value.every((x) => typeof x === 'number')) return `[vector, ${value.length} numbers]`;
    return value.slice(0, 40).map((item) => sanitizeTracePayload(item, depth + 1, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = sanitizeTracePayload(v, depth + 1, seen);
    }
  }
  return out;
}

export function getLangSmithClient() {
  const apiKey = readLangSmithApiKey();
  if (!apiKey) return null;
  const apiUrl = String(process.env.LANGSMITH_ENDPOINT || process.env.LANGCHAIN_ENDPOINT || 'https://api.smith.langchain.com').trim();
  const sig = `${apiKey.slice(-6)}@${apiUrl}`;
  if (!cachedClient || cachedClientSignature !== sig) {
    cachedClient = new Client({
      apiKey,
      apiUrl,
      hideInputs: (inputs) => sanitizeTracePayload(inputs),
      hideOutputs: (outputs) => sanitizeTracePayload(outputs),
    });
    cachedClientSignature = sig;
  }
  return cachedClient;
}

/**
 * Wraps any async FixBridge AI step/node with an optional LangSmith trace span.
 * When LANGSMITH_TRACING !== 'true' or no API key is configured, runs `fn` directly with zero overhead.
 */
export async function traceSpan(name, fn, { runType = 'chain', tags = [], metadata = {}, inputs = undefined, getInvocationParams } = {}) {
  if (!isLangSmithEnabled()) {
    return fn(inputs);
  }
  const client = getLangSmithClient();
  const wrapped = traceable(
    async (arg) => fn(arg),
    {
      name,
      run_type: runType,
      project_name: getLangSmithProject(),
      client,
      tracingEnabled: true,
      tags: ['fixbridge-ai', ...tags],
      metadata: sanitizeTracePayload(metadata),
      processInputs: (raw) => sanitizeTracePayload(raw),
      processOutputs: (raw) => sanitizeTracePayload(raw),
      ...(typeof getInvocationParams === 'function' ? { getInvocationParams } : {}),
    }
  );
  return wrapped(inputs === undefined ? {} : inputs);
}

