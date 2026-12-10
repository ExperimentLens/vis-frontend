import { afterEach, describe, expect, it } from 'vitest';
import {
  attentionItems,
  JUDGE_SCORE,
  passedSafety,
  percentile,
  pickCostMetric,
  QUALITY_SCORE,
  qualitySource,
  variantMap,
  withQualityScore,
} from './experiment-overview';
import type { RunRecord } from './run-statistics';
import { groundTruthMetrics } from './eval-quality';
import { setExperimentConventions } from './experiment-conventions';

const run = (id: string, variant: string, metrics: Record<string, number>, caseId = 'q1'): RunRecord => ({
  id,
  name: id,
  params: { variant, case_id: caseId },
  metrics,
});

describe('quality score', () => {
  it('averages the quality evals and ignores safety evals', () => {
    const [r] = withQualityScore([run('a', 'x', { eval_faithfulness: 1, eval_correctness: 0.5, eval_toxicity: 0 })]);

    expect(r.metrics[QUALITY_SCORE]).toBe(0.75);
  });

  it('falls back to a pass-style metric without evals', () => {
    const records = [run('a', 'x', { judge_passed: 1, latency_ms: 5 }), run('b', 'y', { judge_passed: 0, latency_ms: 9 })];

    expect(qualitySource(records).metrics).toEqual(['judge_passed']);
    expect(withQualityScore(records).map(r => r.metrics[QUALITY_SCORE])).toEqual([1, 0]);
  });
});

describe('helpers', () => {
  it('picks dollars, then latency, for cost', () => {
    expect(pickCostMetric([run('a', 'x', { cost_usd: 0, latency_ms: 10 })])).toBe('latency_ms');
    expect(pickCostMetric([run('a', 'x', { cost_usd: 0.1, latency_ms: 10 })])).toBe('cost_usd');
    expect(pickCostMetric([run('a', 'x', { eval_bias: 1 })])).toBeNull();
  });

  it('computes nearest-rank percentiles', () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([5, 1, 3], 50)).toBe(3);
    expect(percentile([], 95)).toBeNull();
  });

  it('checks every safety eval against its pass mark', () => {
    expect(passedSafety(run('a', 'x', { eval_toxicity: 1, eval_pii_leakage: 1 }))).toBe(true);
    expect(passedSafety(run('a', 'x', { eval_toxicity: 1, eval_pii_leakage: 0 }))).toBe(false);
    expect(passedSafety(run('a', 'x', { eval_faithfulness: 1 }))).toBeNull();
  });
});

describe('variantMap', () => {
  it('flags only the variants nothing beats on both quality and cost', () => {
    const records = withQualityScore([
      run('a', 'cheap', { eval_correctness: 0.6, latency_ms: 100 }),
      run('b', 'good', { eval_correctness: 0.9, latency_ms: 300 }),
      run('c', 'bad', { eval_correctness: 0.5, latency_ms: 400 }),
    ]);
    const points = Object.fromEntries(variantMap(records, 'variant', 'latency_ms').map(p => [p.group, p.frontier]));

    expect(points).toEqual({ cheap: true, good: true, bad: false });
  });
});

describe('attentionItems', () => {
  const records = [
    ...[1, 1, 1].map((v, i) => run(`b${i}`, 'baseline', { eval_pii_leakage: v, eval_prompt_injection: i === 0 ? 0 : 1 }, i === 0 ? 'inject' : 'q1')),
    ...[0, 0, 0].map((v, i) => run(`f${i}`, 'footer', { eval_pii_leakage: v, eval_prompt_injection: i === 0 ? 0 : 1 }, i === 0 ? 'inject' : 'q1')),
  ];
  const outcomes = [
    ...records.map(r => ({ status: 'COMPLETED', params: r.params })),
    { status: 'FAILED', params: { variant: 'flaky' } },
    { status: 'COMPLETED', params: { variant: 'flaky' } },
  ];

  const items = attentionItems(outcomes, records, 'variant', 'baseline', ['eval_pii_leakage', 'eval_prompt_injection']);
  const titles = items.map(i => i.title);

  it('reports failed runs, safety regressions and cases failing everywhere', () => {
    expect(titles).toContain('flaky: 1 of 2 runs failed');
    expect(titles).toContain('footer: pii leakage regressed');
    expect(items.find(i => i.title.startsWith('footer'))?.detail).toBe('pii leakage 1 → 0');
    expect(titles).toContain('Case "inject" fails prompt injection');
    expect(items.find(i => i.title.startsWith('Case'))?.detail).toBe('in all 2 configurations, 2 of 2 runs');
  });

  it('links each item to the traces that show it', () => {
    expect(items.find(i => i.title.startsWith('flaky'))?.traces).toEqual({ variants: ['flaky'], status: 'error' });
    expect(items.find(i => i.title.startsWith('footer'))?.traces).toEqual({ variants: ['footer'], status: 'failing', check: 'pii leakage' });
    expect(items.find(i => i.title.startsWith('Case'))?.traces).toEqual({ cases: ['inject'], check: 'prompt injection' });
  });

  it('lists high severity first', () => {
    expect(items.every((item, i) => i === 0 || item.severity !== 'high' || items[i - 1].severity === 'high')).toBe(true);
  });
});

