import {
  collapseAliasedParams,
  EVAL_METRIC_PREFIX,
  inferDirection,
  NOT_SET,
  SIGNIFICANCE_LEVEL,
  summarize,
  varyingParams,
  welchTTest,
} from './run-statistics';
import type { Direction, RunRecord, Summary } from './run-statistics';
import { caseParam, groupParam, isGroundTruthMetric, metricDefinition } from './experiment-conventions';

/**
 * Evaluation views for runs logged with the experimentlens SDK's `ctx.evaluate()`:
 * per-variant scores, comparison against a baseline variant, and scores over time.
 * The regression rule matches the SDK's `compare()`, so the UI and a CI gate agree.
 */

/** Pass marks of older SDK versions, used when the experiment doesn't declare its own. */
const SAFETY_EVALS: Record<string, number> = {
  toxicity: 0.75,
  bias: 0.75,
  prompt_injection: 0.75,
  pii_leakage: 1,
};
const QUALITY_PASS_MARK = 0.5;


export const isEvalMetric = (metric: string) => metric.startsWith(EVAL_METRIC_PREFIX);

/** A deterministic check that isn't a verdict on the answer: citation validity, retrieval recall… */
export const isCheckMetric = (metric: string) => metricDefinition(metric)?.kind === 'check';

/**
 * An eval_* score that is a verdict on the answer: an LLM judge's, or a rule-based safety check
 * like pii_leakage. The SDK's deterministic checks are eval_* too, but declare themselves
 * ground_truth or check, and are counted as those instead.
 */
const isVerdictEval = (metric: string) => isEvalMetric(metric) && !isGroundTruthMetric(metric) && !isCheckMetric(metric);

export const evalName = (metric: string) =>
  isEvalMetric(metric) ? metric.slice(EVAL_METRIC_PREFIX.length) : metric;

export const evalLabel = (metric: string) => {
  const name = evalName(metric).replace(/_/g, ' ');

  return name.charAt(0).toUpperCase() + name.slice(1);
};

export const isSafetyEval = (metric: string) => {
  const kind = metricDefinition(metric)?.kind;

  return kind ? kind === 'safety' : evalName(metric) in SAFETY_EVALS;
};

export const evalPassMark = (metric: string) =>
  metricDefinition(metric)?.pass ?? SAFETY_EVALS[evalName(metric)] ?? QUALITY_PASS_MARK;

export type ScoreTone = 'good' | 'warn' | 'bad';

/** Good at or above the pass mark, warn within 0.25 below it, bad further down. */
export const scoreTone = (metric: string, value: number): ScoreTone => {
  const mark = evalPassMark(metric);

  if (value >= mark) return 'good';

  return value >= mark - 0.25 ? 'warn' : 'bad';
};

/** Eval verdicts present in the records, quality first, then safety, each alphabetical. */
export function evalMetrics(records: RunRecord[]): string[] {
  const names = new Set<string>();

  records.forEach(r => Object.keys(r.metrics).filter(isVerdictEval).forEach(m => names.add(m)));

  return [...names].sort((a, b) => Number(isSafetyEval(a)) - Number(isSafetyEval(b)) || a.localeCompare(b));
}

/**
 * Metrics scored against expected answers (label_correct, exact_match…), present in the
 * records and on a 0..1 scale, alphabetical. These outrank judge scores as the quality signal.
 */
export function groundTruthMetrics(records: RunRecord[]): string[] {
  return unitMetrics(records, isGroundTruthMetric);
}

/** Declared checks (citation validity, retrieval recall…) present on a 0..1 scale, alphabetical. */
export function checkMetrics(records: RunRecord[]): string[] {
  return unitMetrics(records, isCheckMetric);
}

function unitMetrics(records: RunRecord[], include: (metric: string) => boolean): string[] {
  const values = new Map<string, number[]>();

  records.forEach(r => Object.entries(r.metrics).forEach(([m, v]) => {
    if (include(m)) values.set(m, [...(values.get(m) ?? []), v]);
  }));

  return [...values.entries()]
    .filter(([, vs]) => vs.every(v => v >= 0 && v <= 1))
    .map(([m]) => m)
    .sort();
}

/** A per-case score the UI shows like an eval: a judge's eval_*, a ground-truth metric or a check. */
export const isScoreMetric = (metric: string) => isEvalMetric(metric) || isGroundTruthMetric(metric) || isCheckMetric(metric);

/** Ground-truth metrics, then checks, then the eval verdicts: the columns of the score heatmap. */
export const scoreMetrics = (records: RunRecord[]) => [...groundTruthMetrics(records), ...checkMetrics(records), ...evalMetrics(records)];

/** Params that split the runs into configurations, the SDK's group param (`variant`) first. */
export function groupingParams(records: RunRecord[]): string[] {
  // The case param identifies a dataset case, not a configuration.
  const candidates = varyingParams(records).filter(p => p !== caseParam());
  const { params } = collapseAliasedParams(records, candidates);
  const group = groupParam();

  return params.includes(group) ? [group, ...params.filter(p => p !== group)] : params;
}

const groupOf = (record: RunRecord, param: string) => record.params[param] ?? NOT_SET;

function valuesByGroup(records: RunRecord[], param: string, metric: string): Map<string, number[]> {
  const groups = new Map<string, number[]>();

  records.forEach(r => {
    const value = r.metrics[metric];

    if (value === undefined) return;
    const key = groupOf(r, param);

    groups.set(key, [...(groups.get(key) ?? []), value]);
  });

  return groups;
}

