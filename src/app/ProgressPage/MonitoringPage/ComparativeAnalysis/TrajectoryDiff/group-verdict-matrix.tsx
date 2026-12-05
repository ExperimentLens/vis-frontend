import { useMemo, useState } from 'react';
import { Box, Chip, Stack, Typography, alpha, useTheme } from '@mui/material';
import type { TraceDetail } from '../../../../../shared/models/observability/trace-detail';
import type { GenOutput, TraceInput, TraceOutput } from '../../../../../shared/models/observability/agentic-conventions';
import { MONO, isJudge, prettyName } from '../../../../../shared/models/observability/agentic-conventions';
import ResponsiveCardTable from '../../../../../shared/components/responsive-card-table';
import SegmentedToggle from '../../../../../shared/components/segmented-toggle';

export interface VerdictGroup {
  id: string;
  label: string;
  /** All case-level traces pooled from every workflow that belongs to this group. */
  traces: TraceDetail[];
}

interface CaseVerdict {
  traceId: string;
  question: string;
  answer: string;
  passed: boolean;
  rationale?: string;
}

interface GroupVerdictRow {
  name: string;
  byGroup: Record<string, CaseVerdict[]>;
}

const traceQuestion = (t: TraceDetail): string => {
  const q = (t.input as TraceInput)?.question;
  return typeof q === 'string' ? q : t.name;
};

const traceAnswer = (t: TraceDetail, fallback?: string): string => {
  const a = (t.output as TraceOutput)?.answer;
  return typeof a === 'string' ? a : fallback ?? '';
};

/** Pools every case in a group's traces into per-verdict pass/fail buckets. */
const aggregateGroupVerdicts = (traces: TraceDetail[], kind: 'judges' | 'checks'): Map<string, CaseVerdict[]> => {
  const map = new Map<string, CaseVerdict[]>();

  traces.forEach(trace => {
    if (kind === 'judges') {
      trace.observations.filter(isJudge).forEach(o => {
        const name = prettyName(o.name);
        const out = o.output as GenOutput;
        const arr = map.get(name) ?? [];

        arr.push({
          traceId: trace.id,
          question: traceQuestion(trace),
          answer: traceAnswer(trace, out?.answer),
          passed: out?.passed === true,
          rationale: out?.rationale,
        });
        map.set(name, arr);
      });
    } else {
      trace.scores
        .filter(sc => sc.value === 0 || sc.value === 1)
        .forEach(sc => {
          const name = prettyName(sc.name);
          const arr = map.get(name) ?? [];

          arr.push({
            traceId: trace.id,
            question: traceQuestion(trace),
            answer: traceAnswer(trace),
            passed: sc.value === 1,
            rationale: sc.comment,
          });
          map.set(name, arr);
        });
    }
  });

  return map;
};

type Props = {
  groups: VerdictGroup[];
};

/**
 * Pass-rate heat-grid for grouped comparisons: one row per verdict (judge/check),
 * one column per group, each cell a mini bar aggregating every case in that group.
 * Click a cell to see the individual case responses behind the number.
 */
