import { describe, expect, it } from 'vitest';
import { counterfactualOutcome, nearTie, verdictOf } from './attribution-insights';

const GREEN_A = 'Label: not_greenwashing\nJustification: The claim, "Oatly generates 73% less CO2e VS cows milk," is specific.';
const GREEN_B = 'Label: not_greenwashing\nJustification: The claim is quantifiable, using a specific percentage (73%).';

describe('verdictOf', () => {
  it('reads Label: lines, markdown bold and JSON', () => {
    expect(verdictOf(GREEN_A)).toBe('not_greenwashing');
    expect(verdictOf('**Verdict:** Greenwashing.')).toBe('greenwashing');
    expect(verdictOf('{"label": "Yes", "reason": "x"}')).toBe('yes');
  });

  it('ignores free text and long "Answer:" paragraphs', () => {
    expect(verdictOf('Yes, there is a support guide [4].')).toBeNull();
    expect(verdictOf(`Answer: ${'word '.repeat(30)}`)).toBeNull();
  });
});

describe('counterfactualOutcome', () => {
  it('keeps a reworded justification with the same label as the same verdict', () => {
    expect(counterfactualOutcome(GREEN_A, GREEN_B, true)).toEqual({ kind: 'verdict-same', verdict: 'not_greenwashing' });
  });

  it('reports a flipped label', () => {
    expect(counterfactualOutcome(GREEN_A, 'Label: greenwashing\nJustification: vague.', true))
      .toEqual({ kind: 'verdict-flipped', before: 'not_greenwashing', after: 'greenwashing' });
  });

  it('falls back to the text comparison for free-text answers', () => {
    expect(counterfactualOutcome('Yes [4]', 'No mention', true)).toEqual({ kind: 'text-changed' });
  });
});

describe('nearTie', () => {
  const share = (s: number) => s;

  it('flags the top two when within 5 points', () => {
    expect(nearTie([{ score: 0.2 }, { score: 0.32 }, { score: 0.3 }], share)?.map(c => c.score)).toEqual([0.32, 0.3]);
  });

  it('is null when the top document clearly leads', () => {
    expect(nearTie([{ score: 0.43 }, { score: 0.35 }], share)).toBeNull();
  });
});
