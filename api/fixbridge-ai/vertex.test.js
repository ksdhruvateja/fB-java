import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { createCompletion, embedText, isGeminiReady, getGeminiBackend } from './providers/gemini.js';
import { getVertexAuthMode, resetVertexAuthCache } from './providers/vertexAuth.js';
import { getAiStatus } from './providers/router.js';

const KEYS = ['GEMINI_FALLBACK_MODELS', 'GEMINI_RETRIES_BEFORE_FALLBACK', 'GEMINI_RATE_LIMIT_RETRIES', 'GEMINI_MAX_CONCURRENT', 'GOOGLE_GENAI_USE_VERTEXAI', 'GEMINI_BACKEND', 'VERTEX_PROJECT_ID', 'GOOGLE_CLOUD_PROJECT', 'GCP_PROJECT_ID', 'GOOGLE_CLOUD_LOCATION',
  'VERTEX_LOCATION', 'VERTEX_API_KEY', 'VERTEX_ACCESS_TOKEN', 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_APPLICATION_CREDENTIALS',
  'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_API_KEY', 'GEMINI_MODEL', 'FIXERA_AI_PROVIDER'];

async function withEnv(vars, fetchImpl, fn) {
  const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const origFetch = globalThis.fetch;
  const calls = [];
  try {
    for (const k of KEYS) delete process.env[k];
    Object.assign(process.env, vars);
    resetVertexAuthCache();
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return fetchImpl(String(url), init);
    };
    await fn(calls);
  } finally {
    globalThis.fetch = origFetch;
    for (const k of KEYS) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    resetVertexAuthCache();
  }
}

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const genOk = ok({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }], modelVersion: 'gemini-3.6-flash' });

test('without Vertex flag the AI Studio endpoint and API key are used (unchanged)', async () => {
  await withEnv({ GEMINI_API_KEY: 'studio-key' }, () => genOk, async (calls) => {
    assert.equal(getGeminiBackend(), 'ai_studio');
    const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.ok, true);
    assert.match(calls[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.6-flash:generateContent$/);
    assert.equal(calls[0].init.headers['x-goog-api-key'], 'studio-key');
  });
});

test('Vertex + access token calls the project/location endpoint with a Bearer token', async () => {
  await withEnv({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'fixbridge-test', GOOGLE_CLOUD_LOCATION: 'us-central1', VERTEX_ACCESS_TOKEN: 'ya29.test' },
    () => genOk, async (calls) => {
      assert.equal(isGeminiReady(), true);
      assert.equal(getAiStatus().provider, 'gemini');
      const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }] });
      assert.equal(res.ok, true);
      assert.equal(res.backend, 'vertex');
      assert.equal(calls[0].url, 'https://us-central1-aiplatform.googleapis.com/v1/projects/fixbridge-test/locations/us-central1/publishers/google/models/gemini-3.6-flash:generateContent');
      assert.equal(calls[0].init.headers.Authorization, 'Bearer ya29.test');
      assert.equal(calls[0].init.headers['x-goog-api-key'], undefined);
    });
});

test('Vertex "global" location uses the global host; missing project means not ready', async () => {
  await withEnv({ GOOGLE_GENAI_USE_VERTEXAI: 'true', VERTEX_ACCESS_TOKEN: 'ya29.test' }, () => genOk, async () => {
    assert.equal(isGeminiReady(), false);
    const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.code, 'provider_not_configured');
  });
  await withEnv({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p1', VERTEX_ACCESS_TOKEN: 't' }, () => genOk, async (calls) => {
    await createCompletion({ messages: [{ role: 'user', content: 'hi' }] });
    assert.match(calls[0].url, /^https:\/\/aiplatform\.googleapis\.com\/v1\/projects\/p1\/locations\/global\//);
  });
});

test('Vertex service account: signs an RS256 JWT, exchanges it once, and caches the token', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = {
    type: 'service_account',
    client_email: 'fixera@p1.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    private_key_id: 'kid1',
    token_uri: 'https://oauth2.googleapis.com/token',
  };
  let tokenCalls = 0;
  await withEnv({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p1', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) },
    (url, init) => {
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        tokenCalls += 1;
        const assertion = new URLSearchParams(String(init.body)).get('assertion');
        const [h, p, s] = assertion.split('.');
        const valid = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'));
        const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
        assert.equal(valid, true);
        assert.equal(claims.iss, sa.client_email);
        assert.equal(claims.scope, 'https://www.googleapis.com/auth/cloud-platform');
        return ok({ access_token: 'sa-token', expires_in: 3600 });
      }
      return genOk;
    },
    async (calls) => {
      assert.equal(getVertexAuthMode(), 'service_account');
      await createCompletion({ messages: [{ role: 'user', content: 'a' }] });
      await createCompletion({ messages: [{ role: 'user', content: 'b' }] });
      assert.equal(tokenCalls, 1);
      const gen = calls.filter((c) => c.url.includes(':generateContent'));
      assert.equal(gen.length, 2);
      assert.equal(gen[1].init.headers.Authorization, 'Bearer sa-token');
    });
});

