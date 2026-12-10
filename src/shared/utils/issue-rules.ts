import type { TraceDetail } from '../models/observability/trace-detail';
import type { DetectedIssue, FailedStep } from '../models/observability/issue-scan';
import { isErrorLevel, isJudge, prettyName } from '../models/observability/agentic-conventions';

/**
 * Steps the trace itself recorded as failed. A judge that crashed is the evaluation's failure,
 * not the agent's, so it doesn't count.
 */
export const failedSteps = (t: TraceDetail): FailedStep[] =>
  t.observations
    .filter(o => isErrorLevel(o) && !isJudge(o))
    .map(o => ({ name: o.name ?? '', type: o.type ?? '', message: (o.statusMessage ?? '').trim() }));

// traceAnswer would fill a missing output with placeholder text, so look at the output itself.
const hasAnswer = (t: TraceDetail): boolean => {
  const out = t.output as unknown;

  if (out === null || out === undefined) return false;
  if (typeof out === 'string') return out.trim().length > 0;
  if (typeof out === 'object') {
    const answer = (out as { answer?: unknown }).answer;

    return typeof answer === 'string' ? answer.trim().length > 0 : Object.keys(out).length > 0;
  }

  return true;
};

const NAMES_SHOWN = 3;

const describeFailures = (steps: FailedStep[]): string => {
  if (steps.length === 1) {
    const [s] = steps;

    return `${prettyName(s.name)} failed${s.message ? `: ${s.message}` : '.'}`;
  }
  const names = [...new Set(steps.map(s => prettyName(s.name)))];
  const shown = names.slice(0, NAMES_SHOWN).join(', ') + (names.length > NAMES_SHOWN ? `, +${names.length - NAMES_SHOWN} more` : '');
  const firstMessage = steps.find(s => s.message)?.message;

  return `${steps.length} steps failed (${shown})${firstMessage ? `. First error: ${firstMessage}` : '.'}`;
};

/**
 * One Execution issue per trace with a failed step, read straight from the trace: no LLM, so it
 * covers every trace, not just the scanned sample. High when the run also produced no answer,
 * medium when it recovered and answered anyway.
 */
export const executionIssues = (details: TraceDetail[]): DetectedIssue[] =>
  details.flatMap(t => {
    const steps = failedSteps(t);

    if (steps.length === 0) return [];

    return [{
      traceId: t.id,
      category: 'Execution',
      severity: hasAnswer(t) ? 'medium' as const : 'high' as const,
      explanation: describeFailures(steps),
      source: 'trace' as const,
    }];
  });

/** Trace-recorded issues first; the judge's own Execution call on an already-flagged trace is dropped. */
export const mergeIssues = (fromTraces: DetectedIssue[], fromJudge: DetectedIssue[]): DetectedIssue[] => {
  const flagged = new Set(fromTraces.map(i => i.traceId));

  return [
    ...fromTraces,
    ...fromJudge
      .filter(i => !(i.category === 'Execution' && flagged.has(i.traceId)))
      .map(i => ({ ...i, source: i.source ?? ('llm' as const) })),
  ];
};
