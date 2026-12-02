import type React from 'react';
import { useEffect, useRef, useMemo, useCallback } from 'react';
import type { View } from 'vega';
import type { RootState } from '../../../../store/store';
import { useAppDispatch, useAppSelector } from '../../../../store/store';
import {
  Grid,
  Container,
  Box,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  alpha,
  useTheme,
} from '@mui/material';
import ResponsiveCardVegaLite from '../../../../shared/components/responsive-card-vegalite';
import InfoMessage from '../../../../shared/components/InfoMessage';
import AssessmentIcon from '@mui/icons-material/Assessment';
import { fetchWorkflowMetrics, setComparativeVisibleMetrics, setHoveredWorkflow } from '../../../../store/slices/monitorPageSlice';
import Loader from '../../../../shared/components/loader';
import ResponsiveCardTable from '../../../../shared/components/responsive-card-table';
import { createWorkflowTooltipHandler, paletteFromTheme } from './workflow-info-tooltip';
import { Handler } from 'vega-tooltip';
import type { IMetric } from '../../../../shared/models/experiment/metric.model';

// Plain vega-tooltip table, used for group-summary bars in grouped view.
const defaultTooltipHandler = new Handler().call;

interface BaseMetric {
  id: string
  name: string
  value: number
  [key: string]: string | number | boolean | null | undefined
}

