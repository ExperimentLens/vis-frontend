import { describe, expect, it } from 'vitest';
import type { TraceDetail } from '../models/observability/trace-detail';
import type { Observation } from '../models/observability/observation';
import type { DetectedIssue } from '../models/observability/issue-scan';
import { executionIssues, failedSteps, mergeIssues } from './issue-rules';

const obs = (name: string, type: string, level = 'DEFAULT', statusMessage = ''): Observation =>
  ({ id: name, traceId: 't', type, name, startTime: '', endTime: '', model: '', input: {}, output: {}, level, statusMessage, parentObservationId: '', version: 1 });

const trace = (id: string, observations: Observation[], output: unknown = { answer: 'Paris.' }): TraceDetail =>
  ({ id, sessionId: 's', timestamp: '2026-12-10T10:00:00Z', name: 'run', userId: 'e', release: '', version: '', metadata: {}, tags: [], isPublic: false,
    observations, scores: [], input: { question: 'Capital of France?' }, output, latency: 1, totalCost: 0 } as TraceDetail);

describe('failedSteps', () => {
  it('reads ERROR spans and status messages, but not a crashed judge', () => {
    const t = trace('t1', [
      obs('plan', 'GENERATION'),
      obs('search_web', 'TOOL', 'ERROR', 'HTTP 503'),
      obs('fetch_page', 'SPAN', 'DEFAULT', 'connection reset'),
      obs('judge_correctness', 'GENERATION', 'ERROR', 'judge timed out'),
    ]);

    expect(failedSteps(t)).toEqual([
      { name: 'search_web', type: 'TOOL', message: 'HTTP 503' },
      { name: 'fetch_page', type: 'SPAN', message: 'connection reset' },
    ]);
  });
});

describe('executionIssues', () => {
  it('flags only traces with a failed step', () => {
    const issues = executionIssues([
      trace('ok', [obs('plan', 'GENERATION')]),
      trace('bad', [obs('search_web', 'TOOL', 'ERROR', 'HTTP 503')]),
    ]);

    expect(issues).toEqual([{ traceId: 'bad', category: 'Execution', severity: 'medium', explanation: 'search web failed: HTTP 503', source: 'trace' }]);
  });

  it('is high when the run produced no answer', () => {
    expect(executionIssues([trace('t', [obs('search_web', 'TOOL', 'ERROR')], null)])[0].severity).toBe('high');
    expect(executionIssues([trace('t', [obs('search_web', 'TOOL', 'ERROR')], { answer: '  ' })])[0].severity).toBe('high');
  });

  it('summarises several failures', () => {
    const [issue] = executionIssues([trace('t', [
      obs('search_web', 'TOOL', 'ERROR'),
      obs('search_web', 'TOOL', 'ERROR', 'HTTP 503'),
      obs('a', 'TOOL', 'ERROR'), obs('b', 'TOOL', 'ERROR'), obs('c', 'TOOL', 'ERROR'),
    ])]);

    expect(issue.explanation).toBe('5 steps failed (search web, a, b, +1 more). First error: HTTP 503');
  });
});

describe('mergeIssues', () => {
  it("keeps the judge's other findings but drops its duplicate Execution call", () => {
    const fromTraces = executionIssues([trace('bad', [obs('search_web', 'TOOL', 'ERROR')])]);
    const fromJudge: DetectedIssue[] = [
      { traceId: 'bad', category: 'Execution', severity: 'high', explanation: 'tool failed' },
      { traceId: 'bad', category: 'Correctness', severity: 'high', explanation: 'wrong city' },
      { traceId: 'other', category: 'Execution', severity: 'low', explanation: 'says it could not search' },
    ];

    expect(mergeIssues(fromTraces, fromJudge).map(i => [i.traceId, i.category, i.source])).toEqual([
      ['bad', 'Execution', 'trace'],
      ['bad', 'Correctness', 'llm'],
      ['other', 'Execution', 'llm'],
    ]);
  });
});
