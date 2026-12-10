import { useCallback, useMemo, useState } from 'react';
import { Alert, Box, CircularProgress, Grid, Stack, Typography } from '@mui/material';
import SearchableSelect from '../../../../shared/components/searchable-select';
import { setQualityGroupByParam } from '../../../../store/slices/monitorPageSlice';
import { useAppDispatch, useAppSelector } from '../../../../store/store';
import type { TraceDetail } from '../../../../shared/models/observability/trace-detail';
import {
  compareToBaseline,
  evalLabel,
  evalName,
  groundTruthMetrics,
  groupingParams,
  scoreMetrics,
  scoresByGroup,
  scoresOverTime,
} from '../../../../shared/utils/eval-quality';
import { QUALITY_SCORE, withQualityScore } from '../../../../shared/utils/experiment-overview';
import { useInsightRecords } from '../Insights/use-insight-records';
import DetectIssuesPanel from '../LLMOverview/detect-issues-panel';
import VerdictPassRateChart from '../LLMOverview/verdict-passrate-chart';
import BaselineComparisonCard from './baseline-comparison-card';
import EvalHeatmapCard from './eval-heatmap-card';
import ScoresOverTimeCard from './scores-over-time-card';
import { useOpenTraces } from '../Traces/use-open-traces';
import TracesSidePanel from '../Traces/traces-side-panel';
import type { TraceFilters } from '../../../../shared/utils/trace-explorer';
import type { TraceScoreSummary } from './trace-scores-card';
import { costMetrics, groupParam, saveBaseline } from '../../../../shared/utils/experiment-conventions';
import { EvaluatorScopeBar, useEvaluatorScope } from './evaluator-scope';

/** A user's pick while it is still available, otherwise the data's default. */
const pick = (chosen: string, options: string[]) => (options.includes(chosen) ? chosen : options[0] ?? '');

interface Props {
  /** Langfuse traces of the experiment's sessions; the judge, issue and score views read these. */
  details: TraceDetail[];
  tracesLoading: boolean;
  scores: TraceScoreSummary[];
  totalScores: number;
  onDownloadScoresCsv: () => void;
  runNameById: Record<string, string>;
}

/**
 * Everything about output quality in one place: eval scores per configuration (from
 * MLflow run metrics, so they show immediately), the baseline comparison and trend,
 * then the trace-level judges, issue scan and raw scores once traces have loaded.
 */
