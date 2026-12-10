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

/** Runs Shapley attribution plus a remove-the-top-document check on a trace's retrieved documents. Slow: 2^N model calls. */
export const explainTrace = (traceId: string) =>
  api
    .post<RawResponse>(`/rag-explainability/traces/${encodeURIComponent(traceId)}`, null, { timeout: 0 })
    .then(r => parseTraceAttribution(r.data));

/** Model calls one run makes: every subset of the documents, plus the counterfactual's two answers. */
export const attributionCalls = (documents: number) => 2 ** documents + 2;

export const MAX_ATTRIBUTION_DOCUMENTS = 8;
