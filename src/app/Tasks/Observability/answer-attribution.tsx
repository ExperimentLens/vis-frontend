import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import PsychologyAltRoundedIcon from '@mui/icons-material/PsychologyAltRounded';
import { isAxiosError } from 'axios';
import { MONO } from '../../../shared/models/observability/agentic-conventions';
import { docLabel } from '../../../shared/utils/citations';
import type { RetrievedDoc } from '../../../shared/utils/citations';
import { counterfactualOutcome, nearTie } from '../../../shared/utils/attribution-insights';
import type { CounterfactualOutcome } from '../../../shared/utils/attribution-insights';
import { MAX_ATTRIBUTION_DOCUMENTS, attributionCalls, explainTrace } from '../../api/rag-attribution';
import type { TraceAttribution } from '../../api/rag-attribution';

interface Props {
  traceId: string;
  docs: RetrievedDoc[];
  /** The 1-based documents the traced answer cites with `[n]`. */
  cited: number[];
}

/** Below this share of the total effect, a cited document barely shaped the answer. */
const BARELY_USED = 0.05;
/** At or above this share, an uncited document clearly shaped the answer. */
const CLEARLY_USED = 0.15;

const nameOf = (docs: RetrievedDoc[], i: number) => (docs[i - 1] ? docLabel(docs[i - 1]) : `Document ${i}`);

const outcomeText = (o: CounterfactualOutcome, removed: string) => {
  switch (o.kind) {
    case 'verdict-same':
      return { headline: `Without ${removed} the label stayed ${o.verdict}`, detail: 'only the wording changed' };
    case 'verdict-flipped':
      return { headline: `Without ${removed} the label flipped: ${o.before} → ${o.after}`, detail: 'this document decided the answer' };
    case 'text-changed':
      return { headline: `Without ${removed} the answer changed`, detail: null };
    case 'text-same':
      return { headline: `Without ${removed} the answer stayed the same`, detail: null };
  }
};

const errorMessage = (e: unknown) =>
  (isAxiosError(e) && (e.response?.data as { message?: string } | undefined)?.message)
  || (e instanceof Error ? e.message : 'The attribution failed.');

const Elapsed = () => {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setSeconds(s => s + 1), 1000);

    return () => clearInterval(t);
  }, []);

  return <>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</>;
};

