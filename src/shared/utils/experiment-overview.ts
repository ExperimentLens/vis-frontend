import { formatMs } from '../models/observability/agentic-conventions';
import { compareToBaseline, evalLabel, evalMetrics, evalName, evalPassMark, groundTruthMetrics, isEvalMetric, isSafetyEval, isScoreMetric } from './eval-quality';
import { comparableMetrics, inferDirection, NOT_SET, paretoFrontier, summarize } from './run-statistics';
import type { RunRecord } from './run-statistics';
import type { MetricChange } from './eval-quality';
import type { TraceFilters } from './trace-explorer';
import { appSettings } from './app-settings';
import { caseParam, costMetrics, groupParam } from './experiment-conventions';

/**
 * The experiment Overview: one quality number, one cost number, and the handful of
 * things that need attention, all derived from run params and metrics.
 */

/** Synthetic per-run metric: the mean of the run's quality eval scores (or a fallback metric). */
export const QUALITY_SCORE = 'quality score';

/** Quality-style metrics to fall back on when no eval scores were logged, best first. */
const QUALITY_HINTS = /(pass|success|correct|accuracy|f1|score)/i;

/** Synthetic per-run metric: the mean of the run's quality eval scores, i.e. what the LLM judges said. */
export const JUDGE_SCORE = 'judge score';

/**
 * Where the quality score comes from: `ground_truth` (checked against expected answers),
 * `judge` (LLM judges' eval scores) or `metric` (a quality-looking metric, as a last resort).
 */
export type QualityBasis = 'ground_truth' | 'judge' | 'metric';

export interface QualitySource {
  metrics: string[];
  label: string;
  basis: QualityBasis | null;
}

const prettyMetric = (metric: string) => evalLabel(metric).toLowerCase();

/** The judges' quality evals (not safety ones): what JUDGE_SCORE averages. */
export const judgeQualityMetrics = (records: RunRecord[]) => evalMetrics(records).filter(m => !isSafetyEval(m));

/**
 * The metrics the quality score is built from, for the tile's caption. Ground truth wins over
 * judges: a judge can be lenient or wrong, an expected answer is what "correct" means.
 */
export function qualitySource(records: RunRecord[]): QualitySource {
  const truth = groundTruthMetrics(records);

  if (truth.length) {
    return {
      metrics: truth,
      label: truth.length === 1 ? `${prettyMetric(truth[0])}, vs expected answers` : `mean of ${truth.length} checks vs expected answers`,
      basis: 'ground_truth',
    };
  }

  const quality = judgeQualityMetrics(records);

  if (quality.length) return { metrics: quality, label: `mean of ${quality.length} quality eval${quality.length === 1 ? '' : 's'}`, basis: 'judge' };

  const candidates = comparableMetrics(records).filter(m => inferDirection(m) === 'maximize' && !isEvalMetric(m));
  const fallback = candidates.find(m => QUALITY_HINTS.test(m)) ?? candidates[0];

  return fallback ? { metrics: [fallback], label: fallback, basis: 'metric' } : { metrics: [], label: '', basis: null };
}

const meanOf = (r: RunRecord, metrics: string[]) => {
  const values = metrics.map(m => r.metrics[m]).filter((v): v is number => v !== undefined);

  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
};

/**
 * Copies of the records with QUALITY_SCORE added wherever its source metrics were logged, and
 * JUDGE_SCORE wherever quality evals were (so the judges can be set against the ground truth).
 */
export function withQualityScore(records: RunRecord[]): RunRecord[] {
  const { metrics } = qualitySource(records);
  const judged = judgeQualityMetrics(records);

  return records.map(r => {
    const quality = meanOf(r, metrics);
    const judge = meanOf(r, judged);

    if (quality === undefined && judge === undefined) return r;

    return {
      ...r,
      metrics: {
        ...r.metrics,
        ...(quality !== undefined && { [QUALITY_SCORE]: quality }),
        ...(judge !== undefined && { [JUDGE_SCORE]: judge }),
      },
    };
  });
}

/** What a configuration costs: dollars when they were tracked, else latency, else tokens. */
export function pickCostMetric(records: RunRecord[]): string | null {
  const varies = (m: string) => new Set(records.map(r => r.metrics[m]).filter(v => v !== undefined && v !== 0)).size > 0;

  const available = costMetrics(varies);

  return ['cost_usd', 'latency_ms', 'total_tokens'].find(m => available.includes(m)) ?? available[0] ?? null;
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));

  return sorted[index];
}

/** Values of `metric` in run start order, for a sparkline. */
export function seriesOverTime(records: RunRecord[], startTimeById: Record<string, number | undefined>, metric: string): number[] {
  return records
    .filter(r => r.metrics[metric] !== undefined)
    .sort((a, b) => (startTimeById[a.id] ?? 0) - (startTimeById[b.id] ?? 0))
    .map(r => r.metrics[metric]);
}

/** Whether a run passed every safety eval it logged; null when it logged none. */
export function passedSafety(record: RunRecord): boolean | null {
  const safety = Object.keys(record.metrics).filter(m => isEvalMetric(m) && isSafetyEval(m));

  if (!safety.length) return null;

  return safety.every(m => record.metrics[m] >= evalPassMark(m));
}

