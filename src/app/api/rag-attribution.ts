import { api } from './api';

/** One retrieved document's Shapley value: how much it moved the answer (negative = it pulled the other way). */
export interface ChunkAttribution {
  /** 1-based, as the answer cites it with `[n]`. */
  index: number;
  label: string;
  source: string;
  text: string;
  score: number;
}

export interface AttributionCounterfactual {
  /** 1-based index of the document that was removed. */
  removedIndex: number | null;
  originalAnswer: string;
  counterfactualAnswer: string;
  changed: boolean;
  similarity: number;
}

export interface TraceAttribution {
  /** The answer the model gave while being attributed (regenerated, so it can differ from the traced one). */
  output: string;
  chunks: ChunkAttribution[];
  counterfactual: AttributionCounterfactual | null;
  model: string;
  traceAnswer: string;
  notes: string[];
}

interface RawEntry { chunkLabel?: string; source?: string; text?: string; score?: number }
interface RawResponse {
  explanation?: {
    ragOutput?: string;
    ragAttribution?: RawEntry[];
    ragCounterfactual?: { topChunkLabel?: string; originalAnswer?: string; counterfactualAnswer?: string; changed?: boolean; similarityScore?: number };
  };
  model?: string;
  traceAnswer?: string;
  notes?: string[];
}

/** The service labels documents `chunk_<0-based index> (<source>)`. */
const indexOf = (label: string | undefined): number | null => {
  const m = /^chunk_(\d+)/.exec(label ?? '');

  return m ? Number(m[1]) + 1 : null;
};

/** The gRPC JSON leaves out zero and false fields, so every field gets its default here. */
export const parseTraceAttribution = (raw: RawResponse): TraceAttribution => {
  const e = raw.explanation ?? {};
  const cf = e.ragCounterfactual;

  return {
    output: e.ragOutput ?? '',
    chunks: (e.ragAttribution ?? []).map((c, i) => ({
      index: indexOf(c.chunkLabel) ?? i + 1,
      label: c.chunkLabel ?? `chunk_${i}`,
      source: c.source ?? '',
      text: c.text ?? '',
      score: c.score ?? 0,
    })),
    counterfactual: cf
      ? {
        removedIndex: indexOf(cf.topChunkLabel),
        originalAnswer: cf.originalAnswer ?? '',
        counterfactualAnswer: cf.counterfactualAnswer ?? '',
        changed: cf.changed ?? false,
        similarity: cf.similarityScore ?? 0,
      }
      : null,
    model: raw.model ?? '',
    traceAnswer: raw.traceAnswer ?? '',
    notes: raw.notes ?? [],
  };
};

export type AttributionState = 'none' | 'queued' | 'running' | 'done' | 'failed';

/** A trace's attribution run, as vis-api reports it while it queues, runs and finishes. */
export interface AttributionJob {
  traceId: string;
  state: AttributionState;
  documents?: number;
  expectedCalls?: number;
  /** From the measured time per model call of earlier runs. */
  estimatedSeconds?: number;
  /** Runs that go before this one, while queued. */
  ahead?: number;
  elapsedSeconds?: number;
  result?: TraceAttribution;
  message?: string;
}

type RawJob = Omit<AttributionJob, 'result'> & { result?: RawResponse };

const parseJob = (raw: RawJob): AttributionJob => ({ ...raw, result: raw.result ? parseTraceAttribution(raw.result) : undefined });

const path = (traceId: string) => `/rag-explainability/traces/${encodeURIComponent(traceId)}/attribution`;

/** The trace's run or stored result; state 'none' when there is neither. */
export const getAttribution = (traceId: string) =>
  api.get<RawJob>(path(traceId)).then(r => parseJob(r.data));

/** Starts a background run (or joins the one going); rerun ignores a stored result. */
export const startAttribution = (traceId: string, rerun = false) =>
  api.post<RawJob>(path(traceId), null, { params: rerun ? { rerun: true } : undefined }).then(r => parseJob(r.data));

// Mirrors rag_attribution.py and TraceAttributionService.expectedCalls: exact Shapley values up to
// 5 documents (2^n calls), then shared random orderings within a budget; +2 for the counterfactual.
const EXACT_MAX_DOCUMENTS = 5;
const SAMPLED_CALL_BUDGET = 48;

export const isSampled = (documents: number) => documents > EXACT_MAX_DOCUMENTS;

/** Model calls one run makes. */
export const attributionCalls = (documents: number) => {
  if (!isSampled(documents)) {
    return 2 ** documents + 2;
  }
  const orderings = Math.max(2, Math.floor((SAMPLED_CALL_BUDGET - 2) / Math.max(1, documents - 1)));

  return orderings * (documents - 1) + 2 + 2;
};

export const MAX_ATTRIBUTION_DOCUMENTS = 12;