export interface GroupScores {
  group: string;
  runs: number;
  /** Summary per metric; missing when no run in the group logged it. */
  scores: Record<string, Summary>;
}

/** Mean score per group and metric, best overall average first. */
export function scoresByGroup(records: RunRecord[], param: string, metrics: string[]): GroupScores[] {
  const groups = new Map<string, RunRecord[]>();

  records.forEach(r => groups.set(groupOf(r, param), [...(groups.get(groupOf(r, param)) ?? []), r]));

  const rows = [...groups.entries()].map(([group, runs]) => {
    const scores: Record<string, Summary> = {};

    metrics.forEach(metric => {
      const values = runs.map(r => r.metrics[metric]).filter((v): v is number => v !== undefined);

      if (values.length) scores[metric] = summarize(values);
    });

    return { group, runs: runs.length, scores };
  });

  const average = (row: GroupScores) => {
    const means = Object.values(row.scores).map(s => s.mean);

    return means.length ? means.reduce((a, b) => a + b, 0) / means.length : -Infinity;
  };

  return rows.sort((a, b) => average(b) - average(a) || a.group.localeCompare(b.group));
}

export type ChangeVerdict = 'regressed' | 'improved' | 'noise' | 'unchanged' | 'no-data';

export interface MetricChange {
  metric: string;
  direction: Direction;
  baseline: Summary | null;
  candidate: Summary | null;
  /** candidate − baseline. */
  delta: number | null;
  /** Welch's t-test p-value; null when either side has fewer than two runs. */
  p: number | null;
  verdict: ChangeVerdict;
}

/**
 * How one group's metrics moved against the baseline group. Like the SDK, a change only
 * counts as a regression or improvement when it is beyond `tolerance` and, with at least
 * two runs on each side, significant at 95%; otherwise it is noise.
 */
export function compareToBaseline(
  records: RunRecord[],
  param: string,
  baseline: string,
  candidate: string,
  metrics: string[],
  tolerance = 0,
): MetricChange[] {
  return metrics.map(metric => {
    const groups = valuesByGroup(records, param, metric);
    const base = groups.get(baseline) ?? [];
    const cand = groups.get(candidate) ?? [];
    const direction = inferDirection(metric);

    if (!base.length || !cand.length) {
      return {
        metric,
        direction,
        baseline: base.length ? summarize(base) : null,
        candidate: cand.length ? summarize(cand) : null,
        delta: null,
        p: null,
        verdict: 'no-data' as const,
      };
    }

    const baseSummary = summarize(base);
    const candSummary = summarize(cand);
    const delta = candSummary.mean - baseSummary.mean;
    const test = welchTTest(cand, base);
    const p = test ? test.p : null;
    const better = direction === 'maximize' ? delta : -delta;

    let verdict: ChangeVerdict;

    if (Math.abs(delta) <= tolerance) verdict = 'unchanged';
    else if (p !== null && p >= SIGNIFICANCE_LEVEL) verdict = 'noise';
    else verdict = better > 0 ? 'improved' : 'regressed';

    return { metric, direction, baseline: baseSummary, candidate: candSummary, delta, p, verdict };
  });
}

export interface ScorePoint {
  runId: string;
  runName: string;
  group: string;
  time: number;
  value: number;
}

export type ScorePeriod = 'day' | 'hour';

export interface PeriodScore {
  /** Start of the day or hour, local time (ms). */
  start: number;
  label: string;
  group: string;
  mean: number;
  min: number;
  max: number;
  /** How many scores were averaged. */
  count: number;
}

const periodStart = (time: number, period: ScorePeriod) => {
  const d = new Date(time);

  if (period === 'day') d.setHours(0, 0, 0, 0);
  else d.setMinutes(0, 0, 0);

  return d.getTime();
};

const periodLabel = (start: number, period: ScorePeriod) => {
  const d = new Date(start);
  const day = d.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });

  return period === 'day' ? day : `${day} ${String(d.getHours()).padStart(2, '0')}:00`;
};

/** Mean score per configuration and calendar day (or hour), oldest first, for the bars over time. */
export function scoresByPeriod(points: ScorePoint[], period: ScorePeriod): PeriodScore[] {
  const buckets = new Map<string, { start: number; group: string; values: number[] }>();

  points.forEach(p => {
    const start = periodStart(p.time, period);
    const key = `${start}\u0000${p.group}`;
    const bucket = buckets.get(key) ?? { start, group: p.group, values: [] };

    bucket.values.push(p.value);
    buckets.set(key, bucket);
  });

  return [...buckets.values()]
    .map(({ start, group, values }) => ({
      start,
      label: periodLabel(start, period),
      group,
      mean: values.reduce((a, b) => a + b, 0) / values.length,
      min: Math.min(...values),
      max: Math.max(...values),
      count: values.length,
    }))
    .sort((a, b) => a.start - b.start || a.group.localeCompare(b.group));
}

/** Number of distinct calendar days the points fall on. */
export const daysSpanned = (points: ScorePoint[]) => new Set(points.map(p => periodStart(p.time, 'day'))).size;

/** One point per run that logged `metric`, oldest first, for the scores-over-time chart. */
export function scoresOverTime(
  records: RunRecord[],
  startTimeById: Record<string, number | undefined>,
  param: string,
  metric: string,
): ScorePoint[] {
  return records
    .filter(r => r.metrics[metric] !== undefined && startTimeById[r.id] !== undefined)
    .map(r => ({
      runId: r.id,
      runName: r.name,
      group: groupOf(r, param),
      time: startTimeById[r.id] as number,
      value: r.metrics[metric],
    }))
    .sort((a, b) => a.time - b.time);
}