export default function QualityTab({ details: allDetails, tracesLoading, runNameById }: Props) {
  const { records: allRecords, startTimeById, loading } = useInsightRecords();
  const openTraces = useOpenTraces();

  // Scores are compared under one evaluator (judge) at a time, also on the trace-level charts.
  const scope = useEvaluatorScope(allRecords);
  const records = scope.records;
  const { includesRun } = scope;
  const details = useMemo(() => allDetails.filter(d => includesRun(d.sessionId)), [allDetails, includesRun]);

  // Ground-truth checks (label_correct, exact_match…) first, then the judges' evals.
  const metrics = useMemo(() => scoreMetrics(records), [records]);
  const params = useMemo(() => groupingParams(records), [records]);

  // The trend chart also offers the composite score, when there is a source to build it from.
  const scored = useMemo(() => withQualityScore(records), [records]);
  const timeMetrics = useMemo(
    () => (scored.some(r => r.metrics[QUALITY_SCORE] !== undefined) ? [QUALITY_SCORE, ...metrics] : metrics),
    [scored, metrics],
  );

  // Only explicit choices are stored, so the defaults keep following the data while
  // runs are still arriving. The group-by choice lives in redux (not useState) so it
  // survives leaving and returning to this tab, which unmounts the component.
  const dispatch = useAppDispatch();
  const chosenParam = useAppSelector(state => state.monitorPage.qualityGroupByParam);
  const setChosenParam = useCallback((value: string) => dispatch(setQualityGroupByParam(value)), [dispatch]);
  const [chosenBaseline, setChosenBaseline] = useState('');
  const [chosenMetric, setChosenMetric] = useState('');

  const param = pick(chosenParam, params);
  const timeMetric = pick(chosenMetric, timeMetrics);

  const scoreRows = useMemo(() => {
    const rows = scoresByGroup(records, param, metrics);
    const truth = groundTruthMetrics(records);

    if (!truth.length) return rows;
    // With expected answers, rank by how often a configuration was right, not by what the judges said.
    const correct = (row: (typeof rows)[number]) => {
      const means = truth.map(m => row.scores[m]?.mean).filter((v): v is number => v !== undefined);

      return means.length ? means.reduce((a, b) => a + b, 0) / means.length : -Infinity;
    };

    return [...rows].sort((a, b) => correct(b) - correct(a));
  }, [records, param, metrics]);
  const groups = useMemo(() => scoreRows.map(r => r.group).sort(), [scoreRows]);
  const baseline = pick(chosenBaseline, [scope.baseline(groups, param), ...groups]);

  const comparedMetrics = useMemo(
    () => [...metrics, ...costMetrics(m => records.some(r => r.metrics[m] !== undefined))],
    [metrics, records],
  );

  const candidates = useMemo(
    () => groups
      .filter(g => g !== baseline)
      .map(group => ({ group, changes: compareToBaseline(records, param, baseline, group, comparedMetrics) })),
    [groups, baseline, records, param, comparedMetrics],
  );

  const points = useMemo(
    () => (timeMetric ? scoresOverTime(scored, startTimeById, param, timeMetric) : []),
    [scored, startTimeById, param, timeMetric],
  );

  const hasEvals = metrics.length > 0;
  const hasTraces = details.length > 0;

  // The heatmap cell whose traces are open beside the cards.
  const [openCell, setOpenCell] = useState<{ group: string; metric: string; title: string; detail: string; filters: Partial<TraceFilters> } | null>(null);
  const closePanel = useCallback(() => setOpenCell(null), []);

  const openCellTraces = useCallback((group: string, metric: string, mean: number) => setOpenCell({
    group,
    metric,
    title: `${group} · ${evalLabel(metric)}`,
    detail: `mean ${Math.round(mean * 100)}% · ${mean < 1 ? 'traces that failed this check' : 'every trace'}`
      + (param === groupParam() ? '' : ' · all variants'),
    filters: {
      // Traces filter by variant, so other groupings open every variant.
      ...(param === groupParam() ? { variants: [group] } : {}),
      // A cell below 1 opens the traces that failed this check; a perfect one opens all of them.
      ...(mean < 1 ? { status: 'failing' as const, check: evalName(metric).replace(/_/g, ' ') } : {}),
    },
  }), [param]);

  // Judge picker and group-by bar on top; below it the cards scroll on the left and a heatmap cell's traces open beside them.
  return (
    <Stack spacing={1.5} sx={{ flex: 1, minHeight: 0 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1, flexShrink: 0 }}>
        <EvaluatorScopeBar scope={scope} />
        {hasEvals && params.length > 0 && (
          <Box sx={{ width: 220 }}>
            <SearchableSelect
              labelId="quality-group-by"
              inputLabel="Group runs by"
              label="Group runs by"
              value={param}
              options={params}
              onChange={setChosenParam}
              menuMaxHeight={300}
            />
          </Box>
        )}
        <Box sx={{ flex: 1 }} />
        {tracesLoading && (
          <Stack direction="row" spacing={0.75} alignItems="center">
            <CircularProgress size={12} />
            <Typography variant="caption" color="text.secondary">Loading traces…</Typography>
          </Stack>
        )}
      </Stack>

      <Stack direction="row" spacing={1.25} sx={{ flex: 1, minHeight: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0, overflow: 'auto' }}>
          <Grid container spacing={1.5} sx={{ pb: 1.5 }}>
          {!hasEvals && !loading && (
            <Grid size={{ xs: 12 }}>
              <Alert severity="info">
                No evaluation scores on these runs. Score each run with <code>ctx.evaluate([...])</code> in the ExperimentLens
                SDK (0.3+), for example faithfulness, answer_relevance, toxicity or pii_leakage, to get the score heatmap,
                baseline comparison and trend here.
              </Alert>
            </Grid>
          )}

          {hasEvals && (
            <>
              <Grid size={{ xs: 12 }}>
                <EvalHeatmapCard
                  rows={scoreRows}
                  metrics={metrics}
                  param={param}
                  onCellClick={hasTraces ? openCellTraces : undefined}
                  selected={openCell}
                />
              </Grid>
              <Grid size={{ xs: 12 }}>
                <BaselineComparisonCard
                  param={param}
                  groups={groups}
                  baseline={baseline}
                  onBaselineChange={b => { saveBaseline(b); setChosenBaseline(b); }}
                  candidates={candidates}
                  metrics={comparedMetrics}
                />
              </Grid>
            </>
          )}

          {hasEvals && (
            <Grid size={{ xs: 12, lg: hasTraces && !openCell ? 6 : 12 }}>
              <ScoresOverTimeCard points={points} metrics={timeMetrics} metric={timeMetric} onMetricChange={setChosenMetric} param={param} />
            </Grid>
          )}
          {hasTraces && (
            <Grid size={{ xs: 12, lg: hasEvals && !openCell ? 6 : 12 }} sx={{ textAlign: 'left' }}>
              <VerdictPassRateChart details={details} />
            </Grid>
          )}

          {hasTraces && (
            <Grid size={{ xs: 12 }} sx={{ textAlign: 'left' }}>
              <DetectIssuesPanel details={details} runNameById={runNameById} />
            </Grid>
          )}

          {/* {hasTraces && (
            <Grid size={{ xs: 12 }} sx={{ textAlign: 'left' }}>
              <Button
                size="small"
                onClick={() => setShowRawScores(v => !v)}
                startIcon={showRawScores ? <ExpandLessRoundedIcon /> : <ExpandMoreRoundedIcon />}
              >
                {showRawScores ? 'Hide raw trace scores' : `Show raw trace scores (${totalScores.toLocaleString()})`}
              </Button>
              {showRawScores && (
                <Box sx={{ mt: 1 }}>
                  <TraceScoresCard scores={scores} totalScores={totalScores} onDownload={onDownloadScoresCsv} />
                </Box>
              )}
            </Grid>
          )} */}
          </Grid>
        </Box>

        {openCell && (
          <Box sx={{ width: { xs: '100%', lg: '46%' }, flexShrink: 0, minHeight: 0, pb: 1.5 }}>
            <TracesSidePanel
              key={openCell.title}
              title={openCell.title}
              detail={openCell.detail}
              filters={openCell.filters}
              onClose={closePanel}
              onOpenTraces={openTraces}
            />
          </Box>
        )}
      </Stack>
    </Stack>
  );
}
