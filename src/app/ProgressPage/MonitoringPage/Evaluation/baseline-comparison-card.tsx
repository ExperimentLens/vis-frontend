import { useMemo } from 'react';
import { Box, Stack, Tooltip, alpha, useTheme } from '@mui/material';
import { gridNumberComparator, gridStringOrNumberComparator } from '@mui/x-data-grid';
import type { GridColDef, GridComparatorFn, GridSortDirection } from '@mui/x-data-grid';
import ResponsiveCardTable from '../../../../shared/components/responsive-card-table';
import SearchableSelect from '../../../../shared/components/searchable-select';
import { EmptyNote } from '../LLMOverview/chart-kit';
import { StyledDataGrid, TruncMono } from '../LLMOverview/llm-monitoring-shared';
import { MONO } from '../../../../shared/models/observability/agentic-conventions';
import { evalLabel, isScoreMetric } from '../../../../shared/utils/eval-quality';
import type { ChangeVerdict, MetricChange } from '../../../../shared/utils/eval-quality';
import { formatPValue, formatStat } from '../../../../shared/utils/run-statistics';

export interface CandidateChanges {
  group: string;
  changes: MetricChange[];
}

interface Props {
  param: string;
  groups: string[];
  baseline: string;
  onBaselineChange: (group: string) => void;
  candidates: CandidateChanges[];
  metrics: string[];
}

type Row = { id: string; group: string; regressions: number; isBaseline?: boolean } & Record<string, MetricChange | string | number | boolean | undefined>;

const BASELINE_ROW_ID = '__baseline__';

/** Wraps a comparator so the baseline row stays on top whichever way the column is sorted. */
const pinBaseline = (compare: GridComparatorFn) => (direction: GridSortDirection): GridComparatorFn =>
  (a, b, p1, p2) => {
    if (p1.id === BASELINE_ROW_ID) return -1;
    if (p2.id === BASELINE_ROW_ID) return 1;
    const result = compare(a, b, p1, p2);
    return direction === 'desc' ? -result : result;
  };

const VERDICT_TEXT: Record<ChangeVerdict, string> = {
  regressed: 'Regressed',
  improved: 'Improved',
  noise: 'Within noise',
  unchanged: 'Unchanged',
  'no-data': 'No data',
};