test('Vertex auth failure is reported as provider_auth_failed (failover can continue)', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { client_email: 'x@p1.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  await withEnv({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p1', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) },
    () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) }),
    async () => {
      const res = await createCompletion({ messages: [{ role: 'user', content: 'a' }] });
      assert.equal(res.ok, false);
      assert.equal(res.code, 'provider_auth_failed');
    });
});

test('Vertex express API key uses the publisher endpoint; embeddings use :predict', async () => {
  const vec = Array.from({ length: 768 }, (_, i) => i / 768);
  await withEnv({ GOOGLE_GENAI_USE_VERTEXAI: 'true', VERTEX_API_KEY: 'express-key' },
    (url) => (url.endsWith(':predict') ? ok({ predictions: [{ embeddings: { values: vec } }] }) : genOk),
    async (calls) => {
      assert.equal(isGeminiReady(), true);
      await createCompletion({ messages: [{ role: 'user', content: 'hi' }] });
      assert.equal(calls[0].url, 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.6-flash:generateContent');
      assert.equal(calls[0].init.headers['x-goog-api-key'], 'express-key');

      const out = await embedText('pilot light', { taskType: 'RETRIEVAL_QUERY' });
      assert.equal(out.length, 768);
      const body = JSON.parse(calls[1].init.body);
      assert.equal(body.instances[0].task_type, 'RETRIEVAL_QUERY');
      assert.equal(body.parameters.outputDimensionality, 768);
    });
});

test('rate limit (429) is retried on the same model before giving up', async () => {
  let n = 0;
  await withEnv({ GEMINI_API_KEY: 'k' }, () => {
    n += 1;
    return n === 1 ? { ok: false, status: 429, headers: { get: () => '1' }, json: async () => ({}) } : genOk;
  }, async () => {
    const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }], timeoutMs: 20000 });
    assert.equal(res.ok, true);
    assert.equal(n, 2);
  });
});

test('busy primary model (429) switches to the next Gemini model on the same Vertex project', async () => {
  const seen = [];
  await withEnv({ GEMINI_API_KEY: 'k', GEMINI_FALLBACK_MODELS: 'gemini-3.8-flash,gemini-3.5-flash', GEMINI_RETRIES_BEFORE_FALLBACK: '0' }, (url) => {
    const model = url.match(/models\/([^:]+):/)[1];
    seen.push(model);
    return model === 'gemini-3.6-flash'
      ? { ok: false, status: 429, headers: { get: () => null }, json: async () => ({ error: { message: 'Resource exhausted' } }) }
      : ok({ candidates: [{ content: { parts: [{ text: 'fine' }] } }], modelVersion: model });
  }, async () => {
    const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }], timeoutMs: 30000 });
    assert.equal(res.ok, true);
    assert.equal(res.model, 'gemini-3.8-flash');
    assert.equal(res.fallbackFrom, 'gemini-3.6-flash');
    assert.deepEqual(seen, ['gemini-3.6-flash', 'gemini-3.8-flash']);
  });
});

test('an explicit model (canary) never falls back, so a retired model is still reported', async () => {
  await withEnv({ GEMINI_API_KEY: 'k', GEMINI_FALLBACK_MODELS: 'gemini-3.8-flash', GEMINI_RATE_LIMIT_RETRIES: '0' }, () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) }), async (calls) => {
    const res = await createCompletion({ model: 'gemini-3.6-flash', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'provider_http_404');
    assert.equal(calls.length, 1);
  });
});

test('request queue never sends more than GEMINI_MAX_CONCURRENT requests at once', async () => {
  let inFlight = 0;
  let peak = 0;
  await withEnv({ GEMINI_API_KEY: 'k', GEMINI_MAX_CONCURRENT: '2' }, async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 40));
    inFlight -= 1;
    return genOk;
  }, async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => createCompletion({ messages: [{ role: 'user', content: 'hi' }] })));
    assert.ok(results.every((r) => r.ok));
    assert.equal(peak, 2);
  });
});

test('a model call that hangs and ignores cancellation still ends at its time limit', async () => {
  const env = { GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p', GOOGLE_CLOUD_LOCATION: 'global', VERTEX_ACCESS_TOKEN: 'ya29.t' };
  await withEnv(env, () => new Promise(() => {}), async () => {
    const started = Date.now();
    const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }], timeoutMs: 3000 });
    const took = Date.now() - started;
    assert.equal(res.ok, false);
    assert.equal(res.code, 'provider_timeout');
    assert.ok(took < 4500, `took ${took} ms`);
  });
});

test('a dropped connection on the main model switches to the backup model', async () => {
  const env = { GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p', GOOGLE_CLOUD_LOCATION: 'global', VERTEX_ACCESS_TOKEN: 'ya29.t', GEMINI_FALLBACK_MODELS: 'gemini-backup' };
  await withEnv(env, (url) => {
    if (url.includes('gemini-backup')) return genOk;
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  }, async () => {
    const res = await createCompletion({ messages: [{ role: 'user', content: 'hi' }], timeoutMs: 30000 });
    assert.equal(res.ok, true);
    assert.equal(res.modelAttempts[0].code, 'provider_network_error');
  });
});