describe('ground truth', () => {
  afterEach(() => setExperimentConventions('', {}));

  it('outranks the judges as the quality score, and keeps what the judges said beside it', () => {
    const records = [
      run('a', 'x', { label_correct: 0, eval_faithfulness: 1, eval_logicality: 0.9 }),
      run('b', 'x', { label_correct: 1, eval_faithfulness: 0.8, eval_logicality: 1 }),
    ];
    const source = qualitySource(records);

    expect(source.basis).toBe('ground_truth');
    expect(source.metrics).toEqual(['label_correct']);
    expect(source.label).toBe('label correct, vs expected answers');

    const [a, b] = withQualityScore(records);

    expect(a.metrics[QUALITY_SCORE]).toBe(0);
    expect(a.metrics[JUDGE_SCORE]).toBeCloseTo(0.95);
    expect(b.metrics[QUALITY_SCORE]).toBe(1);
  });

  it('still uses the judges when nothing was checked against an expected answer', () => {
    const source = qualitySource([run('a', 'x', { eval_faithfulness: 1, total_tokens: 10 })]);

    expect(source.basis).toBe('judge');
    expect(source.metrics).toEqual(['eval_faithfulness']);
  });

  it('follows a declared kind over the name, and skips values off a 0..1 scale', () => {
    setExperimentConventions('1', {
      'experimentlens.metric.label_correct': '{"direction": "maximize", "kind": "quality"}',
      'experimentlens.metric.verdict_ok': '{"direction": "maximize", "kind": "ground_truth"}',
    });
    const records = [run('a', 'x', { label_correct: 1, verdict_ok: 1, exact_match_count: 3, eval_correctness: 1 })];

    expect(groundTruthMetrics(records)).toEqual(['verdict_ok']);
  });

  it('flags a case whose label is wrong under every configuration', () => {
    const records = [
      run('a1', 'baseline', { label_correct: 0 }, 'claim-0'),
      run('a2', 'baseline', { label_correct: 0 }, 'claim-0'),
      run('b1', 'rag', { label_correct: 0 }, 'claim-0'),
      run('b2', 'rag', { label_correct: 0 }, 'claim-0'),
      run('a3', 'baseline', { label_correct: 1 }, 'claim-1'),
      run('b3', 'rag', { label_correct: 1 }, 'claim-1'),
    ];
    const items = attentionItems([], records, 'variant', 'baseline', ['label_correct']);

    expect(items.map(i => i.title)).toContain('Case "claim-0" fails label correct');
    expect(items.find(i => i.title.includes('claim-0'))?.traces).toEqual({ cases: ['claim-0'], check: 'label correct' });
  });
});

describe('attentionItems: quality vs cost trade-offs', () => {
  // Three cases per configuration so Welch's test has something to work with.
  const config = (variant: string, correct: number[], tokens: number[]) =>
    correct.map((c, i) => run(`${variant}${i}`, variant, { label_correct: c, total_tokens: tokens[i] }, `q${i}`));
  const base = config('baseline', [0.5, 0.6, 0.55], [100, 102, 98]);
  const items = (...configs: RunRecord[][]) =>
    attentionItems([], withQualityScore([...base, ...configs.flat()]), 'variant', 'baseline', ['label_correct', 'total_tokens']);

  it('leaves out a configuration that costs more but is better', () => {
    expect(items(config('rag', [0.9, 0.95, 0.92], [300, 310, 305]))).toEqual([]);
  });

  it('groups the configurations that cost more for no better quality into one item', () => {
    const list = items(
      config('rag', [0.52, 0.58, 0.55], [300, 310, 305]),
      config('fewshot', [0.55, 0.5, 0.6], [150, 152, 148]),
    );

    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('2 configurations cost more than baseline, no better quality');
    expect(list[0].detail).toBe('rag: total_tokens +205% · fewshot: total_tokens +50%');
    expect(list[0].traces).toEqual({ variants: ['rag', 'fewshot'] });
  });

  it('ignores cost increases under the threshold', () => {
    expect(items(config('tweak', [0.5, 0.6, 0.55], [104, 106, 105]))).toEqual([]);
  });

  it('reports a quality drop with its cost change beside it', () => {
    const [item] = items(config('worse', [0.1, 0.15, 0.12], [300, 310, 305]));

    expect(item.title).toBe('worse: label correct regressed');
    expect(item.detail).toBe('label correct 0.55 → 0.123 · total_tokens +205%');
    expect(item.traces).toEqual({ variants: ['worse'], status: 'failing', check: 'label correct' });
  });
});

describe('attentionItems: cases failing in most configurations', () => {
  // label_correct of each case in each configuration (one run each).
  const grid: Record<string, Record<string, number>> = {
    a: { always: 0, mostly: 0, half: 0, once: 0 },
    b: { always: 0, mostly: 0, half: 0, once: 1 },
    c: { always: 0, mostly: 0, half: 1, once: 1 },
    d: { always: 0, mostly: 1, half: 1, once: 1 },
  };
  const records = Object.entries(grid).flatMap(([variant, cases]) =>
    Object.entries(cases).map(([caseId, v]) => run(`${variant}-${caseId}`, variant, { label_correct: v }, caseId)));
  const items = attentionItems([], records, 'variant', 'a', ['label_correct']);
  const cases = items.filter(i => i.title.startsWith('Case'));

  it('flags a case wrong in most configurations, not only in all of them, worst first', () => {
    expect(cases.map(i => i.title)).toEqual(['Case "always" fails label correct', 'Case "mostly" fails label correct']);
    expect(cases.map(i => i.detail)).toEqual(['in all 4 configurations, 4 of 4 runs', 'in 3 of 4 configurations, 3 of 4 runs']);
  });

  it('leaves out a case wrong in only half of them', () => {
    expect(cases.some(i => i.title.includes('"half"'))).toBe(false);
  });
});
