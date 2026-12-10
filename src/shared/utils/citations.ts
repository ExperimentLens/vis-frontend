import type { TraceDetail } from '../models/observability/trace-detail';

/** One document a retriever span returned; `index` is its 1-based position, as `[n]` cites it. */
export interface RetrievedDoc {
  index: number;
  content: string;
  title?: string;
  source?: string;
  docId?: string;
}

export type AnswerPart = { text: string } | { cites: number[]; raw: string };

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

const str = (...values: unknown[]): string | undefined => {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }

  return undefined;
};

// Retriever outputs seen in practice: a list of strings; a list of {content|page_content|text,
// title, source, doc_id} (LangChain Documents keep the extras under `metadata`); OpenInference's
// {document: {content, id, metadata}}; any of those wrapped in {documents|docs|results}.
const toDoc = (item: unknown, index: number): RetrievedDoc | null => {
  if (typeof item === 'string') return item.trim() ? { index, content: item } : null;
  if (!isRec(item)) return null;

  const inner = isRec(item.document) ? item.document : item;
  const meta = isRec(inner.metadata) ? inner.metadata : {};
  const content = str(inner.content, inner.page_content, inner.pageContent, inner.text, inner.chunk);

  if (!content) return null;

  return {
    index,
    content,
    title: str(inner.title, meta.title, meta.name),
    source: str(inner.source, inner.url, meta.source, meta.url, meta.file_path),
    docId: str(inner.doc_id, inner.id, meta.doc_id, meta.id),
  };
};

export const parseRetrieverOutput = (output: unknown): RetrievedDoc[] => {
  let items: unknown = output;

  if (isRec(output)) items = output.documents ?? output.docs ?? output.results ?? output.chunks;
  if (!Array.isArray(items)) return [];

  const docs = items.map((item, i) => toDoc(item, i + 1));

  // All or nothing: dropping an unreadable item would shift every later number.
  return docs.every((d): d is RetrievedDoc => d !== null) ? docs : [];
};

/**
 * The documents the answer's `[n]` refers to: the last retriever span with readable documents,
 * since the final answer is written from the most recent retrieval. Assumes the prompt listed
 * them in retrieval order, as `[1]`, `[2]`… — the usual RAG prompt.
 */
export const retrievedDocs = (t: TraceDetail): RetrievedDoc[] => {
  const retrievers = t.observations
    .filter(o => (o.type ?? '').toUpperCase() === 'RETRIEVER')
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

  for (let i = retrievers.length - 1; i >= 0; i--) {
    const docs = parseRetrieverOutput(retrievers[i].output);

    if (docs.length > 0) return docs;
  }

  return [];
};

// [1]  [1, 2]  [1-3]  [2–4, 6]. Bounded so a stray "[2024]" isn't read as a citation.
const CITATION = /\[(\d{1,3}(?:\s*[-–]\s*\d{1,3})?(?:\s*,\s*\d{1,3}(?:\s*[-–]\s*\d{1,3})?)*)\]/g;
const MAX_RANGE = 50;

const expand = (group: string): number[] =>
  group.split(',').flatMap(part => {
    const [a, b] = part.split(/[-–]/).map(s => Number(s.trim()));

    if (b === undefined) return [a];
    if (b < a || b - a > MAX_RANGE) return [a, b];

    return Array.from({ length: b - a + 1 }, (_, k) => a + k);
  });

/** The answer as plain text runs and citation markers, in order. */
export const splitCitations = (answer: string): AnswerPart[] => {
  const parts: AnswerPart[] = [];
  let last = 0;

  for (const m of answer.matchAll(CITATION)) {
    const at = m.index ?? 0;

    if (at > last) parts.push({ text: answer.slice(last, at) });
    parts.push({ cites: expand(m[1]), raw: m[0] });
    last = at + m[0].length;
  }
  if (last < answer.length) parts.push({ text: answer.slice(last) });

  return parts;
};

/** Every cited number, in first-cited order, without repeats. */
export const citedIndexes = (parts: AnswerPart[]): number[] =>
  [...new Set(parts.flatMap(p => ('cites' in p ? p.cites : [])))];

const NAME_CHARS = 60;

/** A document's display name: its title, source or id, else the start of its first line. */
export const docLabel = (d: RetrievedDoc): string => {
  const named = d.title ?? d.source ?? d.docId;

  if (named) {
    return named;
  }

  const line = d.content.split('\n').map(l => l.replace(/^[\s#*>-]+/, '').trim()).find(Boolean);

  if (!line) {
    return `Document ${d.index}`;
  }

  if (line.length <= NAME_CHARS) {
    return line;
  }

  const cut = line.slice(0, NAME_CHARS);

  return `${cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : NAME_CHARS).replace(/[\s,;:.]+$/, '')}…`;
};
