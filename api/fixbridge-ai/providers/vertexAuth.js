/**
 * Vertex AI transport for the Gemini provider (no extra dependencies).
 *
 * Enable with GOOGLE_GENAI_USE_VERTEXAI=true (or GEMINI_BACKEND=vertex). Auth, first match wins:
 *   1. VERTEX_API_KEY                      — Vertex AI express-mode API key (no project needed)
 *   2. GOOGLE_SERVICE_ACCOUNT_JSON         — service-account key JSON inline (Railway/hosted)
 *      GOOGLE_APPLICATION_CREDENTIALS      — path to a service-account key file (local)
 *   3. VERTEX_ACCESS_TOKEN                 — short-lived token from `gcloud auth print-access-token`
 * Project/region: GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION (default "global").
 */

import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
let cachedToken = null; // { token, expiresAt, email }
let cachedServiceAccount; // undefined = not loaded yet, null = none

const env = (k) => String(process.env[k] || '').trim();

export function isVertexMode() {
  return ['1', 'true', 'yes'].includes(env('GOOGLE_GENAI_USE_VERTEXAI').toLowerCase())
    || env('GEMINI_BACKEND').toLowerCase() === 'vertex'
    || Boolean(env('GOOGLE_SERVICE_ACCOUNT_JSON') && !env('GOOGLE_SERVICE_ACCOUNT_JSON').includes('<full'))
    || Boolean(env('client_email') && env('private_key'));
}

/** VERTEX_PROJECT_ID wins so a machine-wide GOOGLE_CLOUD_PROJECT (set by other Google tools,
 *  which `node --env-file` will not override) cannot redirect Fixera to the wrong project. */
export function getVertexProject() {
  return env('VERTEX_PROJECT_ID') || env('GOOGLE_CLOUD_PROJECT') || env('GCP_PROJECT_ID') || env('project_id');
}

export function getVertexLocation() {
  return env('GOOGLE_CLOUD_LOCATION') || env('VERTEX_LOCATION') || 'global';
}

function loadServiceAccount() {
  if (cachedServiceAccount !== undefined) return cachedServiceAccount;
  cachedServiceAccount = null;

  // Direct environment variables (when pasted as top-level keys in cloud dashboards)
  if (env('client_email') && env('private_key')) {
    let pk = env('private_key');
    if (pk.includes('\\n')) pk = pk.replace(/\\n/g, '\n');
    cachedServiceAccount = {
      type: env('type') || 'service_account',
      project_id: env('project_id') || getVertexProject(),
      private_key_id: env('private_key_id') || undefined,
      private_key: pk,
      client_email: env('client_email'),
      client_id: env('client_id') || undefined,
      token_uri: env('token_uri') || 'https://oauth2.googleapis.com/token',
    };
    return cachedServiceAccount;
  }

  try {
    const inline = env('GOOGLE_SERVICE_ACCOUNT_JSON');
    const raw = inline || (env('GOOGLE_APPLICATION_CREDENTIALS') ? readFileSync(env('GOOGLE_APPLICATION_CREDENTIALS'), 'utf8') : '');
    if (raw && !raw.includes('<full')) {
      let text = raw.trim();
      if (text.startsWith('"') && text.endsWith('"')) {
        try { text = JSON.parse(text); } catch {}
      }
      let sa = null;
      try {
        sa = JSON.parse(text);
      } catch {
        try {
          const decoded = Buffer.from(text, 'base64').toString('utf8');
          sa = JSON.parse(decoded);
        } catch {}
      }
      if (typeof sa === 'string') {
        try { sa = JSON.parse(sa); } catch {}
      }
      if (sa?.client_email && sa?.private_key) {
        if (typeof sa.private_key === 'string' && sa.private_key.includes('\\n')) {
          sa.private_key = sa.private_key.replace(/\\n/g, '\n');
        }
        cachedServiceAccount = sa;
      }
    }
  } catch (err) {
    console.warn('[vertex] service-account credentials could not be read:', err?.message || err);
  }
  return cachedServiceAccount;
}

/** Which credential Vertex will use (never returns secrets). */
export function getVertexAuthMode() {
  if (!isVertexMode()) return null;
  if (env('VERTEX_API_KEY')) return 'express_api_key';
  if (loadServiceAccount()) return 'service_account';
  if (env('VERTEX_ACCESS_TOKEN')) return 'access_token';
  return null;
}

export function isVertexReady() {
  const mode = getVertexAuthMode();
  if (!mode) return false;
  return mode === 'express_api_key' || Boolean(getVertexProject());
}

const b64url = (input) => Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function serviceAccountToken(sa) {
  if (cachedToken && cachedToken.email === sa.client_email && cachedToken.expiresAt - 60_000 > Date.now()) {
    return cachedToken.token;
  }
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: sa.private_key_id }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600,
  }))}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key);
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${b64url(signature)}`,
    }),
    // Without a limit a stalled token request waits for Node's 300 s network timeout.
    signal: AbortSignal.timeout(Number(process.env.VERTEX_TOKEN_TIMEOUT_MS || 15000)),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`VERTEX_AUTH_${res.status}_${data.error || 'no_token'}`);
  cachedToken = { token: data.access_token, expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000, email: sa.client_email };
  return cachedToken.token;
}

/** Auth headers for a Vertex request. Throws PROVIDER_NOT_CONFIGURED when nothing is set. */
export async function getVertexAuthHeaders() {
  const mode = getVertexAuthMode();
  if (mode === 'express_api_key') return { 'x-goog-api-key': env('VERTEX_API_KEY') };
  if (mode === 'service_account') return { Authorization: `Bearer ${await serviceAccountToken(loadServiceAccount())}` };
  if (mode === 'access_token') return { Authorization: `Bearer ${env('VERTEX_ACCESS_TOKEN')}` };
  throw new Error('PROVIDER_NOT_CONFIGURED');
}

/** e.g. vertexModelUrl('gemini-3.6-flash', 'generateContent') */
export function vertexModelUrl(model, method) {
  const m = encodeURIComponent(model);
  if (getVertexAuthMode() === 'express_api_key' && !getVertexProject()) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${m}:${method}`;
  }
  const loc = getVertexLocation();
  const host = loc === 'global' ? 'aiplatform.googleapis.com' : `${loc}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${encodeURIComponent(getVertexProject())}/locations/${encodeURIComponent(loc)}/publishers/google/models/${m}:${method}`;
}

/** For tests: forget cached credentials/tokens after env changes. */
export function resetVertexAuthCache() {
  cachedToken = null;
  cachedServiceAccount = undefined;
}