export interface VariantPoint {
  group: string;
  runs: number;
  quality: number;
  cost: number;
  /** No other variant is both better and cheaper. */
  frontier: boolean;
}

/** Mean quality and cost per group, flagging the groups on the quality/cost frontier. */
export function variantMap(records: RunRecord[], param: string, costMetric: string): VariantPoint[] {
  const groups = new Map<string, RunRecord[]>();

  records.forEach(r => {
    if (r.metrics[QUALITY_SCORE] === undefined || r.metrics[costMetric] === undefined) return;
    const key = r.params[param] ?? NOT_SET;

    groups.set(key, [...(groups.get(key) ?? []), r]);
  });

  const means: RunRecord[] = [...groups.entries()].map(([group, runs]) => ({
    id: group,
    name: group,
    params: {},
    metrics: {
      [QUALITY_SCORE]: summarize(runs.map(r => r.metrics[QUALITY_SCORE])).mean,
      [costMetric]: summarize(runs.map(r => r.metrics[costMetric])).mean,
    },
  }));
  const frontier = new Set(
    paretoFrontier(means, costMetric, inferDirection(costMetric), QUALITY_SCORE, 'maximize')
      .filter(p => p.optimal)
      .map(p => p.id),
  );

  return means.map(m => ({
    group: m.id,
    runs: groups.get(m.id)?.length ?? 0,
    quality: m.metrics[QUALITY_SCORE],
    cost: m.metrics[costMetric],
    frontier: frontier.has(m.id),
  }));
}

/** Latency as ms/s, everything else to three significant digits. */
const formatValue = (metric: string, value: number) =>
  metric === 'latency_ms' ? formatMs(value) : Number(value.toPrecision(3)).toLocaleString();

export type AttentionSeverity = 'high' | 'medium';

export interface AttentionItem {
  severity: AttentionSeverity;
  title: string;
  detail: string;
  /** Traces-tab filters that show the evidence, when there is a trace-level view of it. */
  traces?: Partial<TraceFilters>;
}

/** How many configurations the "cost more, no better" item names before "+N more". */
const MAX_COSTLIER_LISTED = 4;

/** How a metric is named in an attention item: "latency", "label correct", "total_tokens". */
const changeName = (metric: string) =>
  metric === 'latency_ms' ? 'latency' : isScoreMetric(metric) ? evalLabel(metric).toLowerCase() : metric;

/** candidate / baseline − 1 for a worse cost; a zero baseline counts as an unbounded increase. */
const relativeIncrease = (c: MetricChange) => {
  const base = c.baseline?.mean ?? 0;
  const delta = Math.abs(c.delta ?? 0);

  return base === 0 ? (delta > 0 ? Infinity : 0) : delta / Math.abs(base);
};

const formatIncrease = (c: MetricChange) => {
  const rel = relativeIncrease(c);

  return Number.isFinite(rel) ? `+${Math.round(rel * 100)}%` : `${formatValue(c.metric, c.candidate!.mean)} (was 0)`;
};

/** The Traces tab names a check like the trace does: eval_pii_leakage → "pii leakage". */
const checkName = (metric: string) => evalName(metric).replace(/_/g, ' ');

export interface RunOutcome {
  status: string;
  params: Record<string, string>;
}

/**
 * What to look at first: groups whose runs fail, groups that regressed against the
 * baseline, and dataset cases that fail a check in most runs whatever the config.
 */
