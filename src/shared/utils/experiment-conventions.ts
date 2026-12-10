/**
 * What the SDK declared about the open experiment, read from its MLflow experiment tags:
 *
 *   experimentlens.metric.<name>  {"pass": 0.75, "direction": "maximize", "kind": "safety"}
 *   experimentlens.group_param    param that names a configuration (SDK: "variant")
 *   experimentlens.case_param     param that names a dataset case (SDK: "case_id")
 *   experimentlens.eval_params    params of the evaluation, not of the system under test (JSON list, e.g. ["judge_model"])
 *   experimentlens.baseline       configuration to compare others against
 *   experimentlens.run_unit       "case" (a run is one case) or "dataset" (a run holds a dataset, one trace per case)
 *
 * Every getter falls back to the old naming conventions, so experiments logged without
 * these tags (older SDK, plain MLflow) behave as before. Set once per loaded experiment.
 */
/**
 * `ground_truth`: checked against an expected answer without a judge (label accuracy, exact match).
 * `check`: any other deterministic check, not a verdict on the answer (citation validity, retrieval recall).
 * `evaluation`: what measuring cost (e.g. judge_tokens), not what the system under test cost.
 */
export type MetricKind = 'ground_truth' | 'quality' | 'safety' | 'check' | 'cost' | 'evaluation' | 'other';

export interface MetricDefinition {
  pass?: number;
  direction?: 'maximize' | 'minimize';
  kind?: MetricKind;
}

const METRIC_TAG_PREFIX = 'experimentlens.metric.';

/** Cost-like metrics the SDK logs by default; used when the experiment declares none. */
export const DEFAULT_COST_METRICS = ['latency_ms', 'cost_usd', 'total_tokens'];

let tags: Record<string, string> = {};
let metricDefs: Record<string, MetricDefinition> = {};
let experimentId = '';

export function setExperimentConventions(id: string, experimentTags: Record<string, string> | undefined) {
  experimentId = id;
  tags = experimentTags ?? {};
  metricDefs = {};
  Object.entries(tags).forEach(([key, value]) => {
    if (!key.startsWith(METRIC_TAG_PREFIX)) return;
    try {
      metricDefs[key.slice(METRIC_TAG_PREFIX.length)] = JSON.parse(value) as MetricDefinition;
    } catch {
      // A malformed tag just falls back to the name-based guess.
    }
  });
}

export const metricDefinition = (metric: string): MetricDefinition | undefined => metricDefs[metric];

export const groupParam = () => tags['experimentlens.group_param'] || 'variant';

export const caseParam = () => tags['experimentlens.case_param'] || 'case_id';

/** Names of the evaluator side of an experiment: judge_model, grader, eval_model, scorer_prompt, judge_tokens… */
const EVALUATOR_NAME = /(^|_)(judge|judges|grader|evaluator|scorer|eval)(_|$)/i;

function declaredEvalParams(): string[] | null {
  const raw = tags['experimentlens.eval_params'];

  if (raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);

    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // Not JSON: read it as a comma-separated list.
  }

  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * Params among `params` that set up the evaluation (which judge, which grading prompt)
 * rather than the system under test. Scores given under different values of these are
 * not comparable. The declared list wins, even when empty; otherwise names are guessed.
 */
export function evaluatorParams(params: string[]): string[] {
  const declared = declaredEvalParams();

  return params.filter(p => (declared ? declared.includes(p) : EVALUATOR_NAME.test(p)) && p !== caseParam());
}

/** Names of metrics that compare the output with an expected answer: label_correct, accuracy, exact_match, f1… */
const GROUND_TRUTH_NAME = /(^|_)(correct|accuracy|exact_match|em|f1|match)(_|$)/i;

/**
 * A metric scored against the expected answer rather than by an LLM judge. A declared kind
 * wins; otherwise the name decides. eval_* metrics are judge scores, never ground truth.
 */
export function isGroundTruthMetric(metric: string): boolean {
  const kind = metricDefs[metric]?.kind;

  if (kind) return kind === 'ground_truth';

  return !metric.startsWith('eval_') && !isEvaluatorMetric(metric) && GROUND_TRUTH_NAME.test(metric);
}

/** A metric of the evaluation itself, e.g. judge_tokens: not a cost of the system under test. */
export function isEvaluatorMetric(metric: string): boolean {
  if (metricDefs[metric]?.kind === 'evaluation') return true;

  // eval_* metrics are the scores themselves, not the evaluator's cost.
  return !metric.startsWith('eval_') && EVALUATOR_NAME.test(metric);
}

/**
 * "dataset" when each run evaluates a whole dataset: every case is a trace of the run, with
 * the case id in the trace metadata and the case's metrics as NUMERIC scores. Otherwise "case".
 */
export const runUnit = (): 'case' | 'dataset' => (tags['experimentlens.run_unit'] === 'dataset' ? 'dataset' : 'case');

/**
 * Cost metrics of the system under test present in the runs: declared ones when the SDK
 * wrote any, else the defaults. What the evaluation cost (judge_tokens) is left out.
 */
export function costMetrics(available: (metric: string) => boolean): string[] {
  const declared = Object.keys(metricDefs).filter(m => metricDefs[m].kind === 'cost');

  return (declared.length ? declared : DEFAULT_COST_METRICS).filter(m => available(m) && !isEvaluatorMetric(m));
}

const baselineKey = () => `experimentlens.baseline.${experimentId}`;

/** The baseline the user picked in this browser, else the SDK's, else a group named "baseline"; undefined if none. */
export function declaredBaseline(groups: string[]): string | undefined {
  let saved: string | null = null;

  try {
    saved = localStorage.getItem(baselineKey());
  } catch {
    // Storage blocked: fall through to the experiment's own default.
  }

  return [saved, tags['experimentlens.baseline'], 'baseline'].find((b): b is string => Boolean(b) && groups.includes(b as string));
}

/** The declared baseline, else the first group. */
export function preferredBaseline(groups: string[]): string {
  return declaredBaseline(groups) ?? groups[0] ?? '';
}

export function saveBaseline(group: string) {
  try {
    localStorage.setItem(baselineKey(), group);
  } catch {
    // Not persisted; the choice still applies for this visit.
  }
}
