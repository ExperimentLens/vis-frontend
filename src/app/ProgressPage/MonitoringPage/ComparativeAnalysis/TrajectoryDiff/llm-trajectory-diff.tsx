import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Grid,
  Stack,
  useTheme,
} from '@mui/material';
import AssessmentIcon from '@mui/icons-material/Assessment';
import type { RootState } from '../../../../../store/store';
import type { TraceDetail } from '../../../../../shared/models/observability/trace-detail';
import { useAppDispatch, useAppSelector } from '../../../../../store/store';
import { fetchSessionTraceDetails, selectSessionsMap } from '../../../../../store/slices/observabilitySlice';
import { setHoveredWorkflow } from '../../../../../store/slices/monitorPageSlice';
import { rollup } from '../../../../../shared/utils/observability-aggregates';
import type { ExperimentRollup } from '../../../../../shared/utils/observability-aggregates';
import InfoMessage from '../../../../../shared/components/InfoMessage';
import ObservationWaterfall from '../../../../Tasks/Observability/trace-observation-waterfall';
import ResponsiveCardTable from '../../../../../shared/components/responsive-card-table';
import ResponsiveCardVegaLite from '../../../../../shared/components/responsive-card-vegalite';
import { EmptyNote } from '../../LLMOverview/chart-kit';
import Loader from '../../../../../shared/components/loader';
import VerdictMatrix from './verdict-matrix';
import GroupVerdictMatrix from './group-verdict-matrix';
import ResponseDiff from './response-diff';
import GraphComparison from './graph-comparison';
// import StepProfile from './step-profile';
import AnnotationsBrowser from '../../annotations-browser';
import IndependentTraceSelect from './independent-trace-select';
// import PerTaskAnalysis from './per-task-analysis';
import CumulativeRaceChart from './cumulative-race-chart';
// import SummaryKpiStrip from './summary-kpi-strip';
import { JudgePassRateChart, TokenSplitChart, LatencyCostChart, withGroupTooltip } from './summary-comparisons';
import { exportElementToPng } from '../../../../../shared/utils/export-png';
import { createLLMSummaryMetricTooltipHandler } from '../workflow-info-tooltip';
import { paletteFromTheme } from '../workflow-info-tooltip';

const FALLBACK_COLORS = ['#3766AF', '#6BBC8C', '#f59e0b', '#8b5cf6', '#ec4899', '#0ea5e9'];

const SUMMARY_METRICS: ReadonlyArray<{ key: keyof ExperimentRollup; label: string; scale: number }> = [
  { key: 'avgLatencyMs', label: 'Avg latency (ms)', scale: 1 },
  { key: 'totalTokens', label: 'Tokens', scale: 1 },
  { key: 'judgePassRate', label: 'Judge pass (%)', scale: 100 },
  { key: 'errorRate', label: 'Errors (%)', scale: 100 },
];

// Timeline tab: the side-by-side waterfall trajectories are temporarily hidden.
// Flip to true to restore them (and re-enable the Mosaic/Stacked toggle in the controls).
const SHOW_TIMELINE_WATERFALLS = false;

