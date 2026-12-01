import type {
  GridAlignment,
  GridColumnNode,
  GridRowSelectionModel,
} from '@mui/x-data-grid';
import { DataGrid } from '@mui/x-data-grid';
import ToolbarWorkflow from './toolbar-workflow-table';
import Paper from '@mui/material/Paper';
import Box from '@mui/material/Box';
import StopIcon from '@mui/icons-material/Stop';
import LaunchIcon from '@mui/icons-material/Launch';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { MONITOR_TAB, setSelectedTab, setWorkflowsTable, bulkToggleWorkflowSelection, setHoveredWorkflow, setVisibleTable, setExpandedGroup, setExpandedWorkflowTrace } from '../../../../store/slices/monitorPageSlice';
import { useAppDispatch, useAppSelector } from '../../../../store/store';
import type { RootState } from '../../../../store/store';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, alpha, Badge,  Button, Chip, CircularProgress,  FormControl,  IconButton, Popover, Snackbar, styled, TextField, Tooltip, Typography, useTheme } from '@mui/material';
import FilterBar from '../../../../shared/components/filter-bar';
import ProgressBar from '../../../../shared/components/prgress-bar';
import debounce from 'lodash/debounce';
import type { CustomGridColDef } from '../../../../shared/types/table-types';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import WorkflowRating from './workflow-rating';
import InfoMessage from '../../../../shared/components/InfoMessage';
import ScheduleIcon from '@mui/icons-material/Schedule';
import type { WorkflowTableRow } from '../../../../store/slices/monitorPageSlice';
import { createWorkflow, setWorkflowsData, stateController } from '../../../../store/slices/progressPageSlice';
import ControlPointDuplicateIcon from '@mui/icons-material/ControlPointDuplicate';
import FilterListIcon from '@mui/icons-material/FilterList';
import { SectionHeader } from '../../../../shared/components/responsive-card-table';
import { menuPaperSx } from '../../../../shared/styles/card-surface';
import SearchableSelect from '../../../../shared/components/searchable-select';
import { getCache } from '../../../../shared/utils/localStorageCache';
import { fetchSessionTraceDetails, selectSessionsMap } from '../../../../store/slices/observabilitySlice';
import type { SessionTraces } from '../../../../store/slices/observabilitySlice';
import { formatMs, modelOf } from '../../../../shared/models/observability/agentic-conventions';
import { rollup, toneFromRollup } from '../../../../shared/utils/observability-aggregates';
import { isHumanScoreName, scoreTone, worstTone, TONE_COLOR, TONE_LABEL } from '../../../Tasks/Observability/score-dimensions';
import type { ReviewTone } from '../../../Tasks/Observability/score-dimensions';
import { AnnotationBadge, TruncMono } from '../LLMOverview/llm-monitoring-shared';
import { passBand } from '../../../../shared/utils/app-settings';

export interface Data {
  [key: string]: string | number | boolean | null | undefined;
}

declare module '@mui/x-data-grid' {
  interface NoRowsOverlayPropsOverrides {
    isLlmExperiment?: boolean;
  }
}

// WorkflowActions

const WorkflowActions = memo((props: {
  currentStatus: string
  workflowId: string,
  experimentId: string | undefined,
  isLlmExperiment?: boolean,
}) => {
  const { currentStatus, workflowId, experimentId, isLlmExperiment } = props;
  const workflowsData = useAppSelector(
    (state: RootState) => state.progressPage.workflows.data,
  );
  const dispatch = useAppDispatch();
  const [anchorElCreateWorkflow, setAnchorElCreateWorkflow] = useState<null | HTMLElement>(null);
  const theme = useTheme();
  const uniqueParameters = useMemo(() =>
    workflowsData.reduce(
      (acc: Record<string, Set<string>>, workflow) => {
        if (workflow.params) {
          workflow.params.forEach(param => {
            if (!acc[param.name]) {
              acc[param.name] = new Set();
            }
            acc[param.name].add(param.value);
          });
        }

        return acc;
      },
      {}
    ),
  [workflowsData]);

  const [workflowName, setWorkflowName] = useState('');
  const [selectedParams, setSelectedParams] = useState<Record<string, string>>({});

  const currentWorkflow = useMemo(() =>
    workflowsData?.find(w => w.id === workflowId),
  [workflowsData, workflowId]);

  useEffect(() => {
    if (anchorElCreateWorkflow && currentWorkflow) {
      const initialParams =
        (currentWorkflow.params ?? []).reduce((acc, p) => {
          acc[p.name] = String(p.value ?? '');

          return acc;
        }, {} as Record<string, string>);

      setSelectedParams(initialParams);

      const baseName = currentWorkflow.name?.trim() || currentWorkflow.id;

      setWorkflowName(baseName ? `${baseName}_(copy)` : '');
    }
  }, [anchorElCreateWorkflow]);

  const handleCreateWorkflowOpen = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorElCreateWorkflow(event.currentTarget);
  };

  const handleCreateWokrkflowClose = () => setAnchorElCreateWorkflow(null);

  const handleParamChange = (paramName: string) => (value: string) => {
    setSelectedParams((prev) => ({ ...prev, [paramName]: value }));
  };

const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();

  if (!experimentId) return;
  if (!workflowName.trim()) return;

  const paramsMap: Record<string, string> = Object.entries(selectedParams)
    .reduce((acc, [k, v]) => {
      if (v && v !== 'None') acc[k] = String(v);
      return acc;
    }, {} as Record<string, string>);


  dispatch(
    createWorkflow({
      experimentId,
      runName: workflowName,
      params: paramsMap,
    })
  );

  handleCreateWokrkflowClose();
};

  const handleStop = () => {
    const updatedWorkflows = workflowsData?.map(workflow =>
      workflow.id === workflowId
        ? { ...workflow, status: 'KILLED' }
        : workflow
    );

    dispatch(setWorkflowsData(updatedWorkflows));
    dispatch(
      stateController({
        experimentId: null,
        runId: workflowId,
        action: 'kill',
      })
    );
  };
  

  return (
    <span onClick={event => event.stopPropagation()} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
      <Link
        to={`/${experimentId}/workflow?workflowId=${workflowId}`}
      >
        <Tooltip title="Open">
          <IconButton>
            <Badge color="warning" badgeContent="" variant="dot" invisible={currentStatus !== 'PENDING_INPUT'}>
              <LaunchIcon
                style={{
                  cursor: 'pointer',
                  color: theme.palette.primary.main,
                }}
              />
            </Badge>
          </IconButton>
        </Tooltip>
      </Link>
      {currentStatus !== 'COMPLETED' && currentStatus !== 'FAILED' && currentStatus !== 'KILLED' && (
        <>
          <IconButton onClick={handleStop}>
            <StopIcon
              style={{ cursor: 'pointer', color: theme.palette.primary.main }}
            />
          </IconButton>
        </>
      )}
      { currentStatus === 'COMPLETED' &&
        <Tooltip title="Duplicate">
          <IconButton onClick={handleCreateWorkflowOpen}>
            <ControlPointDuplicateIcon
              style={{ cursor: 'pointer', color: theme.palette.primary.main }}
            />
          </IconButton>
        </Tooltip>
      }
      <Popover
        open={Boolean(anchorElCreateWorkflow)}
        anchorEl={anchorElCreateWorkflow}
        onClose={handleCreateWokrkflowClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        PaperProps={{
          elevation: 0,
          sx: [
            menuPaperSx({ width: 300, maxHeight: 320 }),
            { '& .MuiList-root': { padding: 0 } },
          ],
        }}
      >
        <SectionHeader icon={<ControlPointDuplicateIcon fontSize="small" />} title={isLlmExperiment ? 'Create New Session' : 'Create New Workflow'} />

        <Box
          component="form"
          onSubmit={handleSubmit}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            maxHeight: 240,
          }}
        >
          <Box
            sx={{
              p: 1.5,
              flex: 1,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 1.25,
            }}
          >
            <TextField
              fullWidth
              size="small"
              label={isLlmExperiment ? 'session name' : 'workflow name'}
              value={workflowName}
              onChange={(e) => setWorkflowName(e.target.value)}
            />

            {Object.entries(uniqueParameters)
              .map(([paramName, valuesSet]) => {
                const values = Array.from(valuesSet).sort((a, b) => a.localeCompare(b));
                const selected = selectedParams[paramName] ?? '';

                return (
                  <FormControl key={paramName} size="small" fullWidth>
                    <SearchableSelect
                      labelId={`${paramName}-label`}
                      inputLabel={paramName}
                      label={paramName}
                      value={selected}
                      options={['None', ...values]}
                      onChange={(value) => handleParamChange(paramName)(value)}
                      menuMaxHeight={224}
                      menuWidth={250}
                    />
                  </FormControl>
                );
              })}
          </Box>
          <Box
            sx={{
              px: 1.5,
              py: 1,
              borderTop: theme => `1px solid ${theme.palette.divider}`,
              display: 'flex',
              justifyContent: 'flex-end',
            }}
          >
            <Button
              type="submit"
              variant="contained"
              disabled={!workflowName.trim()}
            >
              Create
            </Button>
          </Box>
        </Box>
      </Popover>
    </span>
  );
});