const ComparisonMetricsCharts: React.FC = () => {
  const dispatch = useAppDispatch();
  const theme = useTheme();
  const { workflowsTable, selectedWorkflowsMetrics } = useAppSelector(
    (state: RootState) => state.monitorPage,
  );
  const { workflows } = useAppSelector(
    (state: RootState) => state.progressPage,
  );
  const loadingByMetric = useAppSelector(
    (state: RootState) => state.monitorPage.selectedWorkflowsMetrics.loadingByMetric
  );

  const experimentId = useAppSelector(
    (state: RootState) => state.progressPage.experiment.data?.id || '',
  );
  const comparativeVisibleMetrics = useAppSelector((state: RootState) => state.monitorPage.comparativeVisibleMetrics);
  const previousSelectedRef = useRef<string[]>([]);
  const hasFetchedOnInit = useRef(false);
  const lastHoverRef = useRef<string | null>(null);

  const isMosaic = useAppSelector(
    (state: RootState) => state.monitorPage.isMosaic,
  );

  const { hoveredWorkflowId } = workflowsTable;
  const previousVisibleRef = useRef<string[]>([]);

  // --- Cross-chart hover highlight, decoupled from React re-renders ----------
  // The highlight lives in a static Vega `hoveredId` signal baked into every
  // spec, so changing the hovered workflow never alters spec *content* — Vega
  // never re-embeds/redraws the whole chart. We push the value into each live
  // chart view imperatively, and still mirror it to Redux so the workflow table
  // stays in sync (cross-highlight between table and charts).
  const viewsRef = useRef<Map<string, View>>(new Map());
  const hoveredRef = useRef<string>('');

  const registerView = useCallback((metricName: string, view: View) => {
    viewsRef.current.set(metricName, view);
    try {
      view.signal('hoveredId', hoveredRef.current);
      void view.runAsync();
    } catch { /* view not ready / disposed */ }
  }, []);

  const handleHoverSignal = useCallback(
    (_name: string, value: unknown) => {
      const v = value as { id?: string | string[] } | null | undefined;
      const raw = v && v.id
        ? (Array.isArray(v.id) ? v.id[0] : v.id) ?? null
        : null;

      if (raw !== lastHoverRef.current) {
        lastHoverRef.current = raw;
        dispatch(setHoveredWorkflow(raw));
      }
    },
    [dispatch],
  );

  const signalListeners = useMemo(() => ({ hover: handleHoverSignal }), [handleHoverSignal]);

  // Reliable clear: Vega's mark `mouseout` can be missed on fast bar-to-bar
  // movement (and we no longer re-embed to reset it), leaving the highlight
  // stuck. A DOM mouseleave on the chart cell always fires, so clear there.
  const clearHover = useCallback(() => {
    if (lastHoverRef.current !== null) {
      lastHoverRef.current = null;
      dispatch(setHoveredWorkflow(null));
    }
  }, [dispatch]);

  useEffect(() => {
    const id = hoveredWorkflowId === null ? '' : String(hoveredWorkflowId);

    hoveredRef.current = id;
    viewsRef.current.forEach((view) => {
      try {
        view.signal('hoveredId', id);
        void view.runAsync();
      } catch { /* view disposed */ }
    });
  }, [hoveredWorkflowId]);

  const getCommonMetrics = (workflowIds: string[]) => {
    if (!workflowIds.length) return [];

    const allMetrics = workflowIds.map(id =>
      workflows.data.find(wf => wf.id === id)?.metrics?.map(m => m.name) || []
    );

    return allMetrics.reduce((acc, curr) => acc.filter(m => curr.includes(m)));
  };

  // when we fetch workflows we need to clear the previous metrics and fetch new in case they are changed
  useEffect(() => {
    hasFetchedOnInit.current = false;
  }, [workflows.data]);

  useEffect(() => {
    hasFetchedOnInit.current = false;
  }, [workflowsTable.groupBy]);

  // fetch first five common selected workflows metrics
  useEffect(() => {
    if (
      workflowsTable.initialized &&
      experimentId &&
      !hasFetchedOnInit.current &&
      comparativeVisibleMetrics.length === 0
    ) {
      const isGrouped = workflowsTable.groupBy.length > 0;

      const initialMetrics = (isGrouped
        ? workflowsTable.uniqueMetrics
        : getCommonMetrics(workflowsTable.selectedWorkflows)
      )
        .filter(m => m !== 'rating')
        .slice(0, 5);

      if (initialMetrics.length === 0) return;

      dispatch(setComparativeVisibleMetrics(initialMetrics));

      if (!isGrouped && workflowsTable.selectedWorkflows.length > 0) {
        workflowsTable.selectedWorkflows.forEach(workflowId => {
          dispatch(fetchWorkflowMetrics({ experimentId, workflowId, metricNames: initialMetrics }));
        });

        previousSelectedRef.current = workflowsTable.selectedWorkflows;
      }

      hasFetchedOnInit.current = true;
    }
  }, [workflows.data, workflowsTable.initialized, workflowsTable.selectedWorkflows]);

  // fetch only new selected workflows
  useEffect(() => {
    if (!workflowsTable.initialized || !experimentId || !hasFetchedOnInit.current) return;

    const previousSelected = previousSelectedRef.current;
    const currentSelected = workflowsTable.selectedWorkflows;

    const added = currentSelected.filter(id => !previousSelected.includes(id));

    previousSelectedRef.current = currentSelected;

    added.forEach(workflowId => {
      const availableMetricNames =
        workflows.data.find(wf => wf.id === workflowId)?.metrics?.map(m => m.name) || [];

      const comparativeMetrics = comparativeVisibleMetrics
        .filter(m => m !== 'rating')
        .filter(m => availableMetricNames.includes(m));

      const existingWorkflows = selectedWorkflowsMetrics.data?.[workflowId] || [];
      const existingNames = new Set(existingWorkflows.map(m => m.name));

      const missingMetrics = comparativeMetrics.filter(m => !existingNames.has(m));

      if (missingMetrics.length) {
        dispatch(fetchWorkflowMetrics({ experimentId, workflowId, metricNames: missingMetrics }));
      }
    });
  }, [workflowsTable.selectedWorkflows, workflowsTable.initialized]);

  // fetch only new selected metrics
  useEffect(() => {
    if (!experimentId || !workflowsTable.initialized) return;

    const prev = previousVisibleRef.current;
    const curr = comparativeVisibleMetrics;

    const added = curr.filter(m => !prev.includes(m));

    if (added.length > 0) {
      workflowsTable.selectedWorkflows.forEach(workflowId => {
        const metricNames = workflows.data
          .find(wf => wf.id === workflowId)
          ?.metrics?.map(m => m.name)
          .filter(m => added.includes(m));

        if (metricNames?.length) {
          dispatch(fetchWorkflowMetrics({ experimentId, workflowId, metricNames }));
        }
      });
    }

    previousVisibleRef.current = curr;
  }, [comparativeVisibleMetrics]);

  const normalizeTimestamp = (timestamp: number | undefined): string | undefined => {
    if (timestamp === null || timestamp === undefined) return undefined;
    const date = new Date(timestamp);

    return isNaN(date.getTime()) ? undefined : date.toISOString();
  };

  const isMetricPending = (metricName: string) => {
    return workflowsTable.selectedWorkflows.some((wid) => {
      const m = loadingByMetric?.[wid];

      return m ? !!m[metricName] : false;
    });
  };

  // Metric cells on a table row are formatted strings (see handleAggregation in
  // workflow-table.tsx), so parse them back to numbers the same way here.
  const parseMetricCell = (raw: unknown): number => {
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'string' && raw.trim() !== '') return Number(raw.replace(/,/g, ''));

    return NaN;
  };

  const pickLatestMetricValue = (series: IMetric[] | undefined): number | null => {
    if (!series || series.length === 0) return null;

    const latest = series.reduce((best, current) => {
      if (current.step !== null && current.step !== undefined && best.step !== null && best.step !== undefined) {
        return current.step > best.step ? current : best;
      }

      return current.timestamp > best.timestamp ? current : best;
    }, series[0]);

    return Number.isFinite(latest.value) ? latest.value : null;
  };

  const groupedMetrics: Record<string, BaseMetric[]> = {};

  if (workflowsTable.groupBy.length > 0) {
    // A selection can mix group-summary rows with individual member rows
    // (picked by expanding a group) — render both as bars on the same chart:
    // groups contribute their averaged value, members their latest value.
    const groupRowIds = new Set(workflowsTable.aggregatedRows.map(row => row.id));
    const selectedGroupIds = workflowsTable.selectedWorkflows.filter(id => groupRowIds.has(id));
    const selectedMemberIds = workflowsTable.selectedWorkflows.filter(id => !groupRowIds.has(id));

    workflowsTable.uniqueMetrics
      .filter(metric => metric !== 'rating')
      .filter(metric => comparativeVisibleMetrics.includes(metric))
      .forEach(metricName => {
        groupedMetrics[metricName] = [];

        workflowsTable.aggregatedRows
          .filter(row => selectedGroupIds.includes(row.id))
          .forEach(row => {
            // One point per member (not the pre-averaged group value) — enough
            // of these let the chart draw a boxplot instead of a single bar,
            // so the spread across a group's runs isn't hidden behind the mean.
            const memberIds = workflowsTable.grouppedWorkflows[row.id] ?? [];

            memberIds.forEach(memberWorkflowId => {
              // grouppedWorkflows holds each member's `workflowId` (see
              // handleAggregation in workflow-table.tsx), so match on that.
              const memberRow = workflowsTable.filteredRows.find(r => r.workflowId === memberWorkflowId);
              const value = parseMetricCell(memberRow?.[metricName]);

              // Members that haven't logged this metric are left out of the
              // distribution; `memberCount` keeps the group's full size so the
              // tooltip can say "3 of 6".
              if (!Number.isFinite(value)) return;

              const enriched: BaseMetric = {
                id: row.id,
                name: metricName,
                value,
                label: row.workflowId, // e.g. "3 workflows"
                isGroup: true,
                memberCount: memberIds.length,              };

              workflowsTable.groupBy.forEach(groupKey => {
                enriched[groupKey] = row[groupKey];
              });

              groupedMetrics[metricName].push(enriched);
            });
          });

        selectedMemberIds.forEach(workflowId => {
          const row = workflowsTable.filteredRows.find(r => r.id === workflowId);
          const metricEntry = selectedWorkflowsMetrics.data?.[workflowId]?.find(m => m.name === metricName);
          const value = pickLatestMetricValue(metricEntry?.seriesMetric);

          if (value !== null) {
            const enriched: BaseMetric = {
              id: workflowId,
              name: metricName,
              value,
              label: workflows.data.find(wf => wf.id === workflowId)?.name || workflowId,
              isGroup: false,
            };

            workflowsTable.groupBy.forEach(groupKey => {
              enriched[groupKey] = row?.[groupKey];
            });

            groupedMetrics[metricName].push(enriched);
          }
        });
      });

  } else {
    const selectedWorkflowIds = workflowsTable.selectedWorkflows;

    selectedWorkflowIds.forEach(workflowId => {
      const metrics = selectedWorkflowsMetrics?.data?.[workflowId] || [];
      const row = workflowsTable.filteredRows.find(r => r.id === workflowId);

      metrics.filter(({ name }) => name !== 'rating' && comparativeVisibleMetrics.includes(name))
        .forEach(({ name, seriesMetric }) => {
          if (name === 'rating') return;

          seriesMetric.forEach(metric => {
            if (typeof metric.value !== 'number' || isNaN(metric.value)) return;

            const enriched: BaseMetric = {
              id: workflowId,
              name,
              value: metric.value,
              step: metric.step,
              timestamp: normalizeTimestamp(metric.timestamp),
            };

            workflowsTable.groupBy.forEach(groupKey => {
              enriched[groupKey] = row?.[groupKey];
            });

            if (!groupedMetrics[name]) {
              groupedMetrics[name] = [];
            }

            groupedMetrics[name].push(enriched);
          });
        });
    });
  }

  // An empty array is still truthy, so a plain `groupedMetrics[m]` check let a
  // metric with zero valid points through — Math.min/max on [] then produced
  // an Infinity/-Infinity y-domain and silently crashed that chart's Vega-Lite
  // embed, leaving the card blank.
  const metricNames = comparativeVisibleMetrics.filter((m) => groupedMetrics[m]?.length);

  // --- Hyperparameter × metric pivot table --------------------------------
  // One row per selected workflow, one column per distinct param it logged
  // plus the currently-visible metrics — so differences across many runs
  // (e.g. a grid search) can be scanned at a glance instead of paging
  // through a separate chart per metric. Only meaningful per-workflow, so
  // it sits out when rows are grouped into aggregates.
  const isGroupedView = workflowsTable.groupBy.length > 0;
  const selectedWorkflowIds = workflowsTable.selectedWorkflows;

  const pivotParamNames = !isGroupedView
    ? Array.from(
      new Set(
        selectedWorkflowIds.flatMap(id =>
          (workflows.data.find(wf => wf.id === id)?.params ?? []).map(p => p.name),
        ),
      ),
    )
    : [];

  const pivotRows = !isGroupedView
    ? selectedWorkflowIds.map(id => {
      const workflow = workflows.data.find(wf => wf.id === id);
      const metricsForWorkflow = selectedWorkflowsMetrics.data?.[id] ?? [];

      return {
        id,
        name: workflow?.name || id,
        color: workflowsTable.workflowColors[id] || '#000000',
        params: Object.fromEntries(
          pivotParamNames.map(p => [p, workflow?.params?.find(param => param.name === p)?.value ?? null]),
        ),
        metrics: Object.fromEntries(
          metricNames.map(m => [
            m,
            pickLatestMetricValue(metricsForWorkflow.find(entry => entry.name === m)?.seriesMetric),
          ]),
        ),
      };
    })
    : [];

  const metricColumnRanges = Object.fromEntries(
    metricNames.map(m => {
      const values = pivotRows.map(row => row.metrics[m]).filter((v): v is number => v !== null);

      return [m, values.length ? { min: Math.min(...values), max: Math.max(...values) } : null];
    }),
  );

  const heatmapColor = (value: number | null, range: { min: number; max: number } | null) => {
    if (value === null || !range) return undefined;

    const span = range.max - range.min;
    const normalized = span === 0 ? 0.5 : (value - range.min) / span;

    // Sequential, one hue, light → dark — magnitude only (not a good/bad
    // judgment, since polarity differs by metric, e.g. latency vs. accuracy).
    return alpha(theme.palette.primary.main, 0.08 + normalized * 0.42);
  };

  // const showPivotTable = !isGroupedView && pivotRows.length > 0;
    const showPivotTable = false;


  const renderCharts = metricNames.map((metricName) => {
    const metricSeries = groupedMetrics[metricName];

    if (isMetricPending(metricName)) {
      return (
        <Grid
          size={{ xs: isMosaic ? 6 : 12 }}
          key={metricName}
          sx={{ textAlign: 'left' }}
          onMouseLeave={clearHover}
        >
          <ResponsiveCardTable
            title={metricName}
            minHeight={300}
            showSettings={false}
            // Reserve the gear's footprint while loading so it doesn't pop in and
            // shove the fullscreen button when the chart swaps in.
            headerActions={<Box aria-hidden sx={{ width: 30, height: 30 }} />}
          >
            <Loader />
          </ResponsiveCardTable>
        </Grid>
      );
    }
    const isGrouped = workflowsTable.groupBy.length > 0;

    // Determine if line chart is needed: any workflow with multiple values for this metric
    const isLineChart = (() => {
      if (isGrouped) return false;

      const workflowCounts = new Map<string, number>();

      metricSeries.forEach(m => {
        workflowCounts.set(m.id, (workflowCounts.get(m.id) ?? 0) + 1);
      });

      return Array.from(workflowCounts.values()).some(count => count > 1);
    })();

    const hasStep = isLineChart && metricSeries.every(m => m.step !== undefined && m.step !== null);
    const hasTimestamp = metricSeries.some(m => m.timestamp !== undefined && m.timestamp !== null);

    const xField = isLineChart
      ? hasStep
        ? 'step'
        : hasTimestamp
          ? 'timestamp'
          : 'id'
      : 'id';

    const xType = xField === 'timestamp' ? 'temporal' : 'ordinal';

    const xTitle = (() => {
      if (!isLineChart) return isGrouped ? workflowsTable.groupBy.join(', ') : 'Workflow';
      if (xField === 'timestamp') return 'Timestamp';
      if (xField === 'step') return isGrouped ? workflowsTable.groupBy.join(', ') : 'Step';

      return 'Workflow';
    })();

    // Set up color scale
    const workflowColorScale = workflowsTable.selectedWorkflows.map(id => ({
      id,
      color: workflowsTable.workflowColors[id] || '#000000',
    }));

    // Grouped view: split each group's member points into boxplot groups
    // (enough members to show a real distribution) and bar groups (too few
    // members, or an individually-expanded single workflow) — those collapse
    // to one averaged point each, same as every group used to render.
    const MIN_BOX_MEMBERS = 3;

    let boxData: BaseMetric[] = [];
    let barData: BaseMetric[] = metricSeries;
    // One pre-computed five-number summary per boxplot group. Vega-Lite's
    // composite `boxplot` mark can't take a custom multi-field tooltip (it
    // keeps only the last aggregated tooltip field), so the box is drawn from
    // these rows with plain rule/bar/tick marks instead.
    const boxSummaries: BaseMetric[] = [];

    if (isGrouped) {
      const byId = new Map<string, BaseMetric[]>();

      metricSeries.forEach(d => {
        const key = String(d.id);
        const bucket = byId.get(key);

        if (bucket) bucket.push(d); else byId.set(key, [d]);
      });

      boxData = [];
      barData = [];

      byId.forEach(points => {
        if (points[0]?.isGroup && points.length >= MIN_BOX_MEMBERS) {
          boxData.push(...points);

          // Linear-interpolated quantiles (R-7, same as d3/Vega's q1/q3).
          const sorted = points.map(p => p.value).sort((a, b) => a - b);
          const quantile = (q: number) => {
            const pos = (sorted.length - 1) * q;
            const lo = Math.floor(pos);
            const hi = Math.ceil(pos);

            return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
          };
          const total = Number(points[0].memberCount ?? points.length);
          const summary: BaseMetric = {
            id: points[0].id,
            name: points[0].name,
            value: quantile(0.5),
            label: points[0].label,
            isGroup: true,
            min: sorted[0],
            q1: quantile(0.25),
            median: quantile(0.5),
            q3: quantile(0.75),
            max: sorted[sorted.length - 1],
            runs: total > points.length ? `${points.length} of ${total}` : String(points.length),
          };

          workflowsTable.groupBy.forEach(field => {
            summary[field] = points[0][field];
          });
          boxSummaries.push(summary);
        } else if (points[0]?.isGroup) {
          const avg = points.reduce((sum, p) => sum + p.value, 0) / points.length;

          barData.push({ ...points[0], value: Number(avg.toFixed(3)) });
        } else {
          barData.push(...points);
        }
      });
    }

    const hasBoxLayer = boxData.length > 0;

    const numericValues = [...boxData, ...barData]
      .map(d => d.value)
      .filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));

    const yMin = Math.min(...numericValues);
    const yMax = Math.max(...numericValues);

    const equalPadding = 0.05;

    const yScale =
    isLineChart
      ? {
        zero: false,
        nice: false,
        domain: [yMin - equalPadding, yMax + equalPadding],
      }
      : {
        domain: [0, yMax * 1.05],
      };

    const mark = isLineChart
      ? {
        type: 'line',
        tooltip: true,
        point: {
          size: 20,
        },
      }
      : { type: 'bar', tooltip: true };

    // Grouped view mixes group-summary bars (averaged) with individual member
    // bars (latest value). Build the tooltip object per datum: groups get the
    // plain "AVG Value" table; members pass their id/value through so the
    // tooltip handler below can render the rich workflow tooltip for them.
    const groupedTooltipExpr = (() => {
      if (!isGrouped) return null;
      const groupEntries = [
        `'Workflow / Group': datum.label`,
        ...workflowsTable.groupBy.map(field => `${JSON.stringify(field)}: datum[${JSON.stringify(field)}]`),
        `'AVG Value': datum.value`,
      ].join(', ');

      return `datum.isGroup ? {${groupEntries}} : {id: datum.id, value: datum.value}`;
    })();

    // Cap the bar width so a single (or few) selected workflow doesn't render a
    // giant bar. Band-scale padding is width-independent, so padding a lone bar
    // makes it match the width it would have when ~2 bars are present.
    const barCount = new Set(metricSeries.map(d => String(d[xField]))).size;
    const barPaddingOuter = Math.max(0.05, (2.1 - barCount) / 2);

    // The "hover" point selection binds a mouseover listener; it's only kept
    // on plain (non-composite) layers. A boxplot mark expands internally into
    // several primitive sub-layers, and sharing an event-bound selection with
    // it via top-level `params` gets that selection's signal ("hover_tuple")
    // compiled more than once — Vega then throws "Duplicate signal name" and
    // the whole embed aborts. The static `hoveredId` signal has no listener,
    // so it's safe to keep shared/top-level across every layer.
    const hoverSelection = {
      name: 'hover',
      select: { type: 'point', fields: ['id'], on: 'mouseover', clear: 'mouseout' },
    };
    // Highlight target, updated imperatively (see registerView / hover effect)
    // so hovering never changes the spec content and never re-embeds Vega.
    const hoveredIdSignal = { name: 'hoveredId', value: '' };
    const hoverParams = [hoverSelection, hoveredIdSignal];

    // Shared across both the single-mark and layered (box + bar) specs below.
    const sharedEncoding = {
      x: {
        field: xField,
        type: xType,
        ...(isLineChart ? {} : { scale: { paddingInner: 0.1, paddingOuter: barPaddingOuter } }),
        axis: {
          title: xTitle,
          ...(xType === 'temporal' ? { format: '%b %d %H:%M' } : { labels: false }),
        },
      },
      y: {
        field: 'value',
        type: 'quantitative',
        axis: { title: metricName },
        scale: yScale,
      },
      color: {
        field: 'id',
        type: 'nominal',
        scale: {
          domain: workflowColorScale.map(w => w.id),
          range: workflowColorScale.map(w => w.color),
        },
        legend: null,
      },
      // Static highlight driven by the `hoveredId` signal: dim non-hovered
      // marks; when nothing is hovered (signal === '') everything is full
      // opacity.
      opacity: {
        condition: { test: "hoveredId === '' || datum.id === hoveredId", value: 1 },
        value: 0.35,
      },
    };

    const strokeHighlight = {
      // Stroke outline only for bars — for lines the colour *is* the stroke,
      // so overriding it would hide the line; boxplot skips it too (dimming
      // via opacity alone reads cleanly on a compound mark).
      strokeWidth: {
        condition: { test: "hoveredId !== '' && datum.id === hoveredId", value: 3 },
        value: 0,
      },
      stroke: {
        condition: { test: "hoveredId !== '' && datum.id === hoveredId", value: '#000' },
        value: 'transparent',
      },
    };

    const barMark = groupedTooltipExpr
      ? { ...mark, tooltip: { expr: groupedTooltipExpr } }
      : mark;

    const barTooltipEncoding = isGrouped ? {} : { tooltip: [
      { field: 'id', type: 'nominal', title: 'Workflow' },
      ...workflowsTable.groupBy.map(field => ({
        field,
        type: 'nominal',
        title: field
      })),
      ...(isLineChart && xField !== 'id'
        ? [{ field: xField, type: xType, title: xTitle }]
        : []),
      {
        field: 'value',
        type: 'quantitative',
        title: 'Value',
      },
    ] };

    // Explicit "Median" title lets the tooltip routing below recognize a box
    // summary.
    const boxTooltip = [
      { field: 'label', type: 'nominal', title: 'Group' },
      ...workflowsTable.groupBy.map(field => ({ field, type: 'nominal', title: field })),
      { field: 'max', type: 'quantitative', title: 'Max', format: '.4~f' },
      { field: 'q3', type: 'quantitative', title: 'Q3', format: '.4~f' },
      { field: 'median', type: 'quantitative', title: 'Median', format: '.4~f' },
      { field: 'q1', type: 'quantitative', title: 'Q1', format: '.4~f' },
      { field: 'min', type: 'quantitative', title: 'Min', format: '.4~f' },
      { field: 'runs', type: 'nominal', title: 'Runs' },
    ];

    // Vega-Lite spec. A grouped chart with at least one group large enough
    // for a boxplot layers it alongside a bar layer for the rest (small
    // groups, individually-expanded members) — both share x/y/color/opacity.
    // Everything else keeps the single mark/encoding shape used before.
    const chartSpec = hasBoxLayer
      ? {
        params: [hoveredIdSignal],
        encoding: sharedEncoding,
        // Each layer below overrides this with its own shaped data; kept at
        // the top level too so "Download Data as JSON" has something to read.
        data: { values: [...boxData, ...barData] },
        layer: [
          // Box drawn from pre-computed summaries: whisker (min→max), box
          // (Q1→Q3), dotted median line. Each part carries the same tooltip.
          {
            data: { values: boxSummaries },
            mark: { type: 'rule', color: theme.palette.text.primary },
            encoding: {
              y: { ...sharedEncoding.y, field: 'min' },
              y2: { field: 'max' },
              color: { value: theme.palette.text.primary },
              tooltip: boxTooltip,
            },
          },
          {
            data: { values: boxSummaries },
            mark: { type: 'bar', width: { band: 0.75 } },
            encoding: {
              y: { ...sharedEncoding.y, field: 'q1' },
              y2: { field: 'q3' },
              tooltip: boxTooltip,
            },
          },
          {
            // Dotted median line spanning the box's width (box is 0.75 of
            // the band, centered → 0.125 … 0.875).
            data: { values: boxSummaries },
            mark: { type: 'rule', strokeDash: [2, 2], strokeWidth: 1.5 },
            encoding: {
              x: { ...sharedEncoding.x, bandPosition: 0.125 },
              x2: { field: xField, bandPosition: 0.875 },
              y: { ...sharedEncoding.y, field: 'median' },
              color: { value: '#000000' },
              tooltip: boxTooltip,
            },
          },
          ...(barData.length > 0 ? [{
            data: { values: barData },
            mark: barMark,
            params: [hoverSelection],
            encoding: strokeHighlight,
          }] : []),
        ],
      }
      : {
        params: hoverParams,
        mark: barMark,
        encoding: {
          ...sharedEncoding,
          ...(isLineChart ? {} : strokeHighlight),
          ...barTooltipEncoding,
        },
        data: { values: barData },
      };
    const workflowTooltipHandler = createWorkflowTooltipHandler({
      metricName,
      // In grouped view only individual member bars use this handler.
      metricSeries: isGrouped ? metricSeries.filter(d => !d.isGroup) : metricSeries,
      isLineChart,
      xField: xField,
      workflowsData: workflows.data,
      experimentId,
      palette: paletteFromTheme(theme),
      colorMapping: workflowsTable.workflowColors,
      highlightParams: isGrouped ? workflowsTable.groupBy : undefined,
    });

    // Grouped view: member bars → workflow tooltip, group bars and boxplot
    // summaries (recognized by the "Median" field set on the box layer above)
    // → the plain default table.
    const tooltipHandler: typeof workflowTooltipHandler = isGrouped
      ? (handler, event, item, value) => {
        const isBoxSummary = value && typeof value === 'object' && 'Median' in value;
        const isMember = !isBoxSummary && value && typeof value === 'object' && 'id' in value && !('AVG Value' in value);

        return (isMember ? workflowTooltipHandler : defaultTooltipHandler)(handler, event, item, value);
      }
      : workflowTooltipHandler;

    return (
      <Grid
        size={{ xs: isMosaic ? 6 : 12 }}
        key={metricName}
        sx={{ textAlign: 'left' }}
        onMouseLeave={clearHover}
      >
        <ResponsiveCardVegaLite
          spec={chartSpec}
          actions={false}
          isStatic={false}
          title={metricName}
          sx={{ width: '100%', maxWidth: '100%' }}
          showSettings={true}
          tooltip={tooltipHandler}
          // The sort control only knows how to re-sort a single bar mark —
          // hide it rather than offer a no-op once a boxplot layer is present.
          enableSorting={!isLineChart && !hasBoxLayer}
          signalListeners={signalListeners}
          onNewView={(view) => registerView(metricName, view)}
        />
      </Grid>
    );
  });

  if (workflowsTable.selectedWorkflows.length === 0) {
    return (
      <InfoMessage
        message="Select Workflows to display comparisons over metrics."
        type="info"
        icon={<AssessmentIcon sx={{ fontSize: 40, color: 'info.main' }} />}
        fullHeight
      />
    );
  }

  if (comparativeVisibleMetrics.length === 0) {
    return (
      <InfoMessage
        message="Select metrics to display."
        type="info"
        icon={<AssessmentIcon sx={{ fontSize: 40, color: 'info.main' }} />}
        fullHeight
      />
    );
  }

  return (
    <Container maxWidth={false} sx={{ padding: 2 }} >

      {showPivotTable && (
        <Box sx={{ mb: 2 }}>
          <ResponsiveCardTable title="Hyperparameter comparison" showSettings={false} noPadding>
            <TableContainer sx={{ maxWidth: '100%', overflowX: 'auto' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Workflow</TableCell>
                    {pivotParamNames.map(p => (
                      <TableCell key={p} align="center" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {p}
                      </TableCell>
                    ))}
                    {metricNames.map(m => (
                      <TableCell key={m} align="center" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {m}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pivotRows.map(row => (
                    <TableRow
                      key={row.id}
                      hover
                      onMouseEnter={() => dispatch(setHoveredWorkflow(row.id))}
                      onMouseLeave={clearHover}
                    >
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                          <Box
                            sx={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              bgcolor: row.color,
                              flexShrink: 0,
                            }}
                          />
                          <Typography variant="body2" noWrap sx={{ maxWidth: 220 }} title={row.name}>
                            {row.name}
                          </Typography>
                        </Box>
                      </TableCell>
                      {pivotParamNames.map(p => (
                        <TableCell key={p} align="center" sx={{ whiteSpace: 'nowrap' }}>
                          {row.params[p] ?? '—'}
                        </TableCell>
                      ))}
                      {metricNames.map(m => (
                        <TableCell
                          key={m}
                          align="center"
                          sx={{
                            whiteSpace: 'nowrap',
                            bgcolor: heatmapColor(row.metrics[m], metricColumnRanges[m]),
                          }}
                        >
                          {row.metrics[m] === null ? '—' : row.metrics[m]}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveCardTable>
        </Box>
      )}

      <Grid
        container
        spacing={2}
        sx={{ width: '100%', margin: '0 auto', flexWrap: 'wrap' }}
      >
        {renderCharts}
      </Grid>
    </Container>
  );
};

export default ComparisonMetricsCharts;