export default function LlmTrajectoryDiff() {
  const dispatch = useAppDispatch();
  const theme = useTheme();
  const { workflowsTable } = useAppSelector((s: RootState) => s.monitorPage);
  const selectedExecutionsView = useAppSelector((s: RootState) => s.monitorPage.selectedExecutionsView);
  const isMosaic = useAppSelector((s: RootState) => s.monitorPage.isMosaic);
  const { experiment, workflows } = useAppSelector((s: RootState) => s.progressPage);
  const sessions = useAppSelector(selectSessionsMap);

  const experimentId = experiment.data?.id;
  const selectedWorkflows = workflowsTable.selectedWorkflows;
  const workflowColors = workflowsTable.workflowColors;

  const idKey = selectedWorkflows.join(',');
  const runIds = useMemo(() => (idKey ? idKey.split(',') : []), [idKey]);

  // --- Grouped view ---------------------------------------------------------
  // A selection can mix group-summary rows with individual member sessions
  // (picked by expanding a group), like the Metrics tab: summary charts show a
  // group as the average over its member sessions, individual sessions as-is.
  // Per-session views (timeline, verdicts, responses, graph) only make sense
  // for individual sessions, so groups sit those out.
  const { groupBy, aggregatedRows, grouppedWorkflows } = workflowsTable;
  const isGrouped = groupBy.length > 0;

  const groupRowsById = useMemo(
    () => (isGrouped ? Object.fromEntries(aggregatedRows.map(row => [row.id, row])) : {}),
    [isGrouped, aggregatedRows],
  );

  const groupMembers = useMemo(
    () => Object.fromEntries(
      runIds.filter(id => groupRowsById[id]).map(id => [id, grouppedWorkflows[id] ?? []]),
    ) as Record<string, string[]>,
    [runIds, groupRowsById, grouppedWorkflows],
  );

  const individualRunIds = useMemo(
    () => runIds.filter(id => !groupRowsById[id]),
    [runIds, groupRowsById],
  );

  // Every workflow whose traces we need: individual sessions + all group members.
  const fetchIds = useMemo(
    () => Array.from(new Set([...individualRunIds, ...Object.values(groupMembers).flat()])),
    [individualRunIds, groupMembers],
  );
  const fetchKey = fetchIds.join(',');

  const groupLabelById = useMemo(
    () => Object.fromEntries(
      Object.keys(groupMembers).map(id => {
        const row = groupRowsById[id];
        const keys = groupBy.map(k => `${k}: ${String(row?.[k] ?? '—')}`).join(', ');

        return [id, `${keys} (${String(row?.workflowId ?? '')})`];
      }),
    ) as Record<string, string>,
    [groupMembers, groupRowsById, groupBy],
  );

  const groupTooltipInfo = useMemo(
    () => Object.fromEntries(
      Object.keys(groupMembers).map(id => {
        const row = groupRowsById[id];

        return [id, {
          'Group': row?.workflowId,
          ...Object.fromEntries(groupBy.map(k => [k, row?.[k]])),
        }];
      }),
    ) as Record<string, Record<string, unknown>>,
    [groupMembers, groupRowsById, groupBy],
  );

  const runNameById = useMemo(
    () => ({
      ...Object.fromEntries(workflows.data.map(w => [w.id, w.name ?? w.id])),
      ...groupLabelById,
    }) as Record<string, string>,
    [workflows.data, groupLabelById],
  );

  useEffect(() => {
    if (!experimentId) return;
    fetchIds.forEach(id =>
      dispatch(fetchSessionTraceDetails({ experimentId, workflowId: id })),
    );
  }, [experimentId, fetchKey, dispatch]);

  // Traces per fetched workflow (individual sessions + group members).
  const memberDetailsByRun = useMemo(
    () => Object.fromEntries(fetchIds.map(id => [id, sessions[id]?.details ?? []])) as Record<string, TraceDetail[]>,
    [fetchIds, sessions],
  );

  // Traces per selected run; a group pools all of its members' traces.
  const detailsByRun = useMemo(
    () => Object.fromEntries(
      runIds.map(id => [
        id,
        groupMembers[id]
          ? groupMembers[id].flatMap(m => memberDetailsByRun[m] ?? [])
          : memberDetailsByRun[id] ?? [],
      ]),
    ) as Record<string, TraceDetail[]>,
    [runIds, groupMembers, memberDetailsByRun],
  );

  // Annotations: every trace behind the selection (group members included).
  const traceSessionNames = useMemo(
    () => Object.fromEntries(
      fetchIds.flatMap(id => (memberDetailsByRun[id] ?? []).map(t => [t.id, runNameById[id] ?? id] as const)),
    ),
    [fetchIds, memberDetailsByRun, runNameById],
  );

  const selectedScores = useMemo(
    () => fetchIds.flatMap(id => (memberDetailsByRun[id] ?? []).flatMap(t => t.scores ?? [])),
    [fetchIds, memberDetailsByRun],
  );

  const traceWorkflowIds = useMemo(
    () => Object.fromEntries(
      fetchIds.flatMap(id => (memberDetailsByRun[id] ?? []).map(t => [t.id, id] as const)),
    ),
    [fetchIds, memberDetailsByRun],
  );

  const traceNames = useMemo(
    () => Object.fromEntries(
      fetchIds.flatMap(id => (memberDetailsByRun[id] ?? []).map(t => [t.id, t.name ?? t.id] as const)),
    ),
    [fetchIds, memberDetailsByRun],
  );

  // Timeline/Verdicts/Responses pick each run's session independently — the
  // same question text isn't expected to repeat word-for-word across runs.
  const [manualTraceByRun, setManualTraceByRun] = useState<Record<string, string>>({});

  const colorOf = (runId: string, i: number) => workflowColors[runId] ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length];
  const colorById = Object.fromEntries(runIds.map((id, i) => [id, colorOf(id, i)]));
  const baseline = individualRunIds[0];
  const anyLoading = fetchIds.some(id => sessions[id]?.loading);
  const hasAny = fetchIds.some(id => (sessions[id]?.details?.length ?? 0) > 0);

  const hoveredWorkflowId = workflowsTable.hoveredWorkflowId;

  // SUMMARY 2x2 charts — one card per metric. Hooks declared up here so they
  // always run before the early returns below.
  const summaryColor = useMemo(() => ({
    domain: runIds,
    range: runIds.map((id, i) => workflowColors[id] ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length]),
  }), [runIds, workflowColors]);

  const lastHoverRef = useRef<string | null>(null);
  const signalListeners = useMemo(() => ({
    hover: (_name: string, value: unknown) => {
      const v = value as { id?: string | string[] } | null | undefined;
      const next =
        v && v.id
          ? (Array.isArray(v.id) ? v.id[0] : v.id) ?? null
          : null;

      if (next !== lastHoverRef.current) {
        lastHoverRef.current = next;
        dispatch(setHoveredWorkflow(next));
      }
    },
  }), [dispatch]);

  const rollups = useMemo(
    () => Object.fromEntries(fetchIds.map(id => [id, rollup(memberDetailsByRun[id] ?? [])])) as Record<string, ExperimentRollup>,
    [fetchIds, memberDetailsByRun],
  );

  const summaryDatasets = useMemo(() => {
    const rolls = rollups;
    const out: Record<string, Array<{ id: string; runName: string; value: number }>> = {};

    // Group value = average of its member sessions' values (members without
    // traces are skipped so they don't drag the average to 0).
    const valueOf = (id: string, key: keyof ExperimentRollup): number | null | undefined => {
      if (!groupMembers[id]) return rolls[id]?.[key] as number | null | undefined;

      const values = groupMembers[id]
        .filter(m => (memberDetailsByRun[m]?.length ?? 0) > 0)
        .map(m => rolls[m]?.[key] as number | null | undefined)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };

    SUMMARY_METRICS.forEach(m => {

      out[m.key] = runIds
        .map(id => {
          const raw = valueOf(id, m.key);

          if (raw === null || raw === undefined) return null;
          const v = raw * m.scale;

          return { id, runName: runNameById[id] ?? id, value: Number(v.toFixed(2)) };
        })
        .filter((r): r is { id: string; runName: string; value: number } => r !== null);
    });

    return out;
  }, [runIds, rollups, runNameById, groupMembers, memberDetailsByRun]);

  const trajectoryRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const handleDownloadTrajectoryPng = async (runId: string) => {
    const element = trajectoryRefs.current[runId];
    if (!element) return;

    await exportElementToPng(
      element,
      `trajectory-${runNameById[runId] ?? runId}-${new Date().toISOString().split('T')[0]}.png`,
      theme.palette.background.paper,
    );
  };

  if (!hasAny && anyLoading) {
    return (
      <Loader />
    )
  }

  if (!hasAny) {
    return (
        <InfoMessage 
          message="No traces found for the selected workflows." 
          type="info" 
          icon={<AssessmentIcon sx={{ fontSize: 40, color: 'info.main' }} />} 
          fullHeight 
        />
    );
  }

  const manualByRun: Record<string, TraceDetail> = Object.fromEntries(
    individualRunIds
      .map(id => {
        const traces = detailsByRun[id] ?? [];
        const chosenId = manualTraceByRun[id] ?? traces[0]?.id;
        const trace = traces.find(t => t.id === chosenId);

        return trace ? [id, trace] as const : null;
      })
      .filter((entry): entry is [string, TraceDetail] => entry !== null),
  );

  const selectedIdByRun: Record<string, string> = Object.fromEntries(
    Object.entries(manualByRun).map(([id, trace]) => [id, trace.id]),
  );

  const effectiveByRun = manualByRun;
  const hasEffectiveByRun = Object.keys(effectiveByRun).length > 0;

  const summaryChartProps = {
    detailsByRun, runIds, runNameById, summaryColor, signalListeners, hoveredWorkflowId,
    workflowsData: workflows.data, experimentId, workflowColors,
    groupMembers: isGrouped ? groupMembers : undefined,
    memberDetailsByRun,
    groupTooltipInfo: isGrouped ? groupTooltipInfo : undefined,
    highlightParams: isGrouped ? groupBy : undefined,
  };

  // Per-session views need individual sessions; groups only have averages —
  // except Verdicts, which pools every case across a group's member sessions
  // instead of picking one aligned question (see GroupVerdictMatrix).
  const isPerSessionView = selectedExecutionsView !== 'summary' && selectedExecutionsView !== 'annotations';
  const selectedGroupIds = Object.keys(groupMembers);
  const showGroupVerdicts =
    isGrouped && selectedExecutionsView === 'verdicts' && individualRunIds.length === 0 && selectedGroupIds.length > 0;

  if (isGrouped && isPerSessionView && individualRunIds.length === 0 && !showGroupVerdicts) {
    return (
      <InfoMessage
        message="Groups show averaged values in the Summary view. Expand a group and select individual sessions to compare them here."
        type="info"
        icon={<AssessmentIcon sx={{ fontSize: 40, color: 'info.main' }} />}
        fullHeight
      />
    );
  }

  return (
    <Stack spacing={1.5} sx={{ p: 1.5, height: '100%' }}>
      {/* SUMMARY — bar charts per metric, layout follows Mosaic/Stacked. Hover syncs with the workflow table. */}
      {selectedExecutionsView === 'summary' && (
        <>
          {/* <SummaryKpiStrip runIds={runIds} runNameById={runNameById} colorById={colorById} rollups={rollups} baselineId={baseline} /> */}
          <Grid container spacing={1.5}>
          {SUMMARY_METRICS.map(m => {
            const data = summaryDatasets[m.key] ?? [];
            const yMax = data.length ? Math.max(...data.map(d => d.value)) * 1.1 : 1;

            const metricLabel = m.label ?? String(m.key);

            const summaryMetricData = data
              .filter(d => typeof d.value === 'number' && !Number.isNaN(d.value))
              .map(d => ({
                ...d,
                id: String(d.id),
                value: d.value,
              }));
            
            const workflowTooltipHandler = experimentId
              ? createLLMSummaryMetricTooltipHandler({
                  metricName: metricLabel,
                  summaryData: summaryMetricData,
                  workflowsData: workflows.data,
                  experimentId,
                  palette: paletteFromTheme(theme),
                  colorMapping: workflowsTable.workflowColors,
                  highlightParams: isGrouped ? groupBy : undefined,
                })
              : undefined;
            // Grouped view: group bars → plain "AVG" table, session bars → workflow tooltip.
            const tooltipHandler = withGroupTooltip(
              workflowTooltipHandler,
              isGrouped ? groupTooltipInfo : undefined,
              d => ({ [`AVG ${metricLabel}`]: d.value }),
            );
            // Cap the bar width so a single (or few) selected workflow doesn't render a
            // giant bar. Band-scale padding is width-independent, so padding a lone bar
            // makes it match the width it would have when ~2 bars are present.
            const barCount = data.length;
            const barPaddingOuter = Math.max(0.05, (2.1 - barCount) / 2);
            
            const spec = {
              $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
              data: { values: summaryMetricData },
              params: [
                { name: 'hover', select: { type: 'point', fields: ['id'], on: 'mouseover', clear: 'mouseout' } },
              ],
              mark: { type: 'bar', cornerRadiusEnd: 3, tooltip: true },
              encoding: {
                x: {
                  field: 'id',
                  type: 'ordinal',
                  sort: runIds,
                  scale: { paddingInner: 0.2, paddingOuter: barPaddingOuter },
                  axis: { labels: false, ticks: false, title: null, domain: false },
                },
                y: {
                  field: 'value',
                  type: 'quantitative',
                  axis: { title: null },
                  scale: { domain: [0, yMax || 1] },
                },
                color: { field: 'id', type: 'nominal', scale: summaryColor, legend: null },
                opacity: hoveredWorkflowId ? {
                  condition: { test: `datum.id === '${hoveredWorkflowId}'`, value: 1 },
                  value: 0.35,
                } : undefined,
                strokeWidth: hoveredWorkflowId ? {
                  condition: { test: `datum.id === '${hoveredWorkflowId}'`, value: 2 },
                  value: 0,
                } : undefined,
                stroke: hoveredWorkflowId ? {
                  condition: { test: `datum.id === '${hoveredWorkflowId}'`, value: '#000' },
                  value: 'transparent',
                } : undefined,
              },
            } as Record<string, unknown>;

            return (
              <Grid
                key={m.key as string}
                size={{ xs: isMosaic ? 6 : 12 }}
                sx={{ textAlign: 'left' }}
              >
                <ResponsiveCardVegaLite
                  title={m.label}
                  spec={spec}
                  actions={false}
                  isStatic={false}
                  tooltip={tooltipHandler}
                  signalListeners={signalListeners}
                  sx={{ width: '100%', maxWidth: '100%' }}
                  minHeight={220}
                  showInfoMessage={data.length === 0}
                  showSettings={true}
                  infoMessage={
                    <InfoMessage
                      message={`No ${m.label.toLowerCase()} data.`}
                      type="info"
                      icon={<AssessmentIcon sx={{ fontSize: 40, color: 'info.main' }} />}
                      fullHeight
                    />
                  }
                />
              </Grid>
            );
          })}

            <Grid size={{ xs: isMosaic ? 6 : 12 }}>
              <JudgePassRateChart {...summaryChartProps} />
            </Grid>
            <Grid size={{ xs: isMosaic ? 6 : 12 }}>
              <TokenSplitChart {...summaryChartProps} />
            </Grid>
            <Grid size={{ xs: isMosaic ? 6 : 12 }}>
              <LatencyCostChart {...summaryChartProps} />
            </Grid>
          </Grid>
        </>
      )}

      {/* TIMELINE / VERDICTS / RESPONSES each pick their session independently
          per run — one dropdown covering every workflow, grouped by run. */}
      {individualRunIds.length > 0 && (selectedExecutionsView === 'timeline' || selectedExecutionsView === 'verdicts' || selectedExecutionsView === 'responses') && (
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <IndependentTraceSelect
            runIds={individualRunIds}
            runNameById={runNameById}
            colorById={colorById}
            detailsByRun={detailsByRun}
            selectedIdByRun={selectedIdByRun}
            onSelect={(runId, traceId) => setManualTraceByRun(prev => ({ ...prev, [runId]: traceId }))}
          />
        </Stack>
      )}

      {hasEffectiveByRun && selectedExecutionsView === 'timeline' && (
        <>
          {/* Side-by-side trajectory waterfalls — temporarily hidden; flip SHOW_TIMELINE_WATERFALLS to restore. */}
          {SHOW_TIMELINE_WATERFALLS && (
          <Grid container spacing={1.5}>
            {individualRunIds.map((id, i) => {
              const trace = effectiveByRun[id];
              const mosaicSize = individualRunIds.length >= 3 ? 4 : 6;
              const size = isMosaic ? mosaicSize : 12;

              return (
                <Grid key={id} size={{ xs: 12, md: size }} sx={{ textAlign: 'left' }}>
                  <ResponsiveCardTable
                    title={runNameById[id] ?? id}
                    details={id === baseline ? 'baseline' : 'execution'}
                    showDownloadButton={true}
                    onDownload={() => handleDownloadTrajectoryPng(id)}
                    downloadLabel="Download as PNG"
                  >
                    <Box
                      ref={(el: HTMLDivElement | null) => { if (el) trajectoryRefs.current[id] = el; }}
                      sx={{ borderTop: `2px solid ${colorOf(id, i)}`, pt: 1 }}
                    >
                      {trace
                        ? <ObservationWaterfall observations={trace.observations} />
                        : <EmptyNote>No trace for this question in this run.</EmptyNote>}
                    </Box>
                  </ResponsiveCardTable>
                </Grid>
              );
            })}
          </Grid>
          )}

          {/* <PerTaskAnalysis byRun={effectiveByRun} runIds={individualRunIds} runNameById={runNameById} colorById={colorById} baselineId={baseline} /> */}

          {/* Cumulative race — running total time as tasks complete, in order */}
          <CumulativeRaceChart byRun={effectiveByRun} runIds={individualRunIds} runNameById={runNameById} colorById={colorById} baselineId={baseline} />
        </>
      )}

      {showGroupVerdicts && (
        <GroupVerdictMatrix
          groups={selectedGroupIds.map(id => ({
            id,
            label: groupLabelById[id] ?? id,
            traces: detailsByRun[id] ?? [],
          }))}
        />
      )}

      {hasEffectiveByRun && selectedExecutionsView === 'verdicts' && (
        <VerdictMatrix
          byRun={effectiveByRun}
          runIds={individualRunIds}
          runNameById={runNameById}
          colorById={colorById}
          baselineId={baseline}
        />
      )}

      {hasEffectiveByRun && selectedExecutionsView === 'responses' && (
        <ResponseDiff
          byRun={effectiveByRun}
          runIds={individualRunIds}
          runNameById={runNameById}
          colorById={colorById}
          baselineId={baseline}
          isMosaic={isMosaic}
        />
      )}

      {/* Graph — always independent per run, scoped to every session in the run. */}
      {selectedExecutionsView === 'graph' && (
        <GraphComparison
          detailsByRun={detailsByRun}
          runIds={individualRunIds}
          runNameById={runNameById}
          colorById={colorById}
          isMosaic={isMosaic}
        />
      )}

      {/* Step Profile — run-level rollup across every session in the run, not
          scoped to a single question at all. */}
      {/* {selectedExecutionsView === 'stepprofile' && (
        <StepProfile
          detailsByRun={detailsByRun}
          runIds={individualRunIds}
          runNameById={runNameById}
          colorById={colorById}
          baselineId={baseline}
        />
      )} */}

      {/* Annotations — scoped to the traces belonging to the currently
          selected runs; add one from the Graph tab. */}
      {selectedExecutionsView === 'annotations' && <AnnotationsBrowser scores={selectedScores} loading={anyLoading} traceSessionNames={traceSessionNames} traceNames={traceNames} traceWorkflowIds={traceWorkflowIds} experimentId={experimentId} />}
    </Stack>
  );
}
