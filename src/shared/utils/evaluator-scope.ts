import { caseParam, declaredBaseline, evaluatorParams, groupParam } from './experiment-conventions';
import { NOT_SET, varyingParams } from './run-statistics';
import type { RunRecord } from './run-statistics';

/**
 * When an experiment varies its evaluator (judge_model, grading prompt…), scores given by
 * different evaluators measure different things: a lenient judge makes every config it
 * scored look better. Rankings, the baseline comparison and "what drives quality" therefore
 * look at one evaluator at a time.
 */

export interface EvaluatorScopeData {
  /** Evaluator params that vary across the records; empty when there is nothing to scope. */
  params: string[];
  /** Each distinct evaluator setup, most used first. */
  options: string[];
  /** The setup views default to: the baseline's, else the most used. */
  defaultOption: string;
}

/** One evaluator setup of a record: the values of every evaluator param, joined. */
export function evaluatorKey(params: Record<string, string>, evalParams: string[]): string {
  return evalParams.map(p => params[p] ?? NOT_SET).join(' · ');
}

export function evaluatorScopeData(records: Array<Pick<RunRecord, 'params'>>): EvaluatorScopeData {
  const params = evaluatorParams(varyingParams(records as RunRecord[]));

  if (!params.length) return { params, options: [], defaultOption: '' };

  const counts = new Map<string, number>();

  records.forEach(r => {
    const key = evaluatorKey(r.params, params);

    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  const options = [...counts.entries()].sort(([a, na], [b, nb]) => nb - na || a.localeCompare(b)).map(([key]) => key);

  // The baseline is what the others are compared against, so its evaluator is the natural one.
  const group = groupParam();
  const baseline = declaredBaseline([...new Set(records.map(r => r.params[group]).filter(Boolean))]);
  const baselineRecord = baseline ? records.find(r => r.params[group] === baseline) : undefined;

  return {
    params,
    options,
    defaultOption: baselineRecord ? evaluatorKey(baselineRecord.params, params) : options[0],
  };
}

/** The records scored by one evaluator setup; all of them when nothing is scoped. */
export function scopeToEvaluator<T extends Pick<RunRecord, 'params'>>(records: T[], evalParams: string[], option: string): T[] {
  if (!evalParams.length || !option) return records;

  return records.filter(r => evaluatorKey(r.params, evalParams) === option);
}

/**
 * The baseline among `groups` (values of `param` in the scoped records). When the declared
 * baseline was scored by another evaluator, its counterpart is used: the group whose runs
 * have the same settings, only a different evaluator. Else as `preferredBaseline`.
 */
export function scopedBaseline(
  all: Array<Pick<RunRecord, 'params'>>,
  scoped: Array<Pick<RunRecord, 'params'>>,
  evalParams: string[],
  param: string,
  groups: string[],
): string {
  const declared = declaredBaseline(groups);

  if (declared || !evalParams.length) return declared ?? groups[0] ?? '';

  const original = declaredBaseline([...new Set(all.map(r => r.params[param]).filter(Boolean))]);
  const reference = original ? all.find(r => r.params[param] === original) : undefined;

  if (reference) {
    const skip = new Set([...evalParams, param, groupParam(), caseParam()]);
    const settings = (params: Record<string, string>) => Object.keys(params).filter(k => !skip.has(k)).sort()
      .map(k => `${k}=${params[k]}`).join('\u0000');
    const match = scoped.find(r => settings(r.params) === settings(reference.params));

    if (match && groups.includes(match.params[param])) return match.params[param];
  }

  return groups[0] ?? '';
}