const ACTION_COL_WIDTH = 120;
const STATUS_COL_WIDTH = 120;

const StyledDataGrid = styled(DataGrid)(({ theme }) => ({
  border: 'none',
  // Soften the row separators (no more harsh default lines).
  '--DataGrid-rowBorderColor': theme.palette.divider,
  '--DataGrid-containerBackground': theme.palette.customGrey.main,
  '& .MuiDataGrid-scrollbarFiller': {
    backgroundColor: theme.palette.customGrey.main,
  },
  '& .MuiDataGrid-columnHeaders': {
    borderBottom: `1px solid ${theme.palette.divider}`,
  },
  '& .MuiDataGrid-columnHeader': {
    backgroundColor: theme.palette.customGrey.main,
  },
  '& .MuiDataGrid-columnHeader[data-field="__check__"]': {
    backgroundColor: theme.palette.customGrey.main,
  },
  '& .MuiDataGrid-columnHeaderTitle': {
    whiteSpace: 'nowrap',
    overflow: 'visible',
    fontWeight: 700,
  },
  // Hide the dated vertical separators between header cells.
  '& .MuiDataGrid-columnSeparator': {
    color: 'transparent',
  },
  '& .MuiDataGrid-cell': {
    fontSize: '0.8rem',
  },
  // Row hover + selection feedback.
  '& .MuiDataGrid-row:hover': {
    backgroundColor: theme.palette.action.hover,
  },
  '& .MuiDataGrid-row.Mui-selected': {
    backgroundColor: alpha(theme.palette.primary.main, 0.1),
    '&:hover': {
      backgroundColor: alpha(theme.palette.primary.main, 0.16),
    },
  },
  '& .datagrid-header-fixed': {
    // Action column
    position: 'sticky',
    right: 0,
    zIndex: 9999,
    backgroundColor: theme.palette.customGrey.main,
    borderLeft: `1px solid ${theme.palette.divider}`,
  },
  '& .MuiDataGrid-cell[data-field="action"]': {
    position: 'sticky',
    right: 0,
    backgroundColor: theme.palette.customGrey.light,
    zIndex: 9999,
    borderLeft: `1px solid ${theme.palette.divider}`,
  },
  '& .datagrid-header-fixed-status': {
    position: 'sticky',
    right: ACTION_COL_WIDTH,
    zIndex: 9999,
    backgroundColor: theme.palette.customGrey.main,
    borderLeft: `1px solid ${theme.palette.divider}`,
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
  },
  '&.status-sticky-mode .MuiDataGrid-columnHeader[data-field="status"]': {
    position: 'sticky',
    right: ACTION_COL_WIDTH,
    zIndex: 9998,
    backgroundColor: theme.palette.customGrey.main,
    borderLeft: `1px solid ${theme.palette.divider}`,
  },
  '&.status-sticky-mode .MuiDataGrid-cell[data-field="status"]': {
    position: 'sticky',
    right: ACTION_COL_WIDTH,
    zIndex: 9998,
    backgroundColor: theme.palette.customGrey.light,
    borderLeft: `1px solid ${theme.palette.divider}`,
  },

  // pagination
  '& .MuiDataGrid-footerContainer': {
    minHeight: '56px',
    borderTop: `1px solid ${theme.palette.divider}`,
  },

  '& .MuiTablePagination-root': {
    overflow: 'visible',
  },
  '& .MuiDataGrid-columnHeader[data-field="__action_group__"]': {
    position: 'sticky',
    right: 0,
    zIndex: 1000,
    backgroundColor: theme.palette.customGrey.main,
    borderLeft: `1px solid ${theme.palette.divider}`,
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
  },
}));

const CustomNoRowsOverlay = ({ isLlmExperiment }: { isLlmExperiment?: boolean }) => {
  return (
    <InfoMessage
      message={isLlmExperiment ? 'No sessions available.' : 'No workflows available.'}
      type="info"
      icon={<ScheduleIcon sx={{ fontSize: 40, color: 'info.main' }} />}
      fullHeight
    />
  );
};

const HIDDEN_INTERNAL_FIELDS = new Set(['space']);