const AnswerBlock = ({ label, text }: { label: string; text: string }) => (
  <Box sx={{ flex: 1, minWidth: 0, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block' }}>{label}</Typography>
    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', maxHeight: 180, overflow: 'auto' }}>{text || '(empty)'}</Typography>
  </Box>
);

/**
 * "Why this answer?": Shapley attribution of the answer over the retrieved documents, then the
 * answer regenerated without the most influential one. Runs on demand, since it costs 2^N model calls.
 */
export default function AnswerAttribution({ traceId, docs, cited }: Props) {
  const theme = useTheme();
  const [state, setState] = useState<{ status: 'idle' | 'running' } | { status: 'done'; result: TraceAttribution } | { status: 'error'; message: string }>({ status: 'idle' });
  const n = Math.min(docs.length, MAX_ATTRIBUTION_DOCUMENTS + 1);
  const tooMany = docs.length > MAX_ATTRIBUTION_DOCUMENTS;

  const run = () => {
    setState({ status: 'running' });
    explainTrace(traceId)
      .then(result => setState({ status: 'done', result }))
      .catch(e => setState({ status: 'error', message: errorMessage(e) }));
  };

  if (state.status !== 'done') {
    return (
      <Stack spacing={1}>
        <Typography variant="body2" color="text.secondary">
          Measures how much each retrieved document shaped the answer, by asking the model again with every subset of the documents,
          then removes the most influential one to see whether the answer changes.
        </Typography>
        {tooMany ? (
          <Alert severity="info" variant="outlined">
            This trace retrieved {docs.length} documents; attribution supports up to {MAX_ATTRIBUTION_DOCUMENTS} ({attributionCalls(MAX_ATTRIBUTION_DOCUMENTS)} model calls).
          </Alert>
        ) : (
          <Stack direction="row" spacing={1} alignItems="center">
            <Button
              size="small"
              variant="outlined"
              startIcon={state.status === 'running' ? <CircularProgress size={14} /> : <PsychologyAltRoundedIcon fontSize="small" />}
              disabled={state.status === 'running'}
              onClick={run}
            >
              {state.status === 'running' ? 'Running…' : state.status === 'error' ? 'Try again' : 'Explain'}
            </Button>
            <Typography variant="caption" color="text.secondary">
              {state.status === 'running'
                ? <><Elapsed /> elapsed · {attributionCalls(n)} model calls</>
                : `${attributionCalls(n)} model calls · minutes with a local model`}
            </Typography>
          </Stack>
        )}
        {state.status === 'error' && <Alert severity="error" variant="outlined">{state.message}</Alert>}
      </Stack>
    );
  }

  const { result } = state;
  const maxAbs = Math.max(...result.chunks.map(c => Math.abs(c.score)), 1e-9);
  const positive = result.chunks.reduce((s, c) => s + Math.max(c.score, 0), 0);
  const share = (score: number) => (positive > 0 ? Math.max(score, 0) / positive : 0);
  const rows = [...result.chunks].sort((a, b) => b.score - a.score);
  const hasCitations = cited.length > 0;
  const tie = nearTie(rows, share);
  const pct = (score: number) => `${Math.round(share(score) * 100)}%`;
  const insights = [
    ...rows.filter(c => cited.includes(c.index) && share(c.score) < BARELY_USED)
      .map(c => `[${c.index}] is cited but barely shaped the answer (${Math.round(share(c.score) * 100)}%).`),
    ...rows.filter(c => !cited.includes(c.index) && share(c.score) >= CLEARLY_USED && cited.length > 0)
      .map(c => `[${c.index}] shaped the answer (${Math.round(share(c.score) * 100)}%) but isn't cited.`),
  ];
  const cf = result.counterfactual;
  const outcome = cf && outcomeText(counterfactualOutcome(cf.originalAnswer, cf.counterfactualAnswer, cf.changed), `[${cf.removedIndex ?? '?'}]`);

  return (
    <Stack spacing={1.25}>
      <Stack spacing={0.5}>
        {rows.map(c => {
          const isCited = cited.includes(c.index);
          const name = nameOf(docs, c.index);
          const color = c.score >= 0 ? theme.palette.primary.main : theme.palette.error.main;

          return (
            <Tooltip key={c.label} placement="left" title={<Typography variant="caption" sx={{ whiteSpace: 'pre-wrap' }}>{c.text.slice(0, 280)}{c.text.length > 280 ? '…' : ''}</Typography>}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="caption" sx={{ fontFamily: MONO, fontWeight: 700, width: 26, flexShrink: 0 }}>[{c.index}]</Typography>
                <Typography variant="caption" noWrap title={name} sx={{ width: '40%', flexShrink: 0 }}>{name}</Typography>
                <Box sx={{ flex: 1, height: 10, borderRadius: 0.5, bgcolor: alpha(color, 0.1), overflow: 'hidden' }}>
                  <Box sx={{ width: `${(Math.abs(c.score) / maxAbs) * 100}%`, height: '100%', bgcolor: color }} />
                </Box>
                <Typography variant="caption" sx={{ fontFamily: MONO, width: 38, textAlign: 'right', flexShrink: 0 }}>
                  {c.score >= 0 ? `${Math.round(share(c.score) * 100)}%` : c.score.toFixed(2)}
                </Typography>
                {hasCitations && (
                  <Chip
                    size="small"
                    variant={isCited ? 'filled' : 'outlined'}
                    label={isCited ? 'cited' : 'not cited'}
                    sx={{ height: 18, fontSize: '0.6rem', width: 62, flexShrink: 0 }}
                  />
                )}
              </Stack>
            </Tooltip>
          );
        })}
        <Typography variant="caption" color="text.secondary">
          How much each document shapes the answer's wording (Shapley value over word overlap with the full answer). A red bar means the document pulled the wording away.
        </Typography>
      </Stack>

      {tie && (
        <Alert severity="info" variant="outlined" sx={{ py: 0 }}>
          No single document dominates: [{tie[0].index}] ({pct(tie[0].score)}) and [{tie[1].index}] ({pct(tie[1].score)}) are too close to call.
        </Alert>
      )}

      {insights.map(text => <Alert key={text} severity="warning" variant="outlined" sx={{ py: 0 }}>{text}</Alert>)}

      {cf && (
        <Stack spacing={0.75}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {outcome?.headline}
            <Typography component="span" variant="caption" color="text.secondary">
              {outcome?.detail ? ` · ${outcome.detail}` : ''} · word overlap {Math.round(cf.similarity * 100)}%
            </Typography>
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <AnswerBlock label="With all documents" text={cf.originalAnswer} />
            <AnswerBlock label={`Without [${cf.removedIndex ?? '?'}]`} text={cf.counterfactualAnswer} />
          </Stack>
        </Stack>
      )}

      {result.notes.map(note => <Alert key={note} severity="info" variant="outlined" sx={{ py: 0 }}>{note}</Alert>)}

      <Typography variant="caption" color="text.secondary">
        Ran on {result.model}. Attribution asks the model again, so its answers can differ from the traced one.
      </Typography>
    </Stack>
  );
}