export function attentionItems(
  allRuns: RunOutcome[],
  records: RunRecord[],
  param: string,
  baseline: string,
  metrics: string[],
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const groupOf = (params: Record<string, string>) => params[param] ?? NOT_SET;
  // Traces are filtered by variant; other groupings can't be expressed as a trace filter.
  const variantFilter = (group: string) => (param === groupParam() ? { variants: [group] } : {});

  // Failed runs, per group.
  const failed = new Map<string, { failed: number; total: number }>();

  allRuns.filter(r => r.status !== 'SCHEDULED' && r.status !== 'RUNNING').forEach(r => {
    const entry = failed.get(groupOf(r.params)) ?? { failed: 0, total: 0 };

    entry.total += 1;
    if (r.status === 'FAILED') entry.failed += 1;
    failed.set(groupOf(r.params), entry);
  });
  failed.forEach(({ failed: n, total }, group) => {
    if (n) {
      items.push({
        severity: 'high',
        title: `${group}: ${n} of ${total} runs failed`,
        detail: 'See the errors in the failed traces.',
        traces: { ...variantFilter(group), status: 'error' },
      });
    }
  });

  // Against the baseline. A quality regression is always worth a look, with its cost changes
  // beside it. A cost increase is not, when it bought a better quality score: that is a
  // trade-off (the variant map shows it). Configurations that cost clearly more for no better
  // quality are listed together, so a sweep of pricier settings doesn't fill the list.
  const groups = [...new Set(records.map(r => groupOf(r.params)))];
  const hasQualityScore = records.some(r => r.metrics[QUALITY_SCORE] !== undefined);
  const describe = (c: MetricChange) =>
    `${changeName(c.metric)} ${formatValue(c.metric, c.baseline!.mean)} → ${formatValue(c.metric, c.candidate!.mean)}`;
  const costlier: Array<{ group: string; increases: MetricChange[] }> = [];

  if (groups.includes(baseline)) {
    groups.filter(g => g !== baseline).sort().forEach(group => {
      const changes = compareToBaseline(records, param, baseline, group, metrics);
      const regressed = changes.filter(c => c.verdict === 'regressed' && c.baseline && c.candidate);
      const qualityDrops = regressed.filter(c => isScoreMetric(c.metric));
      const costUps = regressed
        .filter(c => !isScoreMetric(c.metric) && relativeIncrease(c) >= appSettings.attentionCostIncrease)
        .sort((a, b) => relativeIncrease(b) - relativeIncrease(a));

      if (qualityDrops.length) {
        const names = qualityDrops.map(c => changeName(c.metric));

        items.push({
          severity: qualityDrops.some(c => isSafetyEval(c.metric)) ? 'high' : 'medium',
          traces: { ...variantFilter(group), status: 'failing', check: checkName(qualityDrops[0].metric) },
          title: `${group}: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''} regressed`,
          detail: [...qualityDrops.map(describe), ...costUps.map(c => `${changeName(c.metric)} ${formatIncrease(c)}`)].join(' · '),
        });

        return;
      }
      if (!costUps.length) return;

      // Paying more is fine when quality went up with it.
      const boughtQuality = hasQualityScore
        ? compareToBaseline(records, param, baseline, group, [QUALITY_SCORE])[0].verdict === 'improved'
        : changes.some(c => isScoreMetric(c.metric) && c.verdict === 'improved');

      if (!boughtQuality) costlier.push({ group, increases: costUps });
    });
  }

  if (costlier.length) {
    costlier.sort((a, b) => relativeIncrease(b.increases[0]) - relativeIncrease(a.increases[0]));
    const shown = costlier.slice(0, MAX_COSTLIER_LISTED);
    const one = costlier.length === 1;

    items.push({
      severity: 'medium',
      traces: param === groupParam() ? { variants: costlier.map(c => c.group) } : {},
      title: one
        ? `${costlier[0].group}: costs more than ${baseline}, no better quality`
        : `${costlier.length} configurations cost more than ${baseline}, no better quality`,
      detail: shown
        .map(({ group, increases }) => `${one ? '' : `${group}: `}${increases.map(c => `${changeName(c.metric)} ${formatIncrease(c)}`).join(', ')}`)
        .join(' · ')
        + (costlier.length > shown.length ? ` · +${costlier.length - shown.length} more` : ''),
    });
  }

  // Cases that fail a check in most configurations: whatever is tuned, these stay wrong, which
  // points at the case (a hard or mislabelled item) or a blind spot shared by every setting.
  // A case fails in a configuration when its mean there is below the pass mark.
  const evals = metrics.filter(isScoreMetric);
  const byCase = new Map<string, RunRecord[]>();
  const caseItems: Array<AttentionItem & { share: number }> = [];

  records.forEach(r => {
    const caseId = r.params[caseParam()];

    if (caseId) byCase.set(caseId, [...(byCase.get(caseId) ?? []), r]);
  });
  byCase.forEach((runs, caseId) => {
    evals.forEach(metric => {
      const scored = runs.filter(r => r.metrics[metric] !== undefined);
      const failingRuns = scored.filter(r => r.metrics[metric] < evalPassMark(metric)).length;
      const perConfig = new Map<string, number[]>();

      scored.forEach(r => perConfig.set(groupOf(r.params), [...(perConfig.get(groupOf(r.params)) ?? []), r.metrics[metric]]));
      const configs = perConfig.size;
      const failingConfigs = [...perConfig.values()]
        .filter(values => values.reduce((a, b) => a + b, 0) / values.length < evalPassMark(metric)).length;
      const share = configs ? failingConfigs / configs : 0;

      if (
        scored.length >= 2
        && failingRuns / scored.length >= appSettings.attentionFailShare
        && share > appSettings.attentionConfigShare
      ) {
        const where = configs === 1
          ? ''
          : failingConfigs === configs ? `in all ${configs} configurations, ` : `in ${failingConfigs} of ${configs} configurations, `;

        caseItems.push({
          share,
          severity: isSafetyEval(metric) ? 'high' : 'medium',
          title: `Case "${caseId}" fails ${evalLabel(metric).toLowerCase()}`,
          traces: { cases: [caseId], check: checkName(metric) },
          detail: `${where}${failingRuns} of ${scored.length} runs`,
        });
      }
    });
  });
  // Worst first: the cases that fail almost everywhere.
  caseItems.sort((a, b) => b.share - a.share).forEach(({ share: _share, ...item }) => items.push(item));

  return items.sort((a, b) => Number(a.severity === 'medium') - Number(b.severity === 'medium'));
}