// Download CSV helpers
const csvEscape = (value: unknown) => {
  if (value === null || value === undefined) return '';
  const s = String(value);
  const needsQuotes = /[",\n\r]/.test(s);
  const escaped = s.replace(/"/g, '""');

  return needsQuotes ? `"${escaped}"` : escaped;
};

const downloadTextFile = (filename: string, content: string) => {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');

  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const getCsvHeader = (c: { headerName?: string; field: string }) => {
  const headerName = (c.headerName ?? '').trim();

  if (!headerName && c.field === 'status') return 'status';

  return headerName || c.field;
};

const WorkflowColorDot = styled('span')<{
  color: string;
  selected: boolean;
}>(({ color, selected, theme }) => ({
  width: 10,
  height: 10,
  borderRadius: '50%',
  display: 'inline-block',
  flex: '0 0 auto',
  backgroundColor: selected ? color : theme.palette.grey[400],
  border: `1px solid ${theme.palette.grey[500]}`,
}));

const TRACE_STATUS_LABEL: Record<NonNullable<WorkflowTableRow['isTraceStatus']>, string> = {
  loading: 'Loading traces…',
  empty: 'No traces for this session.',
  error: 'Failed to load traces.',
};

// Shared column template for trace rows nested under a session, so every
// trace's stats line up vertically and the label header above them matches.
const TRACE_GRID_SX = {
  display: 'grid',
  // Fixed-width tracks (no fr) so the stats sit right after the trace name and
  // any spare width falls to the right edge instead of between columns.
  gridTemplateColumns: 'minmax(140px, 260px) minmax(80px, 120px) 100px 70px 100px 52px 52px 48px 84px',
  columnGap: 1.5,
  alignItems: 'center',
  width: '100%',
  minWidth: 0,
} as const;

const TRACE_COLUMN_LABELS = ['Trace', 'Model', 'Latency', 'Tokens', 'Cost', 'Judges', 'Checks', 'Errors', 'Status'];

// Fixed width for the expand chevron's slot so it lands at the same x for
// every group row regardless of label length ("8 sessions" vs "32 sessions"),
// and so member rows can indent by exactly this much to read as nested under
// their group instead of sitting flush with it.
const GROUP_INDENT_PX = 28;

const WorkflowIdCell = ({
  row,
  experimentId,
  isLlmExperiment,
}: {
  row: WorkflowTableRow;
  experimentId?: string;
  isLlmExperiment?: boolean;
}) => {
  const dispatch = useAppDispatch();
  const { selectedWorkflows, workflowColors, expandedGroups, expandedTraceWorkflows, groupBy } = useAppSelector(
    (s: RootState) => s.monitorPage.workflowsTable
  );
  const { selectedTab } = useAppSelector((s: RootState) => s.monitorPage);
  const sessionsMap = useAppSelector(selectSessionsMap);

  if (row.isGroupSummary) {
    const isExpanded = expandedGroups.includes(row.id);
    const isGroupSelected = selectedWorkflows.includes(row.id);
    const groupColor = workflowColors[row.id] || '#000000';

    return (
      <Box
        onClick={(e) => {
          e.stopPropagation();
          dispatch(setExpandedGroup(row.id));
        }}
        sx={{ display: 'flex', alignItems: 'center', gap: 0.5, width: '100%', height: '100%', cursor: 'pointer' }}
      >
        <Box sx={{ width: GROUP_INDENT_PX, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {isExpanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
        </Box>
        {selectedTab === MONITOR_TAB.COMPARE && <WorkflowColorDot color={groupColor} selected={isGroupSelected} />}
        <span>{row.workflowId}</span>
      </Box>
    );
  }

  if (row.isTraceStatus) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, pl: 4, width: '100%', height: '100%', color: row.isTraceStatus === 'error' ? 'error.main' : 'text.secondary' }}>
        {row.isTraceStatus === 'loading' && <CircularProgress size={12} />}
        <Typography variant="caption">{TRACE_STATUS_LABEL[row.isTraceStatus]}</Typography>
      </Box>
    );
  }

  if (row.isTraceRow) {
    const annotationTone = (row.annotationTone as ReviewTone | undefined) ?? 'good';
    const tone = (row.tone as ReviewTone | undefined) ?? 'good';
    const cost = typeof row.cost === 'number' ? row.cost : 0;
    const tokens = typeof row.tokens === 'number' ? row.tokens : 0;
    const latencyMs = typeof row.latencyMs === 'number' ? row.latencyMs : 0;
    const judgeRate = row.judgePassRate as number | null | undefined;
    const checkRate = row.checkPassRate as number | null | undefined;
    const errorRate = typeof row.errorRate === 'number' ? row.errorRate : 0;

    const rateColor = (rate: number | null | undefined) =>
      rate === null || rate === undefined ? undefined : TONE_COLOR[passBand(rate)];
    const rateLabel = (rate: number | null | undefined) => (rate === null || rate === undefined ? '—' : `${Math.round(rate * 100)}%`);

    const stat = (label: string, color?: string) => (
      <Typography
        variant="caption"
        sx={{
          color: color ?? 'text.secondary',
          fontWeight: color ? 700 : 400,
          fontSize: '0.68rem',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          textAlign: 'right',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {label}
      </Typography>
    );

    const barStat = (label: string, value: number, max: number) => (
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 0.75, minWidth: 0 }}>
        {stat(label)}
        <Box sx={{ width: 36, height: 5, flexShrink: 0, borderRadius: 999, bgcolor: 'customSurface.barTrack', overflow: 'hidden' }}>
          <Box sx={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`, height: '100%', bgcolor: 'primary.main' }} />
        </Box>
      </Box>
    );

    return (
      // lineHeight reset: DataGrid cells set line-height to the row height, which
      // the inline trace name would otherwise inherit and blow up the row.
      <Box sx={{ pl: 4, width: '100%', minWidth: 0, lineHeight: 1.5, pt: 0.5, pb: row.isLastTrace ? 1 : 0.5 }}>
        {row.isFirstTrace && (
          <Box sx={{ ...TRACE_GRID_SX, mb: 0.25 }}>
            {TRACE_COLUMN_LABELS.map((label, i) => (
              <Typography
                key={label}
                variant="caption"
                sx={{ fontSize: '0.6rem', fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.4, textAlign: i < 2 || label === 'Status' ? 'left' : 'right' }}
              >
                {label}
              </Typography>
            ))}
          </Box>
        )}
        <Box sx={TRACE_GRID_SX}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
            <TruncMono max={260}>{String(row.name ?? row.traceId ?? '')}</TruncMono>
            {typeof row.annotatedCount === 'number' && <AnnotationBadge count={row.annotatedCount} tone={annotationTone} />}
          </Box>
          <Box sx={{ minWidth: 0, display: 'flex' }}>
            <Typography variant="caption" title={String(row.model ?? '')} sx={{ fontSize: '0.68rem', color: 'text.secondary', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {String(row.model ?? '—')}
            </Typography>
          </Box>
          {barStat(formatMs(latencyMs), latencyMs, row.maxLatencyMs ?? 0)}
          {stat(tokens.toLocaleString())}
          {barStat(`$${cost.toFixed(4)}`, cost, row.maxCost ?? 0)}
          {stat(rateLabel(judgeRate), rateColor(judgeRate))}
          {stat(rateLabel(checkRate), rateColor(checkRate))}
          {errorRate > 0 ? stat(`${Math.round(errorRate * 100)}%`, TONE_COLOR.bad) : stat('—')}
          <Tooltip title={`Judge pass ${rateLabel(judgeRate)} · Check pass ${rateLabel(checkRate)} · Errors ${Math.round(errorRate * 100)}%`}>
            <Chip
              size="small"
              label={TONE_LABEL[tone]}
              sx={{
                justifySelf: 'start',
                fontSize: '0.65rem',
                height: 20,
                fontWeight: 700,
                bgcolor: alpha(TONE_COLOR[tone], 0.12),
                color: TONE_COLOR[tone],
              }}
            />
          </Tooltip>
        </Box>
      </Box>
    );
  }

  const workflowId = row.workflowId;
  const isSelected = selectedWorkflows.includes(workflowId);
  const color = workflowColors[workflowId];
  const canExpandTraces = Boolean(isLlmExperiment && experimentId);
  const isTraceExpanded = expandedTraceWorkflows.includes(workflowId);
  // Only reached for a plain workflow row, which only ever renders here as a
  // member nested under an expanded group — so shift it right to show that.
  const isGroupMember = groupBy.length > 0;

  const handleToggleTraces = (e: React.MouseEvent) => {
    e.stopPropagation();
    dispatch(setExpandedWorkflowTrace(workflowId));

    if (!isTraceExpanded && !sessionsMap[workflowId] && experimentId) {
      dispatch(fetchSessionTraceDetails({ experimentId, workflowId }));
    }
  };

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: isGroupMember ? `${GROUP_INDENT_PX}px` : 0 }}>
      {canExpandTraces && (
        <Tooltip title={isTraceExpanded ? 'Hide traces' : 'Show traces'}>
          <IconButton size="small" onClick={handleToggleTraces} sx={{ p: 0.25 }}>
            {isTraceExpanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}
      {selectedTab === MONITOR_TAB.COMPARE && <WorkflowColorDot color={color} selected={isSelected} />}
      <span title={row.workflowName ?? workflowId}>{workflowId}</span>
    </Box>
  );
};

const metricNumberFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 3,
});

// Synthetic rows nested under an expanded workflow row — one per trace, or a
// single loading/empty/error placeholder while a session's traces aren't
// available yet. Reuses the same rollup/tone logic as the Traces tab so
// "which trace is good" reads identically in both places.
const buildTraceRows = (workflowId: string, session: SessionTraces | undefined): WorkflowTableRow[] => {
  if (!session || session.loading) {
    return [{ id: `trace-status-${workflowId}`, workflowId: '', parentWorkflowId: workflowId, isTraceStatus: 'loading' }];
  }

  if (session.error) {
    return [{ id: `trace-status-${workflowId}`, workflowId: '', parentWorkflowId: workflowId, isTraceStatus: 'error' }];
  }

  if (session.details.length === 0) {
    return [{ id: `trace-status-${workflowId}`, workflowId: '', parentWorkflowId: workflowId, isTraceStatus: 'empty' }];
  }

  const rows = [...session.details]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .map((t, i) => {
      const r = rollup([t]);
      const humanScores = (t.scores ?? []).filter(s => isHumanScoreName(s.name));
      const annotationTone = worstTone(humanScores.map(scoreTone));
      const gen = t.observations.find(o => (o.type ?? '').toUpperCase() === 'GENERATION');

      const row: WorkflowTableRow = {
        id: `trace-${workflowId}-${t.id}`,
        workflowId: '',
        parentWorkflowId: workflowId,
        isTraceRow: true,
        isFirstTrace: i === 0,
        isLastTrace: i === session.details.length - 1,
        traceId: t.id,
        name: t.name || t.id,
        model: gen ? (modelOf(gen) ?? '—') : '—',
        latencyMs: r.avgLatencyMs,
        tokens: r.totalTokens,
        cost: r.totalCost,
        judgePassRate: r.judgePassRate,
        checkPassRate: r.checkPassRate,
        errorRate: r.errorRate,
        annotatedCount: humanScores.length,
        annotationTone,
        tone: toneFromRollup(r, annotationTone),
      };

      return row;
    });

  // Session-wide maxima so each trace's latency/cost bar reads relative to its siblings.
  const maxLatencyMs = Math.max(0, ...rows.map(r => (r.latencyMs as number) || 0));
  const maxCost = Math.max(0, ...rows.map(r => (r.cost as number) || 0));

  return rows.map(r => ({ ...r, maxLatencyMs, maxCost }));
};

export default function WorkflowTable() {
  const { workflows, createdWorkflow } = useAppSelector(
    (state: RootState) => state.progressPage,
  );
  const { workflowsTable, selectedTab } = useAppSelector(
    (state: RootState) => state.monitorPage
  );
  const isLlmExperiment = useAppSelector(
    (state: RootState) => state.progressPage.experiment.data?.tags?.experiment_type?.toLowerCase() === 'llm',
  );
  const sessionsMap = useAppSelector(selectSessionsMap);
  const [isFilterOpen, setFilterOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const lastHoveredIdRef = useRef<string | null>(null);
  const { experimentId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isApplyingCachedFilters = useRef(false);

  const dispatch = useAppDispatch();
  // Seed with the current groupBy so a remount (e.g. switching tabs) is not
  // mistaken for a groupBy change, which would collapse every expanded group.
  const prevGroupByRef = useRef<string[]>(workflowsTable.groupBy);

  const [alert, setAlert] = useState<{
    open: boolean;
    message: string;
    severity: 'success' | 'error';
  }>({ open: false, message: '', severity: 'success' });

  const prevCreateLoadingRef = useRef(false);

  const handleSelectionChange = (newSelection: GridRowSelectionModel) => {
    const newIds = Array.from(newSelection.ids) as string[];

    // One pass to assign colors to any newly-selected ids, then set the exact
    // selection — instead of dispatching a per-id toggle for every selected row
    // (which re-ran the reducer N times and scrambled the selection on each click).
    dispatch(bulkToggleWorkflowSelection(newIds));
    dispatch(setWorkflowsTable({ selectedWorkflows: newIds }));
  };

  const handleLaunchCompletedTab =
    () => () => {
      dispatch(setSelectedTab(MONITOR_TAB.COMPARE));
      const searchParams = new URLSearchParams(location.search);

      searchParams.set('tab', String(MONITOR_TAB.COMPARE));
      navigate({
        pathname: location.pathname,
        search: searchParams.toString(),
      }, { replace: true });
    };

  const filterClicked = (event: React.MouseEvent<HTMLElement>) => {
    setFilterOpen(!isFilterOpen);
    if (!isFilterOpen) {
      setAnchorEl(event.currentTarget);
    } else {
      setAnchorEl(null);
    }
  };

  const handleFilterChange = (
    index: number,
    column: string,
    operator: string,
    value: string,
  ) => {
    const newFilters = [...workflowsTable.filters];

    newFilters[index] = { column, operator, value };
    dispatch(setWorkflowsTable({ filters: newFilters }));
  };

  const handleAddFilter = () => {
    const newFilters = [
      ...workflowsTable.filters,
      { column: '', operator: '', value: '' },
    ];

    dispatch(setWorkflowsTable({ filters: newFilters }));
  };

  const handleRemoveFilter = (index: number) => {
    const newFilters = workflowsTable.filters.filter(
      (_, i) => i !== index,
    );

    dispatch(setWorkflowsTable({ filters: newFilters }));
  };

  const debouncedDispatch = useRef(
    debounce((workflowId: string | null) => {
      dispatch(setHoveredWorkflow(workflowId));
    }, 20)
  ).current;

  const handleHover = (workflowId: string | null) => {
    if (workflowId !== lastHoveredIdRef.current) {
      lastHoveredIdRef.current = workflowId;
      debouncedDispatch(workflowId);
    }
  };

  const handleAggregation = (
    rows: WorkflowTableRow[],
    groupKeys: string[],
    metricKeys: string[]
  ): {
    aggregatedRows: WorkflowTableRow[],
    grouppedWorkflows: Record<string, string[]>
  } => {
    const grouped = new Map<string, WorkflowTableRow[]>();
    const grouppedWorkflows: Record<string, string[]> = {};

    rows.forEach(row => {
      const key = groupKeys.map(k => row[k]).join('|');

      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)?.push(row);
    });

    const aggregatedRows: WorkflowTableRow[] = [];

    for (const [key, group] of grouped.entries()) {
      const groupId = `group-${key}`;
      const values = group[0];
      const workflowIds = group.map(row => row.workflowId);
      const unitLabel = isLlmExperiment
        ? (group.length > 1 ? 'sessions' : 'session')
        : (group.length > 1 ? 'workflows' : 'workflow');
      const summary: WorkflowTableRow = {
        id: groupId,
        isGroupSummary: true,
        workflowId: `${group.length} ${unitLabel}`,
      };

      grouppedWorkflows[groupId] = workflowIds;

      groupKeys.forEach(param => {
        summary[param] = values[param];
      });

      metricKeys.filter(metric => metric !== 'rating').forEach(metric => {
        // Metric cells are stored as formatted strings, so
        // parse them back to numbers before averaging.
        const validValues = group
          .map(row => {
            const raw = row[metric];

            if (typeof raw === 'number') return raw;
            if (typeof raw === 'string' && raw.trim() !== '') return Number(raw.replace(/,/g, ''));

            return NaN;
          })
          .filter((v): v is number => Number.isFinite(v));

        if (validValues.length > 0) {
          const avg = validValues.reduce((sum, val) => sum + val, 0) / validValues.length;

          summary[metric] = Number(avg.toFixed(3));
        } else {
          summary[metric] = 'n/a';
        }
      });
      aggregatedRows.push(summary);
    }

    return { aggregatedRows, grouppedWorkflows };
  };

  const getColumnsWithData = (rows: WorkflowTableRow[]): string[] => {
    if (!rows.length) return [];

    const columnsWithData = new Set<string>();

    Object.keys(rows[0]).forEach(column => {
      if (HIDDEN_INTERNAL_FIELDS.has(column) || column === 'id' || column === 'workflowId' || column === 'status' || column === 'action' || column === 'rating') {
        columnsWithData.add(column);

        return;
      }

      const hasData = rows.some(row => {
        const value = row[column];

        return value !== 'n/a' && value !== null && value !== undefined && value !== '';
      });

      if (hasData) {
        columnsWithData.add(column);
      }
    });

    return Array.from(columnsWithData);
  };

  const applyWorkflowFilters = (
    rows: WorkflowTableRow[],
    filters: typeof workflowsTable.filters,
    selectedSpaces: typeof workflowsTable.selectedSpaces,
  ): { filteredRows: WorkflowTableRow[]; filtersCounter: number } => {
    let counter = 0;

    for (let i = 0; i < filters.length; i++) {
      if (filters[i].value !== '') {
        counter++;
      }
    }

    let filteredRows = rows;

    // spaces filter
    if (Array.isArray(selectedSpaces) && selectedSpaces.length > 0) {
      const selSpaces = new Set(
        selectedSpaces
          .map(s => s?.trim().toLowerCase())
          .filter(Boolean) as string[]
      );

      filteredRows = filteredRows.filter(row => {
        const space = (row.space ?? '').toString().trim()
          .toLowerCase();

        return selSpaces.has(space);
      });
    }

    // column filters
    filteredRows = filteredRows.filter(row => {
      return filters.every(filter => {
        if (filter.value === '') return true;

        const cellValue = row[filter.column as keyof Data]
          ?.toString()
          .toLowerCase();
        const filterValue = filter.value.toLowerCase();

        if (!cellValue) return false;

        switch (filter.operator) {
          case 'contains':
            return cellValue.includes(filterValue);
          case '=':
            return !Number.isNaN(Number(cellValue))
              ? Number(cellValue) === Number(filterValue)
              : cellValue === filterValue;
          case 'startsWith':
            return cellValue.startsWith(filterValue);
          case 'endsWith':
            return cellValue.endsWith(filterValue);
          case '>':
            return !Number.isNaN(Number(cellValue))
              ? Number(cellValue) > Number(filterValue)
              : false;
          case '<':
            return !Number.isNaN(Number(cellValue))
              ? Number(cellValue) < Number(filterValue)
              : false;
          case '>=':
            return !Number.isNaN(Number(cellValue))
              ? Number(cellValue) >= Number(filterValue)
              : false;
          case '<=':
            return !Number.isNaN(Number(cellValue))
              ? Number(cellValue) <= Number(filterValue)
              : false;
          case 'IN': {
            const parts = filter.value
              .split(',')
              .map(v => v.trim().toLowerCase())
              .filter(Boolean);

            if (parts.length === 0) return true;

            return parts.includes(cellValue);
          }
          default:
            return true;
        }
      });
    });

    return { filteredRows, filtersCounter: counter };
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const ruleFilterId = params.get('ruleFilterId');
    if (!ruleFilterId) return;

    const cached = getCache(ruleFilterId) as { filters?: unknown[] } | null;
    const cachedFilters = cached?.filters;

    if (Array.isArray(cachedFilters) && cachedFilters.length > 0) {
      isApplyingCachedFilters.current = true;
      dispatch(setWorkflowsTable({filters: cachedFilters}));
    }
  }, [location.search]);

  useEffect(() => {
    if (isApplyingCachedFilters.current && 
        workflowsTable.filteredRows.length > 0 && 
        workflowsTable.initialized) {
        
      const allWorkflowIds = workflowsTable.filteredRows
        .filter(row => !row.isGroupSummary)
        .map(row => row.workflowId);
        
      dispatch(bulkToggleWorkflowSelection(allWorkflowIds));

      dispatch(setWorkflowsTable({
        selectedWorkflows: allWorkflowIds
      }));

      isApplyingCachedFilters.current = false;
    }
  }, [workflowsTable.filteredRows, workflowsTable.initialized, workflowsTable.selectedWorkflows]);

  useEffect(() => {
    if(workflowsTable.initialized) {
      const { filteredRows, filtersCounter } = applyWorkflowFilters(workflowsTable.rows, workflowsTable.filters, workflowsTable.selectedSpaces);

      dispatch(setWorkflowsTable({ filteredRows, filtersCounter: filtersCounter }));
    }
  }, [workflowsTable.filters, workflowsTable.rows, workflowsTable.selectedSpaces]);

  useEffect(() => {
    if(workflowsTable.initialized) {
      const groupByChanged =
        prevGroupByRef.current.join('|') !== workflowsTable.groupBy.join('|');

      if (groupByChanged) {
        dispatch(setWorkflowsTable({ expandedGroups: [] }));
      }

      prevGroupByRef.current = workflowsTable.groupBy;

      if (workflowsTable.groupBy.length > 0 && workflowsTable.filteredRows.length > 0) {
        const { aggregatedRows, grouppedWorkflows } = handleAggregation(
          workflowsTable.filteredRows,
          workflowsTable.groupBy,
          workflowsTable.uniqueMetrics
        );

        const allowedFields = new Set([
          'workflowId',
          ...workflowsTable.groupBy,
          ...workflowsTable.uniqueMetrics,
          'action'
        ]);

        const reducedColumns = workflowsTable.columns
          .filter(col => allowedFields.has(col.field))
          .map(col => {
            const isMetric = workflowsTable.uniqueMetrics.includes(col.field);
            const isGroupBy = workflowsTable.groupBy.includes(col.field);

            // Rename column header if it's a metric and aggregation is applied
            if (isMetric && !isGroupBy) {
              const baseHeaderName = col.headerName || col.field;
              return {
                ...col,
                headerName: `${baseHeaderName} (avg)`,
              };
            }

            return col;
          });

        // Valid selection targets are every group row plus every member
        // workflow (not just the ones currently expanded/visible), so
        // selecting a member and then collapsing or re-expanding a sibling
        // group doesn't silently drop it from the selection.
        const newVisibleIds = new Set([
          ...aggregatedRows.map(r => r.id),
          ...workflowsTable.filteredRows.map(r => r.id),
        ]);
        const preservedSelections = workflowsTable.selectedWorkflows.filter(id => newVisibleIds.has(id));

        const visibleRows: WorkflowTableRow[] = [];

        aggregatedRows.forEach((groupRow) => {
          visibleRows.push(groupRow);
          const groupId = groupRow.id;

          if (workflowsTable.expandedGroups.includes(groupId) &&
            Array.isArray(workflowsTable.grouppedWorkflows[groupId])
          ) {
            const children = workflowsTable.grouppedWorkflows[groupId];
            const childRows = workflowsTable.filteredRows.filter(row => children.includes(row.workflowId));

            visibleRows.push(...childRows);
          }
        });

        dispatch(setWorkflowsTable({
          visibleRows: visibleRows,
          aggregatedRows: aggregatedRows,
          visibleColumns: reducedColumns,
          selectedWorkflows: preservedSelections,
          grouppedWorkflows,
        }));
      } else {
        // The grid keeps non-existent rows selected (for collapsed group
        // members), so drop selections that filters have removed here.
        const filteredIds = new Set(workflowsTable.filteredRows.map(r => r.id));

        dispatch(setWorkflowsTable({
          selectedWorkflows: workflowsTable.selectedWorkflows.filter(id => filteredIds.has(id)),
          visibleRows: workflowsTable.filteredRows,
          aggregatedRows: [],
          visibleColumns: workflowsTable.columns,
          grouppedWorkflows: {}
        }));
      }
    }
  }, [workflowsTable.groupBy, workflowsTable.filteredRows, workflowsTable.uniqueMetrics, workflowsTable.expandedGroups]);

  useEffect(() => {
    if (workflows.data.length > 0) {
      // find unique parameters of each workflow -> model traning task
      const uniqueParameters = new Set(
        workflows.data.filter(workflow => workflow.status !== 'SCHEDULED')
          .reduce((acc: string[], workflow) => {
            const params = workflow.params;

            if (params) {
              return [...acc, ...params.map(param => param.name)];
            } else {
              return [...acc];
            }
          }, []),
      );
      const uniqueMetrics = new Set(
        workflows.data.filter(workflow => workflow.status !== 'SCHEDULED')
          .reduce((acc: string[], workflow) => {
            const metrics = workflow.metrics;

            if(metrics) {
              return [...acc, ...metrics.map(metric => metric.name).filter(name => name !== 'rating')];
            } else {
              return [...acc];
            }
          }, [])
      );

      const uniqueTasks = Object.entries(workflows.data.filter(workflow => workflow.status !== 'SCHEDULED').flatMap(workflow => workflow.tasks || [])
        .reduce((acc: Record<string, Set<string>>, task) => {
          if (task && task.name) {
            if (!acc[task.name]) {
              acc[task.name] = new Set<string>();
            }
            if (task.variant) {
              acc[task.name].add(task.variant);
            }
          }

          return acc;
        }, {})).filter(([, variants]) => variants.size > 1)
        .map(([name]) => name);

      // Create rows for the table based on the unique parameters we found
      const rows = workflows.data
        .filter(workflow => workflow.status !== 'SCHEDULED')
        .map(workflow => {
          const params = workflow.params;
          const metrics = workflow?.metrics;
          const tasks = workflow?.tasks;

          return {
            id: workflow.id,
            workflowId: workflow.id,
            workflowName: workflow.name ?? workflow.id,
            space: workflow.space,
            ...Array.from(uniqueTasks).reduce((acc, variant) => {
              acc[variant] =
                tasks?.find(task => task.name === variant)?.variant || 'n/a';

              return acc;
            }, {} as Record<string, string>),
            ...Array.from(uniqueParameters).reduce((acc, variant) => {
              const rawValue = params?.find(param => param.name === variant)?.value;
              const parsedValue =
                rawValue !== null && rawValue !== undefined && !isNaN(Number(rawValue)) && rawValue !== ''
                  ? Number(rawValue)
                  : rawValue ?? 'n/a';

              acc[variant] = parsedValue;

              return acc;
            }, {} as Record<string, string | number>),
            ...Array.from(uniqueMetrics).reduce((acc, variant) => {
              if (metrics && metrics.length > 0) {
                const matchingMetrics = metrics.filter(metric => metric.name === variant);

                // Pick the one with highest step or fallback to latest timestamp
                const latestMetric = matchingMetrics.reduce((latest, current) => {
                  if (current.step !== null && current.step !== undefined && latest.step !== null && latest.step !== undefined) {
                    return current.step > latest.step ? current : latest;
                  } else {
                    return current.timestamp > latest.timestamp ? current : latest;
                  }
                }, matchingMetrics[0]);

                const value = latestMetric?.value;
                const numericValue = Number(value);

                acc[variant] = 
                  latestMetric?.value !== null && 
                  latestMetric?.value !== undefined &&
                  Number.isFinite(numericValue)
                    ? metricNumberFormatter.format(numericValue)
                    : value ?? 'n/a';
              } else {
                acc[variant] = 'n/a';
              }

              return acc;
            }, {} as Record<string, number | string>),
            rating: (() => {
              if (metrics && metrics.length > 0) {
                const ratingMetric = metrics.find(metric => metric.name === 'rating');

                return ratingMetric?.value ?? 0;
              }

              return 0;
            })(),
            status: workflow.status,
            action: '',
          };
        });

      // Check if there are no rows completed then set the table to scheduled
      if (rows.length === 0) {
        dispatch(setVisibleTable('scheduled'));

        return;
      }

      const isStatusSticky = selectedTab === MONITOR_TAB.OVERVIEW;

      const columns: CustomGridColDef[] = Object.keys(rows[0])
        .filter(key => key !== 'id' && !HIDDEN_INTERNAL_FIELDS.has(key))
        .map(key => {
          const base: CustomGridColDef = {
            field: key,
            headerName:
        key === 'action'
          ? ''
          : key === 'status' && isStatusSticky
            ? ''
            : key === 'workflowId'
              ? (isLlmExperiment ? 'Session ID' : 'Workflow ID')
              : key === 'workflowName'
                ? (isLlmExperiment ? 'Session Name' : 'Workflow Name')
                : key.replace('_', ' '),
            headerClassName:
        key === 'action'
          ? 'datagrid-header-fixed'
          : 'datagrid-header',

            minWidth:
        key === 'action'
          ? ACTION_COL_WIDTH
          : key === 'status'
            ? STATUS_COL_WIDTH
            : key === 'rating'
              ? 120
              : key.length * 10,

            flex:
        key === 'action' || key === 'status'
          ? 0
          : 1,

            align: 'center',
            headerAlign: 'center',

            sortable: key !== 'action' && !workflowsTable.groupBy.length,

            type:
        typeof (rows[0] as Record<string, string | number | boolean | undefined>)[key] === 'number'
          ? 'number'
          : 'string',
          };

          if (key === 'status') {
            return {
              ...base,
              renderCell: params => {
                // Trace rows show their tone chip inline with the other trace stats
                // (see WorkflowIdCell), not under the session status column.
                if (params.row.isTraceStatus || params.row.isTraceRow) return null;

                return (
                  <ProgressBar
                    workflowStatus={params.value}
                    workflowId={params.row.workflowId}
                    hasPercentage={true}
                  />
                );
              },
            };
          }
          if (key === 'action') {
            return {
              ...base,
              renderCell: params => {
                if (params.row.isGroupSummary || params.row.isTraceStatus) return null;

                if (params.row.isTraceRow) {
                  return (
                    <Link to={`/${experimentId}/workflow?workflowId=${params.row.parentWorkflowId}&traceId=${params.row.traceId}`}>
                      <Tooltip title="Open trace">
                        <IconButton size="small" color="primary">
                          <LaunchIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Link>
                  );
                }

                const currentStatus = params.row.status;

                return (
                  <WorkflowActions
                    currentStatus={currentStatus}
                    workflowId={params.row.workflowId}
                    experimentId={experimentId}
                    isLlmExperiment={isLlmExperiment}
                  />
                );
              },
            };
          }
          if (key === 'rating') {
            return {
              ...base,
              renderCell: params => {
                if (params.row.isTraceRow || params.row.isTraceStatus) return null;

                return (
                  <WorkflowRating
                    currentRating={params.row.rating}
                    experimentId={experimentId || ''}
                    workflowId={params.row.id}
                  />
                );
              },
            };
          }
          if (key === 'workflowId') {
            return {
              ...base,
              renderCell: (params) => <WorkflowIdCell row={params.row} experimentId={experimentId} isLlmExperiment={isLlmExperiment} />,
              // Trace/placeholder rows leave every param/metric/task column blank, so
              // borrow that space instead of squeezing trace details into one narrow
              // column — span from workflowId up to (not including) the status column.
              colSpan: (_value, row, _column, apiRef) => {
                if (!row.isTraceRow && !row.isTraceStatus) return undefined;

                const visibleCols = apiRef.current.getVisibleColumns();
                const startIndex = visibleCols.findIndex(c => c.field === 'workflowId');
                let endIndex = visibleCols.findIndex(c => c.field === 'status');

                if (endIndex === -1) endIndex = visibleCols.findIndex(c => c.field === 'action');
                if (endIndex === -1) endIndex = visibleCols.length;

                return Math.max(1, endIndex - startIndex);
              },
            };
          }

          return base;
        });

      const { filteredRows } = applyWorkflowFilters(
        rows,
        workflowsTable.filters,
        workflowsTable.selectedSpaces,
      );

      const showActionColumn = !workflowsTable.groupBy.length || workflowsTable.expandedGroups.length > 0;

      // Only rebuild column definitions (which contain renderCell functions) when the
      // column field structure actually changes — not on every 30s data poll.
      const newFieldSignature = columns.map(c => c.field).join(',');
      const existingFieldSignature = workflowsTable.columns.map(c => c.field).join(',');
      const columnsChanged = newFieldSignature !== existingFieldSignature || !workflowsTable.initialized;

      const visibilityModel = columns.reduce((acc, col) => {
        const override = workflowsTable.columnsVisibilityOverrides[col.field];

        if (override !== undefined) {
          acc[col.field] = override;
        } else if (col.field === 'action') {
          acc[col.field] = showActionColumn;
        } else {
          acc[col.field] = true;
        }

        return acc;
      }, {} as Record<string, boolean>);

      dispatch(
        setWorkflowsTable({
          rows,
          filteredRows: filteredRows,
          visibleRows: filteredRows,
          ...(columnsChanged ? { columns, visibleColumns: columns, columnsVisibilityModel: visibilityModel } : {}),
          uniqueMetrics: Array.from(uniqueMetrics),
          uniqueParameters: Array.from(uniqueParameters),
          uniqueTasks: Array.from(uniqueTasks),
          initialized: true
        }),
      );
    }
  }, [workflows.data, workflowsTable.expandedGroups]);

  useEffect(() => {
    if (workflowsTable.initialized && workflowsTable.visibleRows.length > 0) {
      const columnsWithData = getColumnsWithData(workflowsTable.visibleRows);

      const newVisibilityModel = { ...workflowsTable.columnsVisibilityModel };

      workflowsTable.columns.forEach(column => {
        const override = workflowsTable.columnsVisibilityOverrides[column.field];

        if (override !== undefined) {
          newVisibilityModel[column.field] = override;

          return;
        }

        const shouldBeVisible = columnsWithData.includes(column.field) ||
                               ['workflowId', 'status', 'action', 'rating'].includes(column.field);

        newVisibilityModel[column.field] = shouldBeVisible;
      });

      const hasChanged = workflowsTable.columns.some(column => {
        const currentVisibility = workflowsTable.columnsVisibilityModel[column.field] ?? true;
        const newVisibility = newVisibilityModel[column.field] ?? true;

        return currentVisibility !== newVisibility;
      });

      if (hasChanged) {
        dispatch(setWorkflowsTable({
          columnsVisibilityModel: newVisibilityModel
        }));
      }
    }
  }, [workflowsTable.visibleRows, workflowsTable.initialized]);

  useEffect(() => {
    const wasLoading = prevCreateLoadingRef.current;
    const isLoading = createdWorkflow.loading;

    if (wasLoading && !isLoading) {
      if (createdWorkflow.data?.kfpRunId) {
        setAlert({
          open: true,
          severity: 'success',
          message: isLlmExperiment ? 'New session created' : 'New workflow created',
        });
      } else if (createdWorkflow.error) {
        setAlert({
          open: true,
          severity: 'error',
          message: isLlmExperiment ? 'Failed to create new session' : 'Failed to create new workflow',
        });
      }
    }

    prevCreateLoadingRef.current = isLoading;
  }, [createdWorkflow]);

  const hasVisibleParameterColumns = workflowsTable.visibleColumns.some(
    (col) =>
      workflowsTable.uniqueParameters.includes(col.field) &&
    workflowsTable.columnsVisibilityModel[col.field] !== false
  );

  // Nests trace rows (or a loading/empty/error placeholder) directly beneath
  // each expanded workflow row, computed on top of the already filtered/
  // sorted/paginated grid rows rather than folded into that redux pipeline —
  // keeps the trace-expansion feature independent of grouping/filtering/sort.
  const rowsWithTraces = useMemo(() => {
    if (!isLlmExperiment || workflowsTable.expandedTraceWorkflows.length === 0) {
      return workflowsTable.visibleRows;
    }

    return workflowsTable.visibleRows.flatMap(row => {
      if (row.isGroupSummary || !workflowsTable.expandedTraceWorkflows.includes(row.workflowId)) {
        return [row];
      }

      return [row, ...buildTraceRows(row.workflowId, sessionsMap[row.workflowId])];
    });
  }, [workflowsTable.visibleRows, workflowsTable.expandedTraceWorkflows, sessionsMap, isLlmExperiment]);

  const valueSuggestions = useMemo(() => {
    const valueSets: Record<string, Set<string>> = {};
    const valueCounts: Record<string, number> = {};

    workflowsTable.rows.forEach((row) => {
      Object.entries(row).forEach(([field, value]) => {
        if (
          HIDDEN_INTERNAL_FIELDS.has(field) ||
          field === 'id' ||
          field === 'workflowId' ||
          field === 'status' ||
          field === 'action' ||
          field === 'rating'
        ) {
          return;
        }

        if (value === null || value === undefined || value === 'n/a') return;

        const str = String(value).trim();

        if (!str) return;

        if (!valueSets[field]) {
          valueSets[field] = new Set<string>();
          valueCounts[field] = 0;
        }

        valueSets[field].add(str);
        valueCounts[field] += 1;
      });
    });

    const result: Record<string, string[]> = {};

    // how else to not show 'continous' numerical data??
    const MAX_DISTINCT_VALUES = 10;

    Object.entries(valueSets).forEach(([field, set]) => {
      const distinctCount = set.size;

      if (distinctCount > 0 && distinctCount <= MAX_DISTINCT_VALUES) {
        result[field] = Array.from(set).sort((a, b) => a.localeCompare(b));
      }
    });

    return result;
  }, [workflowsTable.rows]);

  const showActionColumn =
    workflowsTable.groupBy.length === 0 ||
    workflowsTable.expandedGroups.length > 0;

  const effectiveColumnVisibilityModel = {
    ...workflowsTable.columnsVisibilityModel,
    action: showActionColumn,
  };

  const handleDownloadCsv = () => {
    const rows = workflowsTable.visibleRows ?? [];

    const exportableCols = (workflowsTable.visibleColumns ?? [])
      .filter((c) => c.field !== 'action')
      .filter((c) => c.field !== 'id')
      .filter((c) => workflowsTable.columnsVisibilityModel?.[c.field] !== false);

    const headers = exportableCols.map((c) => csvEscape(getCsvHeader(c))).join(',');

    const dataLines = rows
      .filter((r) => !r.isGroupSummary)
      .map((r) =>
        exportableCols
          .map((c) => csvEscape(r[c.field]))
          .join(',')
      );

    const csv = [headers, ...dataLines].join('\n');

    downloadTextFile(`${experimentId}_${isLlmExperiment ? 'sessions' : 'workflows'}.csv`, csv);
  };

  return (
    <Box sx={{height: '100%'}}>
    <Paper
      elevation={0}
      variant="outlined"
      sx={{ height: '100%', width: '100%', display: 'flex', flexDirection: 'column', borderRadius: 1.5, overflow: 'hidden' }}
    >
      <ToolbarWorkflow
        key="workflows-toolbar"
        actionButtonName={isLlmExperiment ? 'Compare selected sessions' : 'Compare selected workflows'}
        tableName="Workflow Execution"
        numSelected={workflowsTable.selectedWorkflows.length}
        filterNumbers={workflowsTable.filtersCounter}
        filterClickedFunction={filterClicked}
        handleClickedFunction={handleLaunchCompletedTab}
        groupByOptions={Array.from(new Set([...workflowsTable.uniqueTasks, ...workflowsTable.uniqueParameters]))}
        showFilterButton={true}
        showSpaceButton={workflowsTable.rows.some(row => row.space && row.space.trim() !== '')}
        spaceOptions={Array.from(
          new Set(
            workflowsTable.rows
              .map(row => row?.space?.trim())
              .filter((space): space is string => Boolean(space && space !== ''))
          )
        )}
        onDownloadCsv={workflowsTable.groupBy.length === 0 ? handleDownloadCsv : undefined}
      />
      <Popover
        id={'Filters'}
        open={isFilterOpen}
        anchorEl={anchorEl}
        onClose={() => setFilterOpen(false)}
        anchorOrigin={{
          vertical: 'top',
          horizontal: 'right',
        }}
        transformOrigin={{
          vertical: 'top',
          horizontal: 'right',
        }}
        PaperProps={{
          elevation: 0,
          sx: [
            menuPaperSx({ width: 380 }),
            { maxHeight: 'none' },
          ],
        }}
      >
        <SectionHeader icon={<FilterListIcon fontSize="small" />} title="Filters" />

        <Box sx={{ p: 1.25, overflowY: 'auto' }}>
          <FilterBar
            columns={workflowsTable.columns}
            filters={workflowsTable.filters}
            onFilterChange={handleFilterChange}
            onAddFilter={handleAddFilter}
            onRemoveFilter={handleRemoveFilter}
            valueSuggestions={valueSuggestions}
          />
        </Box>
      </Popover>

      <Box sx={{ flex: 1, minHeight: 0, width: '100%' }}>
          <StyledDataGrid
            className={selectedTab === MONITOR_TAB.OVERVIEW ? 'status-sticky-mode' : undefined}
            disableVirtualization
            disableColumnMenu
            density="compact"
            rows={rowsWithTraces}
            getRowHeight={(params) => {
              const row = params.model as WorkflowTableRow;

              if (!row.isTraceRow) return null;

              // First row carries the label header; last row gets extra bottom
              // room so the trace group separates from the next session row.
              return (row.isFirstTrace ? 54 : 36) + (row.isLastTrace ? 4 : 0);
            }}
            sortModel={workflowsTable.expandedTraceWorkflows.length > 0 ? [] : workflowsTable.sortModel}
            onSortModelChange={(newSortModel) => dispatch(setWorkflowsTable({ sortModel: newSortModel }))}
            disableColumnFilter
            columns={workflowsTable.visibleColumns as CustomGridColDef[]}
            columnVisibilityModel={effectiveColumnVisibilityModel}
            onColumnVisibilityModelChange={(model) => {
              const nextModel = {
                ...model,
                action: showActionColumn,
              };

              dispatch(setWorkflowsTable({ columnsVisibilityModel: nextModel }));
            }}
            isRowSelectable={(params) => {
              // Group-summary rows are always selectable, and so are a group's
              // member rows once expanded — rowsWithTraces only ever contains a
              // member row when its group is expanded, so no extra check is
              // needed to tell "expanded member" apart from "collapsed member".
              return !params.row.isTraceRow && !params.row.isTraceStatus;
            }}
            slots={{ noRowsOverlay: CustomNoRowsOverlay }}
            slotProps={
              {
                noRowsOverlay: { isLlmExperiment },
                row: {
                  onMouseEnter: (event) => {
                    if(selectedTab === MONITOR_TAB.COMPARE) {
                      const rowId = event.currentTarget.getAttribute('data-id');
                      const id = rowId ? workflowsTable.selectedWorkflows.includes(rowId) ? rowId : 'notSelected' : null;

                      handleHover(id);
                    }
                  },
                  onMouseLeave: () => {
                    if(selectedTab === MONITOR_TAB.COMPARE)
                      handleHover(null);
                  }
                }
              }

            }
            checkboxSelection
            // Keep selected group members selected while their group is
            // collapsed (their rows leave the grid but stay valid selections).
            keepNonExistentRowsSelected
            onRowSelectionModelChange={handleSelectionChange}
            rowSelectionModel={{ type: 'include', ids: new Set(workflowsTable.selectedWorkflows) }}
            getRowClassName={(params) => {
              if (params.row.isTraceRow || params.row.isTraceStatus) return 'workflow-trace-row';

              return selectedTab === MONITOR_TAB.COMPARE && workflowsTable.hoveredWorkflowId && params.id === workflowsTable.hoveredWorkflowId
                ? 'workflow-hovered-row'
                : '';
            }}
            sx={{
              '& .MuiDataGrid-selectedRowCount': {
                visibility: 'hidden', // Remove the selection count text on the bottom because we implement it in the header
              },
              '& .theme-parameters-group': {
                textAlign: 'center',
                justifyContent: 'center',
                position: 'relative',
                display: 'grid',
                width: '100%',
                '&::after': {
                  content: '""',
                  display: 'block',
                  width: '100%',
                  height: '2px',
                  backgroundColor: theme => theme.palette.customPrimary.main,
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                },
              },
              '& .theme-parameters-group-2': {
                textAlign: 'center',
                justifyContent: 'center',
                position: 'relative',
                display: 'grid',
                width: '100%',
                '&::after': {
                  content: '""',
                  display: 'block',
                  width: '100%',
                  height: '2px',
                  backgroundColor: theme => theme.palette.secondary.dark,
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                },
              },
              '& .workflow-hovered-row': {
                outline: theme =>  `2px solid ${theme.palette.primary.main}`,
                outlineOffset: -2,
              },
              '& .workflow-trace-row': {
                backgroundColor: theme => theme.palette.action.hover,
              },
            }}
            pageSizeOptions={[10, 25, 50]}
            paginationModel={workflowsTable.paginationModel}
            onPaginationModelChange={(paginationModel) => dispatch(setWorkflowsTable({ paginationModel }))}
            columnGroupingModel={[
              {
                groupId: 'Parameters',
                headerClassName: 'theme-parameters-group',
                children: workflowsTable.uniqueParameters.length > 0
                  ? (workflowsTable.uniqueParameters.map(
                    (param): GridColumnNode => ({
                      field: param,
                    }),
                  ) as GridColumnNode[])
                  : [],
              },
              {
                groupId: 'Metrics',
                headerClassName: 'theme-parameters-group-2',
                children: workflowsTable.uniqueMetrics.length > 0 ? (
                  workflowsTable.uniqueMetrics.map(
                    (metric): GridColumnNode => ({
                      field: metric,
                    }),
                  ) as GridColumnNode[]
                ) : []
              },
              {
                groupId: 'Task Variants',
                headerClassName: hasVisibleParameterColumns ? 'theme-parameters-group-2' : 'theme-parameters-group',
                children: workflowsTable.uniqueTasks.length > 0 ? (
                  workflowsTable.uniqueTasks.map(
                    (task): GridColumnNode => ({
                      field: task,
                    }),
                  ) as GridColumnNode[]
                ) : []
              },
              ...(selectedTab === MONITOR_TAB.OVERVIEW ?
                [
                  {
                    groupId: 'Status',
                    headerClassName: 'datagrid-header-fixed-status',
                    headerAlign: 'center' as GridAlignment,
                    children: [
                      { field: 'status' } as GridColumnNode
                    ]
                  }
                ] : []),
              {
                groupId: 'Actions',
                headerClassName: 'datagrid-header-fixed',
                headerAlign: 'center',
                children: [
                  {
                    field: 'action',
                  } as GridColumnNode
                ]
              }
            ]}
          />
        </Box>
      </Paper>

      <Snackbar
        open={alert.open}
        autoHideDuration={4000}
        onClose={() => setAlert(prev => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          onClose={() => setAlert(prev => ({ ...prev, open: false }))}
          severity={alert.severity}
          variant="filled"
        >
          {alert.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}