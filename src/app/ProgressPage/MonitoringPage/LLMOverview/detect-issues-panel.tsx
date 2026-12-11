import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  FormControlLabel,
  Checkbox,
  IconButton,
  Stack,
  TextField,
  Typography,
  alpha,
} from '@mui/material';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import FindInPageRoundedIcon from '@mui/icons-material/FindInPageRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';

import ResponsiveCardTable from '../../../../shared/components/responsive-card-table';
import { EmptyNote } from './chart-kit';
import { useAppDispatch, useAppSelector } from '../../../../store/store';
import { detectIssues, selectIssueScan } from '../../../../store/slices/observabilitySlice';
import { traceAnswer, traceQuestion } from '../../../../shared/utils/observability-aggregates';
import type { TraceDetail } from '../../../../shared/models/observability/trace-detail';
import { CLEARS_CATEGORIES } from '../../../../shared/models/observability/issue-scan';
import type { ClearsCategory, DetectedIssue } from '../../../../shared/models/observability/issue-scan';
import { isGeneration, isJudge, modelOf } from '../../../../shared/models/observability/agentic-conventions';
import { appSettings } from '../../../../shared/utils/app-settings';
import { api } from '../../../api/api';
import { executionIssues, failedSteps, mergeIssues } from '../../../../shared/utils/issue-rules';

interface Props {
  details: TraceDetail[];
  runNameById?: Record<string, string>;
}

const SEVERITY_COLOR: Record<string, string> = {
  low: '#0288d1',
  medium: '#ed6c02',
  high: '#dc2626',
};

// A local model scanning traces one at a time is slow — cap the sample so a
// click doesn't accidentally kick off a 10-minute run over hundreds of traces.
const DEFAULT_SAMPLE_SIZE = 15;

// Models this size judge noticeably worse (scores that contradict their own reasons).
const SMALL_MODEL = /(\b(0\.5|1|1\.5|2|3|4)b\b|llama3\.2(:latest)?$|tinyllama|gemma.?2b)/i;

