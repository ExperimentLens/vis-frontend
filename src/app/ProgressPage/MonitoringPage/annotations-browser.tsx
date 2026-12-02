import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Chip, IconButton, Tooltip, Typography, alpha } from '@mui/material';
import type { GridColDef } from '@mui/x-data-grid';
import LaunchIcon from '@mui/icons-material/Launch';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import type { Score } from '../../../shared/models/observability/score';
import ResponsiveCardTable from '../../../shared/components/responsive-card-table';
import InfoMessage from '../../../shared/components/InfoMessage';
import AssessmentIcon from '@mui/icons-material/Assessment';
import { StyledDataGrid } from './LLMOverview/llm-monitoring-shared';
import { SCORE_SOURCE_COLOR, SCORE_SOURCE_LABEL, TONE_COLOR, TONE_LABEL, dimensionLabel, scoreSource, scoreTone } from '../../Tasks/Observability/score-dimensions';

// Shared "where do I see everything that's been annotated" table — used both
// scoped to a Compare selection and scoped to a whole experiment's traces
// (Traces tab), which can mean many thousands of scores, so this is a real
// (virtualized, paginated) data grid rather than a plain CSS grid: a
// thousand-plus un-virtualized rows is what used to freeze the tab. The
// "Needs review" filter is what turns the list into a queue: skip everything
// that's fine, look only at what a reviewer flagged as bad (low score,
// "Missed escalation", etc).

