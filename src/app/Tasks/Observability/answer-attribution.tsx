import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, LinearProgress, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import PsychologyAltRoundedIcon from '@mui/icons-material/PsychologyAltRounded';
import { isAxiosError } from 'axios';
import { MONO } from '../../../shared/models/observability/agentic-conventions';
import { docLabel } from '../../../shared/utils/citations';
import type { RetrievedDoc } from '../../../shared/utils/citations';
import { counterfactualOutcome, nearTie } from '../../../shared/utils/attribution-insights';
import type { CounterfactualOutcome } from '../../../shared/utils/attribution-insights';
import { MAX_ATTRIBUTION_DOCUMENTS, attributionCalls, getAttribution, isSampled, startAttribution } from '../../api/rag-attribution';
import type { AttributionJob } from '../../api/rag-attribution';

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

const POLL_MS = 3000;

const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));

  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const isActive = (job: AttributionJob | null) => job?.state === 'queued' || job?.state === 'running';

/**
 * The trace's run on vis-api: loads it (a stored result shows at once), polls while it is queued or
 * running, and starts one. The run lives on the server, so leaving the trace and coming back resumes it.
 */
const useAttributionJob = (traceId: string) => {
  const [job, setJob] = useState<AttributionJob | null>(null);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const active = isActive(job);

  const accept = (j: AttributionJob) => {
    setJob(j);
    setFetchedAt(Date.now());
  };

  useEffect(() => {
    let live = true;
    const load = () => getAttribution(traceId)
      .then(j => { if (live) { accept(j); } })
      .catch(e => { if (live) { setError(errorMessage(e)); } });

    load();
    const timer = active ? setInterval(load, POLL_MS) : undefined;

    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [traceId, active]);

  const start = (rerun: boolean) => {
    setStarting(true);
    setError(null);
    startAttribution(traceId, rerun)
      .then(accept)
      .catch(e => setError(errorMessage(e)))
      .finally(() => setStarting(false));
  };

  return { job, fetchedAt, error, starting, start };
};

const RunProgress = ({ job, fetchedAt }: { job: AttributionJob; fetchedAt: number }) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(t);
  }, []);

  if (job.state === 'queued') {
    const ahead = job.ahead ?? 0;

    return (
      <Stack spacing={0.5}>
        <LinearProgress />
        <Typography variant="caption" color="text.secondary">
          Waiting for {ahead} other run{ahead === 1 ? '' : 's'} to finish. Runs go one at a time.
        </Typography>
      </Stack>
    );
  }

  const elapsed = (job.elapsedSeconds ?? 0) + (now - fetchedAt) / 1000;
  const estimate = job.estimatedSeconds ?? 0;

  return (
    <Stack spacing={0.5}>
      <LinearProgress variant={estimate > 0 ? 'determinate' : 'indeterminate'} value={estimate > 0 ? Math.min(95, (elapsed / estimate) * 100) : undefined} />
      <Typography variant="caption" color="text.secondary">
        {clock(elapsed)}{estimate > 0 ? ` of about ${clock(estimate)} (estimated)` : ''} · {job.expectedCalls} model calls.
        It keeps running if you switch traces.
      </Typography>
    </Stack>
  );
};

const AnswerBlock = ({ label, text }: { label: string; text: string }) => (
  <Box sx={{ flex: 1, minWidth: 0, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block' }}>{label}</Typography>
    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', maxHeight: 180, overflow: 'auto' }}>{text || '(empty)'}</Typography>
  </Box>
);

/**
 * "Why this answer?": Shapley attribution of the answer over the retrieved documents, then the
 * answer regenerated without the most influential one. Runs on demand, in the background on vis-api,
 * since it costs tens of model calls.
 */
export default function AnswerAttribution({ traceId, docs, cited }: Props) {
  const theme = useTheme();
  const { job, fetchedAt, error, starting, start } = useAttributionJob(traceId);
  const tooMany = docs.length > MAX_ATTRIBUTION_DOCUMENTS;
  const calls = attributionCalls(Math.min(docs.length, MAX_ATTRIBUTION_DOCUMENTS));
  const result = job?.state === 'done' ? job.result : undefined;

  if (!result) {
    return (
      <Stack spacing={1}>
        <Typography variant="body2" color="text.secondary">
          Measures how much each retrieved document shaped the answer, by asking the model again with
          {isSampled(docs.length) ? ' sampled subsets' : ' every subset'} of the documents, then removes the most influential one to see whether the answer changes.
        </Typography>
        {job === null && !error ? (
          <Typography variant="caption" color="text.secondary">Checking for an earlier result…</Typography>
        ) : isActive(job) ? (
          <RunProgress job={job!} fetchedAt={fetchedAt} />
        ) : tooMany ? (
          <Alert severity="info" variant="outlined">
            This trace retrieved {docs.length} documents; attribution supports up to {MAX_ATTRIBUTION_DOCUMENTS}.
          </Alert>
        ) : (
          <Stack direction="row" spacing={1} alignItems="center">
            <Button
              size="small"
              variant="outlined"
              startIcon={starting ? <CircularProgress size={14} /> : <PsychologyAltRoundedIcon fontSize="small" />}
              disabled={starting}
              onClick={() => start(false)}
            >
              {job?.state === 'failed' ? 'Try again' : 'Explain'}
            </Button>
            <Typography variant="caption" color="text.secondary">
              {calls} model calls{isSampled(docs.length) ? ' (estimated attribution)' : ''} · runs in the background
            </Typography>
          </Stack>
        )}
        {job?.state === 'failed' && job.message && <Alert severity="error" variant="outlined">{job.message}</Alert>}
        {error && <Alert severity="error" variant="outlined">{error}</Alert>}
      </Stack>
    );
  }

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

      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
          Ran on {result.model}. Attribution asks the model again, so its answers can differ from the traced one.
        </Typography>
        <Button size="small" startIcon={starting ? <CircularProgress size={14} /> : <ReplayRoundedIcon fontSize="small" />} disabled={starting} onClick={() => start(true)}>
          Run again
        </Button>
      </Stack>
      {error && <Alert severity="error" variant="outlined">{error}</Alert>}
    </Stack>
  );
}
