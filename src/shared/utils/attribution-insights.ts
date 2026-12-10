/** How a "Label: x" style verdict is written: the key, then the value on the same line. */
const VERDICT_LINE = /^[\s*_#>-]*(label|verdict|classification|category|decision|answer)[\s*_]*:[\s*_]*([^\n]+?)[\s*_.]*$/im;
const MAX_VERDICT_CHARS = 60;
const VERDICT_KEYS = ['label', 'verdict', 'classification', 'category', 'decision'];

const clean = (v: string) => v.trim().replace(/^["'`]+|["'`]+$/g, '').toLowerCase();

/**
 * The short decision an answer states (e.g. `Label: not_greenwashing`), or null when the answer
 * is free text. "Answer:" only counts when its value is short, since it often heads a paragraph.
 */
export const verdictOf = (text: string): string | null => {
  const trimmed = text.trim();

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const key = VERDICT_KEYS.find(k => typeof obj[k] === 'string' || typeof obj[k] === 'boolean');

      return key ? clean(String(obj[key])) : null;
    } catch {
      return null;
    }
  }

  const m = VERDICT_LINE.exec(trimmed);

  if (!m || m[2].length > MAX_VERDICT_CHARS) {
    return null;
  }

  return clean(m[2]);
};

export type CounterfactualOutcome =
  | { kind: 'verdict-same'; verdict: string }
  | { kind: 'verdict-flipped'; before: string; after: string }
  | { kind: 'text-changed' }
  | { kind: 'text-same' };

/** What removing the document did: for an answer with a verdict, only a different verdict counts as a change. */
export const counterfactualOutcome = (original: string, counterfactual: string, textChanged: boolean): CounterfactualOutcome => {
  const before = verdictOf(original);
  const after = verdictOf(counterfactual);

  if (before !== null && after !== null) {
    return before === after ? { kind: 'verdict-same', verdict: before } : { kind: 'verdict-flipped', before, after };
  }

  return textChanged ? { kind: 'text-changed' } : { kind: 'text-same' };
};

/** Two documents closer than this share are too close to call with a sampled small model. */
export const TIE_MARGIN = 0.05;

/** The top two documents when their shares are within TIE_MARGIN, else null. */
export const nearTie = <T extends { score: number }>(chunks: T[], share: (score: number) => number): [T, T] | null => {
  const ranked = [...chunks].filter(c => c.score > 0).sort((a, b) => b.score - a.score);

  if (ranked.length < 2) {
    return null;
  }

  return share(ranked[0].score) - share(ranked[1].score) < TIE_MARGIN ? [ranked[0], ranked[1]] : null;
};
