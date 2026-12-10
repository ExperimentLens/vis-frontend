import { describe, expect, it } from 'vitest';
import { attributionCalls, parseTraceAttribution } from './rag-attribution';

describe('parseTraceAttribution', () => {
  it('maps 0-based chunk labels to the 1-based [n] the answer cites', () => {
    const r = parseTraceAttribution({
      explanation: {
        ragOutput: 'Yes [4]',
        ragAttribution: [
          { chunkLabel: 'chunk_0 (TECHQA context 5)', source: 'TECHQA context 5', text: 'a', score: 0.35 },
          { chunkLabel: 'chunk_3 (TECHQA context 3)', source: 'TECHQA context 3', text: 'd', score: 0.43 },
        ],
        ragCounterfactual: { topChunkLabel: 'chunk_3 (TECHQA context 3)', originalAnswer: 'Yes [4]', counterfactualAnswer: 'No', changed: true, similarityScore: 0.22 },
      },
      model: 'ollama/qwen2.5:7b',
      traceAnswer: 'Yes [4]',
    });

    expect(r.chunks.map(c => c.index)).toEqual([1, 4]);
    expect(r.counterfactual).toMatchObject({ removedIndex: 4, changed: true, similarity: 0.22 });
    expect(r.notes).toEqual([]);
  });

  it('fills the zero and false fields the gRPC JSON leaves out', () => {
    const r = parseTraceAttribution({
      explanation: {
        ragAttribution: [{ chunkLabel: 'chunk_0 (s)', text: 'a' }],
        ragCounterfactual: { topChunkLabel: 'chunk_0 (s)', originalAnswer: 'x', counterfactualAnswer: 'x' },
      },
    });

    expect(r.chunks[0].score).toBe(0);
    expect(r.counterfactual).toMatchObject({ changed: false, similarity: 0 });
  });

  it('has no counterfactual when the service skipped it', () => {
    expect(parseTraceAttribution({ explanation: { ragAttribution: [] } }).counterfactual).toBeNull();
  });
});

describe('attributionCalls', () => {
  it('counts every subset plus the two counterfactual answers', () => {
    expect(attributionCalls(4)).toBe(18);
    expect(attributionCalls(5)).toBe(34);
  });

  it('stays within the sampled budget above 5 documents, matching vis-api', () => {
    expect(attributionCalls(6)).toBe(49);
    expect(attributionCalls(12)).toBe(48);
  });
});