const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${formatStat(Math.abs(value))}`;

const ROW_HEIGHT = 44;
/** Taller than this, the table scrolls inside the card instead of pushing the rest of the tab down. */
const MAX_TABLE_HEIGHT = 440;

/** A per-row count of regressed or improved metrics; coloured only when non-zero, blank for the baseline. */
const countColumn = (field: 'regressions' | 'improvements', headerName: string, color: string): GridColDef => ({
  field,
  headerName,
  width: 120,
  type: 'number',
  headerAlign: 'right',
  align: 'right',
  getSortComparator: pinBaseline(gridNumberComparator),
  renderCell: params => {
    const row = params.row as Row;
    const count = Number(row[field]);

    return (
      <Box component="span" sx={{ fontFamily: MONO, fontSize: '0.8rem', fontWeight: count ? 700 : 400, color: row.isBaseline || !count ? 'text.disabled' : color }}>
        {row.isBaseline ? '—' : count}
      </Box>
    );
  },
});

/** Every other configuration against a chosen baseline: what got better, worse, or only moved within noise. */
export default function BaselineComparisonCard({ param, groups, baseline, onBaselineChange, candidates, metrics }: Props) {
  const theme = useTheme();

  const columns = useMemo<GridColDef[]>(() => {
    const verdictColor: Record<ChangeVerdict, string> = {
      regressed: theme.palette.error.main,
      improved: theme.palette.success.main,
      noise: theme.palette.text.secondary,
      unchanged: theme.palette.text.secondary,
      'no-data': theme.palette.text.disabled,
    };

    return [
      {
        field: 'group',
        headerName: param || 'Group',
        flex: 1,
        minWidth: 180,
        getSortComparator: pinBaseline(gridStringOrNumberComparator),
        renderCell: params => (
          <Stack direction="row" alignItems="center" spacing={1} sx={{ height: '100%', minWidth: 0 }}>
            <TruncMono max="100%">{(params.row as Row).group}</TruncMono>
            {(params.row as Row).isBaseline && (
              <Box
                component="span"
                sx={{
                  flexShrink: 0,
                  px: 0.75,
                  py: 0.125,
                  borderRadius: 1,
                  fontSize: '0.65rem',
                  fontWeight: 700,
                  letterSpacing: 0.4,
                  textTransform: 'uppercase',
                  color: 'primary.main',
                  bgcolor: alpha(theme.palette.primary.main, 0.12),
                }}
              >
                Baseline
              </Box>
            )}
          </Stack>
        ),
      },
      countColumn('regressions', 'Regressions', 'error.main'),
      countColumn('improvements', 'Improvements', 'success.main'),
      ...metrics.map<GridColDef>(metric => ({
        field: metric,
        headerName: isScoreMetric(metric) ? evalLabel(metric) : metric,
        width: 128,
        headerAlign: 'right',
        align: 'right',
        getSortComparator: pinBaseline((a, b) => ((a as MetricChange).delta ?? 0) - ((b as MetricChange).delta ?? 0)),
        renderCell: params => {
          const c = params.value as MetricChange | undefined;

          if ((params.row as Row).isBaseline) {
            const n = c?.baseline?.n;

            return (
              <Tooltip title={c?.baseline ? `Baseline mean · n = ${n}` : 'No baseline data'}>
                <Box component="span" sx={{ fontFamily: MONO, fontSize: '0.8rem', fontWeight: 700, color: c?.baseline ? 'text.primary' : 'text.disabled' }}>
                  {c?.baseline ? formatStat(c.baseline.mean) : '—'}
                </Box>
              </Tooltip>
            );
          }

          if (!c) return null;
          const strong = c.verdict === 'regressed' || c.verdict === 'improved';

          return (
            <Tooltip
              title={c.baseline && c.candidate
                ? `${VERDICT_TEXT[c.verdict]} · ${formatStat(c.baseline.mean)} → ${formatStat(c.candidate.mean)} · `
                  + `p = ${formatPValue(c.p)} · n = ${c.baseline.n} vs ${c.candidate.n} · `
                  + `${c.direction === 'maximize' ? 'higher' : 'lower'} is better`
                : VERDICT_TEXT[c.verdict]}
            >
              <Box component="span" sx={{ fontFamily: MONO, fontSize: '0.8rem', fontWeight: strong ? 700 : 400, color: verdictColor[c.verdict] }}>
                {c.delta === null ? '—' : `${c.verdict === 'noise' ? '≈ ' : ''}${signed(c.delta)}`}
              </Box>
            </Tooltip>
          );
        },
      })),
    ];
  }, [metrics, param, theme]);

  /** Absolute baseline values per metric, taken from whichever comparison has them. */
  const baselineRow = useMemo<Row>(() => {
    const byMetric: Record<string, MetricChange> = {};

    for (const { changes } of candidates) {
      for (const c of changes) {
        if (c.baseline && !byMetric[c.metric]) byMetric[c.metric] = c;
      }
    }

    return { id: BASELINE_ROW_ID, group: baseline, regressions: 0, improvements: 0, isBaseline: true, ...byMetric };
  }, [candidates, baseline]);

  const shownRows = useMemo<Row[]>(
    () => [
      baselineRow,
      ...candidates.map(({ group, changes }) => ({
        id: group,
        group,
        regressions: changes.filter(c => c.verdict === 'regressed').length,
        improvements: changes.filter(c => c.verdict === 'improved').length,
        ...Object.fromEntries(changes.map(c => [c.metric, c])),
      })),
    ],
    [baselineRow, candidates],
  );
  const tableHeight = Math.min((shownRows.length + 1) * ROW_HEIGHT + 4, MAX_TABLE_HEIGHT);

  return (
    <ResponsiveCardTable
      title="Compared with baseline"
      details={groups.length > 1
        ? `Against ${baseline} · red regressed, green improved, ≈ within noise (needs repeats)`
        : null}
      showSettings={groups.length > 1}
      showDownloadButton={false}
      noPadding
      controlPanel={groups.length > 1 && (
        <Box >
          <SearchableSelect
            labelId="eval-baseline"
            inputLabel="Baseline"
            label="Baseline"
            value={baseline}
            options={groups}
            onChange={onBaselineChange}
            menuMaxHeight={300}
          />
        </Box>
      )}
    >
      {groups.length < 2 ? (
        <EmptyNote>
          {param ? `Only one ${param} value, so there is nothing to compare against.` : 'All runs share one configuration, so there is nothing to compare against.'}
        </EmptyNote>
      ) : (
        <Box sx={{ height: tableHeight, width: '100%' }}>
          <StyledDataGrid
            hideFooter
            disableRowSelectionOnClick
            disableColumnMenu
            rows={shownRows}
            columns={columns}
            rowHeight={ROW_HEIGHT}
            columnHeaderHeight={ROW_HEIGHT}
            initialState={{ sorting: { sortModel: [{ field: 'regressions', sort: 'desc' }] } }}
            getRowClassName={params => (params.id === BASELINE_ROW_ID ? 'baseline-row' : '')}
            sx={{
              width: '100%',
              height: '100%',
              '& .baseline-row': {
                bgcolor: alpha(theme.palette.primary.main, 0.06),
                boxShadow: `inset 3px 0 0 ${theme.palette.primary.main}`,
                borderBottom: `2px solid ${alpha(theme.palette.primary.main, 0.25)}`,
                '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.1) },
              },
            }}
          />
        </Box>
      )}
    </ResponsiveCardTable>
  );
}
