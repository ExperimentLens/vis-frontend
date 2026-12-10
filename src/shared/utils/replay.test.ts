import { describe, expect, it } from 'vitest';
import type { Observation } from '../models/observability/observation';
import { replayableCall } from './replay';

const gen = (input: unknown): Observation =>
  ({ id: 'g', traceId: 't', type: 'GENERATION', name: 'llm', startTime: '', endTime: '', model: 'gpt-4o', input, output: {}, level: 'DEFAULT', statusMessage: '', parentObservationId: '', version: 1 } as Observation);

describe('replayableCall', () => {
  it('reads the SDK prompt', () => {
    expect(replayableCall(gen({ prompt: 'Capital of France?', model: 'x', temperature: 0.2 }))).toEqual({ kind: 'prompt', prompt: 'Capital of France?' });
  });

  it('prefers recorded messages over the flattened prompt', () => {
    const call = replayableCall(gen({ prompt: 'System: be brief\nUser: hi', messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }] }));

    expect(call).toEqual({ kind: 'messages', messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }] });
  });

  it('reads a bare message list with content parts', () => {
    const call = replayableCall(gen([{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: {} }] }]));

    expect(call).toEqual({ kind: 'messages', messages: [{ role: 'user', content: 'hi' }] });
  });

  it("splits the SDK's flattened prompt back into its messages", () => {
    expect(replayableCall(gen({ prompt: 'system: Be grounded.\n\nuser: Sources:\n\n[1] a\n\nQuestion: x?' }))).toEqual({
      kind: 'messages',
      messages: [{ role: 'system', content: 'Be grounded.' }, { role: 'user', content: 'Sources:\n\n[1] a\n\nQuestion: x?' }],
    });
    expect(replayableCall(gen({ prompt: 'Summarise.\n\nuser: said hi' }))).toEqual({ kind: 'prompt', prompt: 'Summarise.\n\nuser: said hi' });
  });

  it('is null when there is nothing to replay', () => {
    expect(replayableCall(gen(null))).toBeNull();
    expect(replayableCall(gen({ model: 'x' }))).toBeNull();
    expect(replayableCall(gen([]))).toBeNull();
  });
});
