/**
 * Property documents and equipment-label photos reach the extractor as `dataUrl` (that is what
 * managed-routes sends). They used to be rejected as "content required", so nothing was extracted.
 * Offline: the model is a stubbed fetch that records what was sent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDocument } from './index.js';

async function withModel(fn) {
  const orig = globalThis.fetch;
  const prev = { key: process.env.GEMINI_API_KEY, provider: process.env.AI_PROVIDER, vertex: process.env.GOOGLE_GENAI_USE_VERTEXAI };
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.AI_PROVIDER = 'gemini';
  delete process.env.GOOGLE_GENAI_USE_VERTEXAI;
  const sent = [];
  globalThis.fetch = async (_url, opts) => {
    sent.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"systemLabel":"Water heater","provider":"Home Depot","amount":"$649.00"}' }] } }] }) };
  };
  try {
    return await fn(sent);
  } finally {
    globalThis.fetch = orig;
    for (const [k, env] of [['key', 'GEMINI_API_KEY'], ['provider', 'AI_PROVIDER'], ['vertex', 'GOOGLE_GENAI_USE_VERTEXAI']]) {
      if (prev[k] === undefined) delete process.env[env];
      else process.env[env] = prev[k];
    }
  }
}

const parts = (body) => (body.contents || []).flatMap((c) => c.parts || []);

test('an uploaded PDF passed as dataUrl is sent to the model', async () => {
  await withModel(async (sent) => {
    const r = await extractDocument({ category: 'receipt', title: 'Receipt', fileName: 'r.pdf', mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK' });
    assert.equal(r.extraction?.provider, 'Home Depot');
    assert.ok(parts(sent[0]).some((p) => p.inlineData?.mimeType === 'application/pdf'));
    assert.ok(JSON.stringify(sent[0]).includes('Title: Receipt'));
  });
});

test('an equipment-label photo passed as dataUrl is sent as an image', async () => {
  await withModel(async (sent) => {
    const r = await extractDocument({ category: 'equipment_label', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' });
    assert.ok(r.extraction);
    assert.ok(parts(sent[0]).some((p) => p.inlineData?.mimeType === 'image/jpeg'));
  });
});

test('a plain-text file passed as dataUrl is decoded and sent as text', async () => {
  await withModel(async (sent) => {
    const text = 'Rheem water heater receipt $649.00';
    await extractDocument({ category: 'receipt', dataUrl: `data:text/plain;base64,${Buffer.from(text).toString('base64')}` });
    assert.ok(JSON.stringify(sent[0]).includes('Rheem water heater receipt'));
  });
});

test('no file and no text is still refused without a model call', async () => {
  await withModel(async (sent) => {
    const r = await extractDocument({ category: 'receipt', dataUrl: 'not-a-data-url' });
    assert.equal(r.extraction, null);
    assert.equal(sent.length, 0);
  });
});
