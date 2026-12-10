import { afterEach, describe, expect, it } from 'vitest';
import { evaluatorKey, evaluatorScopeData, scopedBaseline, scopeToEvaluator } from './evaluator-scope';
import { costMetrics, evaluatorParams, isEvaluatorMetric, setExperimentConventions } from './experiment-conventions';
import type { RunRecord } from './run-statistics';

const run = (id: string, params: Record<string, string>, score: number): RunRecord => ({
  id,
  name: id,
  params,
  metrics: { score },
});

/** 2 models x 2 judges, 3 cases each. The lenient judge adds 0.4; the model only 0.05. */
const sweep = (): RunRecord[] => {
  const records: RunRecord[] = [];

  ['m1', 'm2'].forEach((model, mi) => ['strict', 'lenient'].forEach((judge, ji) => ['c1', 'c2', 'c3'].forEach((c, ci) => {
    records.push(run(`${model}-${judge}-${c}`, {
      variant: `${model}_${judge}`,
      model,
      judge_model: judge,
      case_id: c,
    }, 0.4 + ji * 0.4 + mi * 0.05 + ci * 0.01));
  })));

  return records;
};

describe('evaluator params', () => {
  afterEach(() => setExperimentConventions('', {}));

  it('guesses judge-like names when nothing is declared', () => {
    setExperimentConventions('1', {});
    expect(evaluatorParams(['model', 'judge_model', 'grader', 'eval_prompt', 'top_k', 'case_id', 'judgement_style']))
      .toEqual(['judge_model', 'grader', 'eval_prompt']);
  });

  it('uses the declared list, even an empty one', () => {
    setExperimentConventions('2', { 'experimentlens.eval_params': '["rubric"]' });
    expect(evaluatorParams(['judge_model', 'rubric'])).toEqual(['rubric']);

    setExperimentConventions('3', { 'experimentlens.eval_params': '[]' });
    expect(evaluatorParams(['judge_model'])).toEqual([]);

    setExperimentConventions('4', { 'experimentlens.eval_params': 'rubric, judge_model' });
    expect(evaluatorParams(['judge_model', 'rubric', 'model'])).toEqual(['judge_model', 'rubric']);
  });

  it("keeps the evaluator's cost out of the system's cost metrics", () => {
    setExperimentConventions('5', {
      'experimentlens.metric.total_tokens': '{"direction": "minimize", "kind": "cost"}',
      'experimentlens.metric.judge_tokens': '{"direction": "minimize", "kind": "cost"}',
      'experimentlens.metric.grading_ms': '{"direction": "minimize", "kind": "evaluation"}',
    });
    expect(isEvaluatorMetric('judge_tokens')).toBe(true);
    expect(isEvaluatorMetric('grading_ms')).toBe(true);
    expect(isEvaluatorMetric('eval_faithfulness')).toBe(false);
    expect(isEvaluatorMetric('total_tokens')).toBe(false);
    expect(costMetrics(() => true)).toEqual(['total_tokens']);
  });
});

describe('evaluator scope', () => {
  afterEach(() => setExperimentConventions('', {}));

  it("defaults to the baseline's judge and keeps only its records", () => {
    setExperimentConventions('1', { 'experimentlens.baseline': 'm1_lenient' });
    const records = sweep();
    const data = evaluatorScopeData(records);

    expect(data.params).toEqual(['judge_model']);
    expect(data.options).toEqual(['lenient', 'strict']);
    expect(data.defaultOption).toBe('lenient');

    const scoped = scopeToEvaluator(records, data.params, 'strict');

    expect(scoped).toHaveLength(6);
    expect(scoped.every(r => r.params.judge_model === 'strict')).toBe(true);
  });

  it('leaves the records alone when the evaluator does not vary', () => {
    setExperimentConventions('2', {});
    const records = sweep().filter(r => r.params.judge_model === 'strict');
    const data = evaluatorScopeData(records);

    expect(data.params).toEqual([]);
    expect(scopeToEvaluator(records, data.params, data.defaultOption)).toBe(records);
  });

  it("maps the declared baseline to the same settings under another judge", () => {
    setExperimentConventions('5', { 'experimentlens.baseline': 'm1_lenient' });
    const records = sweep();
    const strict = scopeToEvaluator(records, ['judge_model'], 'strict');
    const lenient = scopeToEvaluator(records, ['judge_model'], 'lenient');

    expect(scopedBaseline(records, lenient, ['judge_model'], 'variant', ['m1_lenient', 'm2_lenient'])).toBe('m1_lenient');
    expect(scopedBaseline(records, strict, ['judge_model'], 'variant', ['m1_strict', 'm2_strict'])).toBe('m1_strict');
    // Grouped by another param, no baseline is declared for it: the first group, as before.
    expect(scopedBaseline(records, strict, ['judge_model'], 'model', ['m1', 'm2'])).toBe('m1');
  });

  it('joins several evaluator params into one setup', () => {
    expect(evaluatorKey({ judge_model: 'a', judge_prompt: 'p1' }, ['judge_model', 'judge_prompt'])).toBe('a · p1');
  });

});