export default function GroupVerdictMatrix({ groups }: Props) {
  const theme = useTheme();
  const [kind, setKind] = useState<'judges' | 'checks'>('judges');
  const [selected, setSelected] = useState<{ name: string; groupId: string } | null>(null);

  const rows = useMemo<GroupVerdictRow[]>(() => {
    const byGroupForKind = groups.map(g => ({ group: g, agg: aggregateGroupVerdicts(g.traces, kind) }));
    const names = new Set<string>();

    byGroupForKind.forEach(({ agg }) => agg.forEach((_, name) => names.add(name)));

    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map(name => ({
        name,
        byGroup: Object.fromEntries(
          byGroupForKind.map(({ group, agg }) => [group.id, agg.get(name) ?? []]),
        ),
      }));
  }, [groups, kind]);

  const hasAnyVerdicts = rows.length > 0;
  const selectedCases = selected ? rows.find(r => r.name === selected.name)?.byGroup[selected.groupId] ?? [] : [];
  const selectedGroupLabel = selected ? groups.find(g => g.id === selected.groupId)?.label : undefined;

  const cols = `minmax(160px, 1.4fr) repeat(${groups.length}, minmax(96px, 1fr))`;

  return (
    <ResponsiveCardTable
      title="Group verdict matrix"
      details="pass rate per group · click a cell for case-level responses"
      showSettings={false}
      showFullScreenButton={false}
      showDownloadButton={false}
      headerActions={
        <SegmentedToggle
          aria-label="verdict kind"
          value={kind}
          onChange={v => setKind(v as 'judges' | 'checks')}
          options={[{ value: 'judges', label: 'Judges' }, { value: 'checks', label: 'Checks' }]}
        />
      }
    >
      {!hasAnyVerdicts ? (
        <Typography variant="caption" color="text.secondary">
          No {kind} recorded for the traces in these groups yet.
        </Typography>
      ) : (
        <Stack spacing={1.25}>
          <Box sx={{ overflow: 'auto' }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: cols, gap: 0.5, minWidth: 420, alignItems: 'center' }}>
              <Box />
              {groups.map(g => (
                <Typography
                  key={g.id}
                  component="span"
                  variant="caption"
                  sx={{ fontWeight: 700, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', px: 0.5 }}
                  title={g.label}
                >
                  {g.label}
                </Typography>
              ))}
              {rows.map(row => (
                <Box key={row.name} sx={{ display: 'contents' }}>
                  <Typography
                    variant="caption"
                    sx={{ fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    title={row.name}
                  >
                    {row.name}
                  </Typography>
                  {groups.map(g => (
                    <GroupPassRateCell
                      key={g.id}
                      cases={row.byGroup[g.id]}
                      selected={selected?.name === row.name && selected?.groupId === g.id}
                      onClick={() => setSelected({ name: row.name, groupId: g.id })}
                    />
                  ))}
                </Box>
              ))}
            </Box>
          </Box>

          {selected && (
            <Box sx={{ borderTop: `1px solid ${theme.palette.divider}`, pt: 1 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'text.secondary' }}>
                Cases · {selected.name} · {selectedGroupLabel}
              </Typography>
              {selectedCases.length === 0 ? (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                  No cases for this group.
                </Typography>
              ) : (
                <Stack spacing={0.75} sx={{ mt: 0.75, maxHeight: 320, overflow: 'auto' }}>
                  {selectedCases.map(c => {
                    const color = c.passed ? theme.palette.success.main : theme.palette.error.main;
                    return (
                      <Box
                        key={c.traceId}
                        sx={{ borderRadius: 1.5, border: `1px solid ${theme.palette.divider}`, borderLeft: `3px solid ${color}`, p: 1 }}
                      >
                        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 0.5 }}>
                          <Chip
                            label={c.passed ? 'PASS' : 'FAIL'}
                            size="small"
                            sx={{ height: 18, fontSize: '0.6rem', fontFamily: MONO, fontWeight: 700, color, bgcolor: alpha(color, 0.12) }}
                          />
                          <Typography variant="caption" sx={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.question}>
                            {c.question}
                          </Typography>
                        </Stack>
                        {c.answer && (
                          <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: c.rationale ? 0.5 : 0 }}>
                            {c.answer}
                          </Typography>
                        )}
                        {c.rationale && (
                          <Typography variant="caption" sx={{ color: 'text.disabled', display: 'block', fontStyle: 'italic' }}>
                            {c.rationale}
                          </Typography>
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </Box>
          )}
        </Stack>
      )}
    </ResponsiveCardTable>
  );
}

const GroupPassRateCell = ({
  cases,
  selected,
  onClick,
}: {
  cases: CaseVerdict[];
  selected: boolean;
  onClick: () => void;
}) => {
  const theme = useTheme();
  const total = cases.length;
  const passed = cases.filter(c => c.passed).length;
  const rate = total === 0 ? null : passed / total;
  const color = rate === null
    ? theme.palette.text.disabled
    : rate >= 0.8
      ? theme.palette.success.main
      : rate >= 0.5
        ? theme.palette.warning.main
        : theme.palette.error.main;

  return (
    <Box
      onClick={total === 0 ? undefined : onClick}
      sx={{
        height: 32,
        borderRadius: 0.75,
        position: 'relative',
        overflow: 'hidden',
        cursor: total === 0 ? 'default' : 'pointer',
        bgcolor: theme.palette.action.hover,
        border: selected ? `2px solid ${color}` : `1px solid ${rate === null ? theme.palette.divider : alpha(color, 0.35)}`,
        m: selected ? 0 : '1px',
        transition: 'transform 0.1s ease',
        '&:hover': total === 0 ? undefined : { transform: 'translateY(-1px)' },
      }}
    >
      {rate !== null && (
        <Box sx={{ position: 'absolute', inset: 0, width: `${rate * 100}%`, bgcolor: alpha(color, 0.22) }} />
      )}
      <Box sx={{ position: 'relative', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Typography component="span" sx={{ fontFamily: MONO, fontWeight: 700, fontSize: '0.7rem', color: rate === null ? color : theme.palette.text.primary }}>
          {total === 0 ? '—' : `${passed}/${total}`}
        </Typography>
      </Box>
    </Box>
  );
};