const formatTimestamp = (iso: string) => {
  const d = new Date(iso);

  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

interface AnnotationsBrowserProps {
  // Every score in scope (a Compare selection, or a whole experiment).
  scores: Score[];
  loading: boolean;
  // traceId -> the name of the run/session it belongs to.
  traceSessionNames?: Record<string, string>;
  // traceId -> the trace's own name, shown in place of the raw id.
  traceNames?: Record<string, string>;
  // traceId -> id of the run/workflow it belongs to, used to open the trace.
  traceWorkflowIds?: Record<string, string>;
  experimentId?: string;
  // Overrides for the card's subtitle and the empty state, so callers scoped
  // differently (a Compare selection vs. a whole experiment) can say so.
  subtitle?: string;
  emptyMessage?: string;
}

const AnnotationsBrowser = ({
  scores,
  loading,
  traceSessionNames,
  traceNames,
  traceWorkflowIds,
  experimentId,
  subtitle,
  emptyMessage,
}: AnnotationsBrowserProps) => {
  const navigate = useNavigate();
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false);

  const sorted = useMemo(
    () => [...scores].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()),
    [scores],
  );

  const needsReviewCount = useMemo(
    () => sorted.filter(s => scoreTone(s) !== 'good').length,
    [sorted],
  );

  const visible = needsReviewOnly ? sorted.filter(s => scoreTone(s) !== 'good') : sorted;

  const columns = useMemo<GridColDef[]>(() => [
    {
      field: 'session',
      headerName: 'Session',
      width: 150,
      valueGetter: (_v, row: Score) => traceSessionNames?.[row.traceId] ?? '—',
      renderCell: p => <Typography variant="body2" noWrap title={String(p.value)}>{String(p.value)}</Typography>,
    },
    {
      field: 'trace',
      headerName: 'Trace',
      width: 140,
      valueGetter: (_v, row: Score) => traceNames?.[row.traceId] ?? row.traceId,
      renderCell: p => <Typography variant="body2" noWrap title={String(p.value)}>{String(p.value)}</Typography>,
    },
    {
      field: 'scope',
      headerName: 'Scope',
      width: 70,
      valueGetter: (_v, row: Score) => (row.observationId ? 'step' : 'trace'),
      renderCell: p => (
        p.value === 'step'
          ? <Chip size="small" label="step" sx={{ height: 18, fontSize: '0.6rem', bgcolor: alpha('#3766AF', 0.1), color: '#3766AF' }} />
          : <Chip size="small" label="trace" sx={{ height: 18, fontSize: '0.6rem' }} />
      ),
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 120,
      valueGetter: (_v, row: Score) => scoreTone(row),
      renderCell: p => {
        const tone = p.value as ReturnType<typeof scoreTone>;
        const color = TONE_COLOR[tone];

        return (
          <Chip
            size="small"
            icon={tone === 'bad' ? <FlagRoundedIcon sx={{ fontSize: '12px !important' }} /> : undefined}
            label={TONE_LABEL[tone]}
            sx={{ height: 18, fontSize: '0.6rem', fontWeight: 700, bgcolor: alpha(color, 0.12), color }}
          />
        );
      },
    },
    {
      field: 'source',
      headerName: 'Source',
      width: 90,
      valueGetter: (_v, row: Score) => scoreSource(row.name),
      renderCell: p => {
        const source = p.value as ReturnType<typeof scoreSource>;
        const color = SCORE_SOURCE_COLOR[source];

        return (
          <Chip
            size="small"
            label={SCORE_SOURCE_LABEL[source]}
            sx={{ height: 18, fontSize: '0.6rem', fontWeight: 700, bgcolor: alpha(color, 0.12), color }}
          />
        );
      },
    },
    {
      field: 'name',
      headerName: 'Name',
      width: 170,
      valueGetter: (_v, row: Score) => dimensionLabel(row.name),
    },
    {
      field: 'value',
      headerName: 'Value',
      flex: 1,
      minWidth: 100,
      valueGetter: (_v, row: Score) => row.stringValue ?? row.value ?? '—',
      renderCell: p => <Typography variant="body2" sx={{ fontWeight: 700 }}>{String(p.value)}</Typography>,
    },
    {
      field: 'comment',
      headerName: 'Comment',
      flex: 1.4,
      minWidth: 160,
      renderCell: p => <Typography variant="body2" color="text.secondary" noWrap title={String(p.value ?? '')}>{String(p.value || '—')}</Typography>,
    },
    {
      field: 'timestamp',
      headerName: 'When',
      width: 170,
      valueFormatter: (value: string) => formatTimestamp(value),
    },
    {
      field: 'action',
      headerName: '',
      width: 56,
      sortable: false,
      filterable: false,
      align: 'center',
      headerAlign: 'center',
      renderCell: p => {
        const row = p.row as Score;
        const workflowId = experimentId && traceWorkflowIds?.[row.traceId];

        if (!workflowId) return null;

        return (
          <Tooltip title="Open trace">
            <IconButton
              size="small"
              color="primary"
              onClick={() => navigate(`/${experimentId}/workflow?workflowId=${workflowId}&traceId=${row.traceId}`)}
            >
              <LaunchIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        );
      },
    },
  ], [traceSessionNames, traceNames, traceWorkflowIds, experimentId, navigate]);

  if (loading && scores.length === 0) {
    return <InfoMessage message="Loading annotations…" type="info" fullHeight />;
  }

  if (scores.length === 0) {
    return (
      <InfoMessage
        message={emptyMessage ?? 'No annotations for the selected sessions yet — annotate a step or trace from the Graph tab to see it here.'}
        type="info"
        icon={<AssessmentIcon sx={{ fontSize: 40, color: 'info.main' }} />}
        fullHeight
      />
    );
  }

  return (
    <ResponsiveCardTable
      title="Annotations"
      details={subtitle ?? `${scores.length} across the selected sessions`}
      noPadding
      headerActions={
        <Chip
          size="small"
          icon={<FlagRoundedIcon sx={{ fontSize: '14px !important' }} />}
          label={`Needs review only (${needsReviewCount})`}
          onClick={() => setNeedsReviewOnly(v => !v)}
          sx={{
            fontSize: '0.68rem',
            fontWeight: 700,
            bgcolor: needsReviewOnly ? '#dc2626' : 'transparent',
            color: needsReviewOnly ? '#ffffff' : '#dc2626',
            border: '1px solid #dc2626',
          }}
        />
      }
    >
      {visible.length === 0 ? (
        <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Typography variant="body2" color="text.secondary">Nothing needs review right now.</Typography>
        </Box>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, width: '100%' }}>
          <StyledDataGrid
            getRowId={row => (row as Score).id}
            density="compact"
            disableColumnMenu
            disableRowSelectionOnClick
            rows={visible}
            columns={columns}
            rowHeight={40}
            initialState={{ pagination: { paginationModel: { pageSize: 50, page: 0 } } }}
            pageSizeOptions={[25, 50, 100]}
            sx={{ width: '100%', height: '100%', border: 'none' }}
          />
        </Box>
      )}
    </ResponsiveCardTable>
  );
};

export default AnnotationsBrowser;
