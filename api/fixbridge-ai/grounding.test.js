import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyGroundedAnswer, NO_INFO } from './ingest/knowledgeAdmin.js';

test('fully covered answer with citations is kept', () => {
  const r = classifyGroundedAnswer('Do not point the spray at people [1]. Keep connections dry [2].', 5);
  assert.equal(r.coverage, 'full');
  assert.deepEqual(r.cited, [1, 2]);
  assert.match(r.answer, /point the spray/);
});

test('partly covered answer keeps the cited part and the "no information about" line', () => {
  const raw = 'Use the 25-degree nozzle for general cleaning [3].\nNo information in the knowledge base about: the price of a new pump.';
  const r = classifyGroundedAnswer(raw, 5);
  assert.equal(r.coverage, 'partial');
  assert.deepEqual(r.cited, [3]);
  assert.match(r.answer, /price of a new pump/);
});

test('model says it has no information → exact NO_INFO', () => {
  const r = classifyGroundedAnswer(NO_INFO, 5);
  assert.equal(r.coverage, 'none');
  assert.equal(r.answer, NO_INFO);
  assert.equal(r.uncitedAnswerDiscarded, false);
});

test('an answer WITHOUT citations is discarded (could be general knowledge) and replaced by NO_INFO', () => {
  const r = classifyGroundedAnswer('Brake pads are replaced by removing the caliper bolts and sliding the pads out.', 5);
  assert.equal(r.coverage, 'none');
  assert.equal(r.answer, NO_INFO);
  assert.equal(r.uncitedAnswerDiscarded, true);
});

test('citations to sources that do not exist do not count', () => {
  const r = classifyGroundedAnswer('The pump costs $120 [7].', 3);
  assert.equal(r.coverage, 'none');
  assert.equal(r.answer, NO_INFO);
});

test('no model reply → no answer', () => {
  assert.equal(classifyGroundedAnswer(null, 5).answer, null);
});

test('RAG relevance check keeps only passages the grader marks relevant, aligned across arrays', async () => {
  const { filterRelevantPassages } = await import('./rag/hybridSearch.js');
  const result = {
    items: ['a', 'b', 'c'],
    references: [{ id: 1 }, { id: 2 }, { id: 3 }],
    passages: [
      { title: 'Pressure washer', content: 'pump', cosine: 0.62 },
      { title: 'Washer manual', content: 'lid switch', cosine: 0.7 },
      { title: 'Washer manual', content: 'drain pump', cosine: 0.68 },
    ],
  };
  const r = await filterRelevantPassages(result, {
    query: 'washing machine stopped', category: 'appliances',
    grade: async () => ({ ok: true, text: '{"relevant":[1,2,9]}' }),
  });
  assert.deepEqual(r.items, ['b', 'c']);
  assert.deepEqual(r.references.map((x) => x.id), [2, 3]);
  assert.equal(r.relevance.kept, 2);
  assert.deepEqual(r.relevance.dropped, ['Pressure washer']);
});

test('RAG relevance check failing keeps only very close matches', async () => {
  const { filterRelevantPassages } = await import('./rag/hybridSearch.js');
  const r = await filterRelevantPassages({
    items: ['x', 'y'], references: [{}, {}],
    passages: [{ title: 'A', cosine: 0.62 }, { title: 'B', cosine: 0.81 }],
  }, { query: 'q', grade: async () => ({ ok: false, code: 'provider_timeout' }) });
  assert.deepEqual(r.items, ['y']);
  const empty = await filterRelevantPassages({ items: [], references: [], passages: [] }, { query: 'q', grade: async () => { throw new Error('should not be called'); } });
  assert.equal(empty.relevance.checked, 0);
});