// "ollama/llama3.2" and "llama3.2:latest" name the same model.
const bareModel = (m: string) => m.replace(/^[a-z]+\//i, '').replace(/:latest$/, '').toLowerCase();

export default function DetectIssuesPanel({ details, runNameById }: Props) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { experimentId } = useParams();
  const { data, loading, error } = useAppSelector(selectIssueScan);

  const [model, setModel] = useState(appSettings.judgeModel);
  const [serverDefault, setServerDefault] = useState<string | null>(null);

  useEffect(() => {
    api.get('/settings').then(r => setServerDefault(r.data?.defaultJudgeModel ?? null)).catch(() => undefined);
  }, []);

  const judgeWarnings = useMemo(() => {
    const judge = model || serverDefault;

    if (!judge) return [];

    const tested = new Set(
      details
        .flatMap(t => t.observations ?? [])
        .filter(o => isGeneration(o) && !isJudge(o))
        .map(modelOf)
        .filter((m): m is string => !!m)
        .map(bareModel),
    );
    const warnings: string[] = [];

    if (tested.has(bareModel(judge))) warnings.push('The judge is the same model that produced the answers, so it tends to approve its own mistakes.');
    if (SMALL_MODEL.test(bareModel(judge))) warnings.push('Small judge models give unreliable verdicts. Prefer a larger or hosted model.');

    return warnings;
  }, [details, model, serverDefault]);
  const [sampleSize, setSampleSize] = useState(DEFAULT_SAMPLE_SIZE);
  const [categories, setCategories] = useState<ClearsCategory[]>([...CLEARS_CATEGORIES]);
  // Collapsed-by-name, not collapsed-by-default — a category only enters this
  // set once the user hides it, so a fresh scan opens every group.
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());

  const sessionByTraceId = useMemo(
    () => new Map(details.map(t => [t.id, t.sessionId])),
    [details],
  );

  const traceById = useMemo(
    () => new Map(details.map(t => [t.id, t])),
    [details],
  );

  const toggleCategory = (c: ClearsCategory) =>
    setCategories(prev => (prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]));

  const toggleCategoryCollapsed = (category: string) =>
    setCollapsedCategories(prev => {
      const next = new Set(prev);

      if (next.has(category)) next.delete(category);
      else next.add(category);

      return next;
    });

  const runScan = () => {
    const sample = [...details]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, sampleSize);

    dispatch(detectIssues({
      traces: sample.map(t => ({ traceId: t.id, question: traceQuestion(t), answer: traceAnswer(t), errors: failedSteps(t) })),
      categories,
      model,
    }));
  };

  // Failed steps are read from the traces themselves, before and without the LLM, across every
  // trace rather than the scanned sample.
  const traceIssues = useMemo(
    () => (categories.includes('Execution') ? executionIssues(details) : []),
    [details, categories],
  );
  const allIssues = useMemo(() => mergeIssues(traceIssues, data?.issues ?? []), [traceIssues, data]);

  const issuesByCategory = useMemo(() => {
    const m = new Map<string, DetectedIssue[]>();

    allIssues.forEach(issue => {
      const key = issue.category ?? 'Other';
      const arr = m.get(key) ?? [];

      arr.push(issue);
      m.set(key, arr);
    });

    return m;
  }, [allIssues]);

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const failedPart = traceIssues.length > 0 ? `${plural(traceIssues.length, 'trace')} with failed steps` : null;
  const judgePart = data
    ? `LLM scanned ${plural(data.scannedCount, 'trace')}, ${plural(allIssues.length - traceIssues.length, 'issue')}${data.failedTraceIds.length > 0 ? `, ${data.failedTraceIds.length} failed to scan` : ''}`
    : `LLM judge (${model || serverDefault || 'server default'}) — CLEARS framework`;
  const cardDetails = [failedPart, judgePart].filter(Boolean).join(' · ');

  return (
    <ResponsiveCardTable
      title="Detect issues"
      details={cardDetails}
      optionsLabel="Scan settings"
      optionsIcon={<FindInPageRoundedIcon fontSize="small" />}
      showDownloadButton={false}
      showFullScreenButton={false}
      maxHeight={350}
      headerActions={
        <Button
          size="small"
          variant="contained"
          disabled={loading || categories.length === 0 || details.length === 0}
          onClick={runScan}
          startIcon={loading ? <CircularProgress size={12} color="inherit" /> : <FindInPageRoundedIcon sx={{ fontSize: '16px !important' }} />}
          sx={{ fontSize: '0.7rem' }}
        >
          {loading ? `Scanning ${Math.min(sampleSize, details.length)}…` : `Scan ${Math.min(sampleSize, details.length)} traces`}
        </Button>
      }
      controlPanel={
        <Stack spacing={1.25} sx={{ width: '100%', maxHeight: 250 }}>
          <Box>
            <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', display: 'block', mb: 0.5 }}>
              Judge model
            </Typography>
            <TextField
              size="small"
              fullWidth
              value={model}
              placeholder={serverDefault ? `Default: ${serverDefault}` : 'Server default'}
              helperText={<>e.g. anthropic/claude-sonnet-5-5 · default in <RouterLink to="/settings">Settings</RouterLink></>}
              onChange={e => setModel(e.target.value)}
              sx={{ '& .MuiInputBase-input': { fontSize: '0.75rem' } }}
            />
            {judgeWarnings.map(w => (
              <Stack key={w} direction="row" spacing={0.5} sx={{ mt: 0.5, color: 'warning.main' }}>
                <WarningAmberRoundedIcon sx={{ fontSize: 14, mt: '2px' }} />
                <Typography variant="caption">{w}</Typography>
              </Stack>
            ))}
          </Box>

          <Box>
            <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', display: 'block', mb: 0.5 }}>
              Sample size
            </Typography>
            <TextField
              size="small"
              fullWidth
              type="number"
              value={sampleSize}
              onChange={e => setSampleSize(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
              sx={{ '& .MuiInputBase-input': { fontSize: '0.75rem' } }}
            />
          </Box>

          <Box>
            <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary', display: 'block', mb: 0.5 }}>
              Categories (CLEARS)
            </Typography>
            <Stack sx={{ pl: 0.5 }}>
              {CLEARS_CATEGORIES.map(c => (
                <FormControlLabel
                  key={c}
                  control={<Checkbox size="small" checked={categories.includes(c)} onChange={() => toggleCategory(c)} />}
                  label={<Typography variant="caption">{c}</Typography>}
                  sx={{ mr: 0 }}
                />
              ))}
            </Stack>
          </Box>

          {/* <Typography variant="caption" color="text.secondary">
            Runs against your local Ollama instance ({model || 'default model'}) one trace at a time — this can take a while.
          </Typography> */}
        </Stack>
      }
    >
      {error && (
        <Typography variant="bodySm" sx={{ color: 'error.main', p: 1.5, pb: allIssues.length ? 0 : 1.5 }}>{error}</Typography>
      )}

      {!error && !data && !loading && (
        <Box sx={{ p: 1.5, pb: allIssues.length ? 0 : 1.5 }}>
          <EmptyNote>
            {traceIssues.length > 0
              ? 'Failed steps below are read from the traces. Run the scan to also check answer quality.'
              : 'No failed steps recorded. Run the scan to check answer quality.'}
          </EmptyNote>
        </Box>
      )}

      {(data || allIssues.length > 0) && (
        <Stack spacing={1} sx={{ p: 1.5 }}>
          {allIssues.length === 0 ? (
            <EmptyNote>No issues found in this sample.</EmptyNote>
          ) : (
            Array.from(issuesByCategory.entries()).map(([category, issues]) => {
              const collapsed = collapsedCategories.has(category);

              return (
              <Box key={category}>
                <Stack
                  direction="row"
                  alignItems="center"
                  spacing={0.5}
                  onClick={() => toggleCategoryCollapsed(category)}
                  sx={{ cursor: 'pointer', mb: 0.5, userSelect: 'none' }}
                >
                  <Typography sx={{ fontSize: '0.95rem', fontWeight: 700 }}>
                    {category} · {issues.length}
                  </Typography>
                  <IconButton
                    size="small"
                    aria-label={collapsed ? `Show ${category} issues` : `Hide ${category} issues`}
                    sx={{ p: 0.25 }}
                  >
                    <ExpandMoreRoundedIcon
                      sx={{
                        fontSize: 18,
                        color: 'text.secondary',
                        transform: collapsed ? 'rotate(-90deg)' : 'none',
                        transition: 'transform 0.15s',
                      }}
                    />
                  </IconButton>
                </Stack>
                <Collapse in={!collapsed}>
                <Stack spacing={0.5}>
                  {issues.map((issue, i) => {
                    const color = SEVERITY_COLOR[issue.severity ?? 'medium'] ?? SEVERITY_COLOR.medium;
                    const sessionId = sessionByTraceId.get(issue.traceId);
                    const traceName = traceById.get(issue.traceId)?.name ?? issue.traceId;
                    const workflowName = sessionId ? (runNameById?.[sessionId] ?? sessionId) : null;

                    return (
                      <Box
                        key={`${issue.traceId}-${i}`}
                        sx={{
                          p: 0.75,
                          borderRadius: 1.5,
                          bgcolor: alpha(color, 0.08),
                          border: `1px solid ${alpha(color, 0.25)}`,
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 0.75,
                        }}
                      >
                        <WarningAmberRoundedIcon sx={{ fontSize: 14, color, mt: 0.15, flexShrink: 0 }} />
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                            {issue.severity && (
                              <Chip size="small" label={issue.severity} sx={{ height: 15, fontSize: '0.55rem', fontWeight: 700, bgcolor: alpha(color, 0.15), color, flexShrink: 0 }} />
                            )}
                            <Chip
                              size="small"
                              variant="outlined"
                              label={issue.source === 'trace' ? 'recorded' : 'LLM judge'}
                              title={issue.source === 'trace' ? 'The trace marked this step as failed' : "The judge model's reading of the question and answer"}
                              sx={{ height: 15, fontSize: '0.55rem', fontWeight: 700, flexShrink: 0 }}
                            />
                            <Typography
                              variant="caption"
                              sx={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                              title={traceName}
                            >
                              {traceName}
                            </Typography>
                            {workflowName && (
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 0 }}
                                title={workflowName}
                              >
                                · {workflowName}
                              </Typography>
                            )}
                            {experimentId && sessionId && (
                              <Typography
                                variant="caption"
                                onClick={() => navigate(`/${experimentId}/workflow?workflowId=${sessionId}&traceId=${issue.traceId}`)}
                                sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 700, flexShrink: 0, '&:hover': { textDecoration: 'underline' } }}
                              >
                                View trace
                              </Typography>
                            )}
                          </Stack>
                          <Typography variant="bodySm" sx={{ display: 'block', mt: 0.25 }}>
                            {issue.explanation || 'No explanation given.'}
                          </Typography>
                        </Box>
                      </Box>
                    );
                  })}
                </Stack>
                </Collapse>
              </Box>
              );
            })
          )}
        </Stack>
      )}
    </ResponsiveCardTable>
  );
}
