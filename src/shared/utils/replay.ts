import type { Observation } from '../models/observability/observation';

export interface ReplayMessage {
  role: string;
  content: string;
}

/** What a replay can resend: the recorded messages, or a prompt sent as one user message. */
export type ReplayableCall =
  | { kind: 'messages'; messages: ReplayMessage[] }
  | { kind: 'prompt'; prompt: string };

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Message content as editable text: a string, or the text parts of a content-part list. */
export const contentText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(part => (typeof part === 'string' ? part : isRec(part) && typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n');
  }

  return content === null || content === undefined ? '' : JSON.stringify(content);
};

// The SDK's messages_to_prompt: "system: ...\n\nuser: ...", one block per message.
const FLATTENED_ROLE = /(?:^|\n\n)(system|developer|user|assistant|tool): /g;

/**
 * The messages behind a prompt the SDK flattened with messages_to_prompt (as vis-api's
 * ReplayCall.splitFlattened does), or null for any other prompt.
 */
export const splitFlattened = (prompt: string): ReplayMessage[] | null => {
  const matches = [...prompt.matchAll(FLATTENED_ROLE)];

  if (matches.length === 0 || matches[0].index !== 0) return null;

  return matches.map((m, i) => ({
    role: m[1],
    content: prompt.slice((m.index ?? 0) + m[0].length, i + 1 < matches.length ? matches[i + 1].index : undefined),
  }));
};

/**
 * The call behind a generation, as vis-api's ReplayCall reads it: the messages (a bare list, as
 * wrappers and OpenTelemetry record them, or the SDK's `messages`) win over a flattened `prompt`.
 */
export const replayableCall = (obs: Observation): ReplayableCall | null => {
  const input = obs.input as unknown;
  const candidate = isRec(input) ? input.messages : input;

  if (Array.isArray(candidate) && candidate.length > 0 && candidate.every(m => isRec(m) && typeof m.role === 'string')) {
    return { kind: 'messages', messages: (candidate as Rec[]).map(m => ({ role: m.role as string, content: contentText(m.content) })) };
  }

  const prompt = typeof input === 'string' ? input : isRec(input) && typeof input.prompt === 'string' ? input.prompt : '';

  if (!prompt.trim()) return null;

  const split = splitFlattened(prompt);

  return split ? { kind: 'messages', messages: split } : { kind: 'prompt', prompt };
};
