import { describe, expect, it } from 'vitest';
import type { TraceDetail } from '../models/observability/trace-detail';
import type { Observation } from '../models/observability/observation';
import { citedIndexes, parseRetrieverOutput, retrievedDocs, splitCitations } from './citations';

const obs = (id: string, type: string, startTime: string, output: unknown): Observation =>
  ({ id, traceId: 't', type, name: id, startTime, endTime: '', model: '', input: {}, output, level: 'DEFAULT', statusMessage: '', parentObservationId: '', version: 1 } as Observation);

const trace = (observations: Observation[]): TraceDetail =>
  ({ id: 't', sessionId: 's', timestamp: '', name: 'run', userId: 'e', release: '', version: '', metadata: {}, tags: [], isPublic: false,
    observations, scores: [], input: {}, output: {}, latency: 1, totalCost: 0 } as TraceDetail);

describe('parseRetrieverOutput', () => {
  it('reads a list of strings', () => {
    expect(parseRetrieverOutput(['Paris is in France.', 'Tokyo is in Japan.'])).toEqual([
      { index: 1, content: 'Paris is in France.' },
      { index: 2, content: 'Tokyo is in Japan.' },
    ]);
  });

  it('reads the SDK example shape', () => {
    const [doc] = parseRetrieverOutput([{ doc_id: 'd7', source: 'wiki', title: 'France', chunk_index: 0, content: 'Paris…' }]);

    expect(doc).toEqual({ index: 1, content: 'Paris…', title: 'France', source: 'wiki', docId: 'd7' });
  });

  it('reads LangChain Documents and OpenInference documents in a wrapper', () => {
    expect(parseRetrieverOutput({ documents: [{ page_content: 'A', metadata: { source: 'a.pdf' } }] })[0])
      .toEqual({ index: 1, content: 'A', source: 'a.pdf', title: undefined, docId: undefined });
    expect(parseRetrieverOutput([{ document: { content: 'B', id: 'b1' } }])[0].docId).toBe('b1');
  });

  it('gives up rather than renumber when an item is unreadable', () => {
    expect(parseRetrieverOutput(['A', { score: 0.4 }, 'C'])).toEqual([]);
    expect(parseRetrieverOutput('just a string')).toEqual([]);
    expect(parseRetrieverOutput(null)).toEqual([]);
  });
});

describe('retrievedDocs', () => {
  it('uses the last retriever that returned documents', () => {
    const t = trace([
      obs('r1', 'RETRIEVER', '2026-12-10T10:00:00Z', ['first']),
      obs('gen', 'GENERATION', '2026-12-10T10:00:01Z', 'answer'),
      obs('r2', 'RETRIEVER', '2026-12-10T10:00:02Z', ['second a', 'second b']),
      obs('r3', 'RETRIEVER', '2026-12-10T10:00:03Z', []),
    ]);

    expect(retrievedDocs(t).map(d => d.content)).toEqual(['second a', 'second b']);
  });

  it('is empty without a retriever', () => {
    expect(retrievedDocs(trace([obs('gen', 'GENERATION', '', 'x')]))).toEqual([]);
  });
});

describe('splitCitations', () => {
  it('splits single, listed and ranged citations', () => {
    expect(splitCitations('Paris [1]. Also [2, 4] and [5-7].')).toEqual([
      { text: 'Paris ' },
      { cites: [1], raw: '[1]' },
      { text: '. Also ' },
      { cites: [2, 4], raw: '[2, 4]' },
      { text: ' and ' },
      { cites: [5, 6, 7], raw: '[5-7]' },
      { text: '.' },
    ]);
  });

  it('ignores years and non-numeric brackets', () => {
    expect(splitCitations('In [2024] the [note] said so.')).toEqual([{ text: 'In [2024] the [note] said so.' }]);
  });

  it('lists cited numbers once, in order', () => {
    expect(citedIndexes(splitCitations('[2] then [1][2] and [3–4]'))).toEqual([2, 1, 3, 4]);
  });
});

describe('docLabel', () => {
  it('prefers title, then the first line, cut at a word', async () => {
    const { docLabel } = await import('./citations');

    expect(docLabel({ index: 1, content: 'x', title: 'Guide' })).toBe('Guide');
    expect(docLabel({ index: 2, content: 'Short criterion.' })).toBe('Short criterion.');
    expect(docLabel({ index: 3, content: 'A claim backed by specific, quantified numbers (percentages, dates, units) is less likely.' }))
      .toBe('A claim backed by specific, quantified numbers…');
    expect(docLabel({ index: 4, content: '  ' })).toBe('Document 4');
  });
});
