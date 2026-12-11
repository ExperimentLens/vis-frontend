import { useMemo, useState } from 'react';
import { Box, Button, ButtonBase, Chip, Collapse, Divider, IconButton, Paper, Stack, Tooltip, Typography, alpha } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import KeyboardArrowUpRoundedIcon from '@mui/icons-material/KeyboardArrowUpRounded';
import LaunchRoundedIcon from '@mui/icons-material/LaunchRounded';
import CompareArrowsRoundedIcon from '@mui/icons-material/CompareArrowsRounded';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import ObservationWaterfall from '../../../Tasks/Observability/trace-observation-waterfall';
import { PassFailChip } from '../../../Tasks/Observability/trace-ui';
import { formatMs } from '../../../../shared/models/observability/agentic-conventions';
import type { TraceRow } from '../../../../shared/utils/trace-explorer';
import { SCORE_SOURCE_COLOR, SCORE_SOURCE_LABEL, TONE_COLOR, dimensionLabel, scoreSource, scoreTone } from '../../../Tasks/Observability/score-dimensions';
import { useAppDispatch } from '../../../../store/store';
import { createAnnotation } from '../../../../store/slices/observabilitySlice';
import AnnotateForm from '../../../Tasks/Observability/annotate-form';
import type { AnnotationSavePayload } from '../../../Tasks/Observability/annotate-form';
import CitedAnswer from '../../../Tasks/Observability/cited-answer';
import { citedIndexes, retrievedDocs, splitCitations } from '../../../../shared/utils/citations';
import AnswerAttribution from '../../../Tasks/Observability/answer-attribution';

interface Props {
  row: TraceRow;
  position: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onOpenFull: () => void;
  compareOpen: boolean;
  onToggleCompare: () => void;
  /** The baseline comparison, rendered when compareOpen. */
  compare: React.ReactNode;
}

/** Section title: strong label, with an optional lighter summary (counts, timings) beside it. */
const SectionTitle = ({ label, meta, metaColor }: { label: string; meta?: string; metaColor?: string }) => (
  <Stack direction="row" alignItems="baseline" spacing={0.75} sx={{ minWidth: 0 }}>
    <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: 'text.primary', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap' }}>
      {label}
    </Typography>
    {meta && (
      <Typography variant="caption" noWrap sx={{ color: metaColor ?? 'text.secondary', fontSize: '0.7rem' }}>{meta}</Typography>
    )}
  </Stack>
);

const Section = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <Stack spacing={0.75} sx={{ py: 1.5 }}>
    <SectionTitle label={label} />
    {children}
  </Stack>
);

type SectionKey = 'sources' | 'attribution' | 'checks' | 'annotations' | 'steps';
type SectionState = Record<SectionKey, boolean>;

// Checks and steps open: they are why you opened the trace. Sources and annotations on demand.
const DEFAULT_SECTIONS: SectionState = { sources: false, attribution: false, checks: true, annotations: false, steps: true };
const SECTIONS_KEY = 'experimentlens.tracePeek.sections';

const loadSections = (): SectionState => {
  try {
    return { ...DEFAULT_SECTIONS, ...JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') };
  } catch {
    return DEFAULT_SECTIONS;
  }
};

/** Open/closed per section, kept while paging through traces and between visits. */
const useSections = () => {
  const [sections, setSections] = useState<SectionState>(loadSections);

  const setSection = (key: SectionKey, open: boolean) =>
    setSections(prev => {
      const next = { ...prev, [key]: open };

      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
      } catch {
        // Storage full or blocked: the choice still holds for this visit.
      }

      return next;
    });

  return [sections, setSection] as const;
};

interface CollapsibleSectionProps {
  label: string;
  meta?: string;
  metaColor?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

const CollapsibleSection = ({ label, meta, metaColor, open, onToggle, children }: CollapsibleSectionProps) => (
  <Stack sx={{ py: 1 }}>
    {/* Full-width header: reads as a control, and is an easy target. */}
    <ButtonBase
      onClick={onToggle}
      aria-expanded={open}
      sx={{ justifyContent: 'space-between', gap: 1, mx: -0.75, px: 0.75, py: 0.5, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}
    >
      <SectionTitle label={label} meta={meta} metaColor={metaColor} />
      <ExpandMoreRoundedIcon
        sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0, transition: 'transform 0.15s ease', transform: open ? 'none' : 'rotate(-90deg)' }}
      />
    </ButtonBase>
    <Collapse in={open} unmountOnExit>
      <Box sx={{ pt: 0.75, pb: 0.5 }}>{children}</Box>
    </Collapse>
  </Stack>
);

/** The selected trace without leaving the list: question, answer, every verdict and the steps. */
export default function TracePeekPanel({ row, position, total, onPrev, onNext, onClose, onOpenFull, compareOpen, onToggleCompare, compare }: Props) {
  // Failed checks first: they are why you opened this trace.
  const judges = [...row.judges].sort((a, b) => Number(a.passed) - Number(b.passed));
  const scores = [...(row.trace.scores ?? [])].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const dispatch = useAppDispatch();
  const [saving, setSaving] = useState(false);
  const docs = useMemo(() => retrievedDocs(row.trace), [row.trace]);
  const cited = useMemo(() => citedIndexes(splitCitations(row.answer)), [row.answer]);
  const [sections, setSection] = useSections();

  const handleAnnotate = (payload: AnnotationSavePayload) => {
    setSaving(true);
    dispatch(createAnnotation({ workflowId: row.sessionId, request: { traceId: row.id, ...payload } }))
      .finally(() => setSaving(false));
  };

  return (
    <Paper variant="outlined" sx={{ height: '100%', display: 'flex', flexDirection: 'column', borderRadius: 1.5, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 1, borderBottom: 1, borderColor: 'divider' }}>
        <Typography variant="body2" sx={{  fontWeight: 700 }} noWrap title={row.runName}>{row.variant}</Typography>
        {row.caseId !== '—' && <Chip size="small" variant="outlined" label={`case ${row.caseId}`} sx={{ height: 20 }} />}
        {row.status === 'error' && <Chip size="small" color="error" label="ERROR" sx={{ height: 20, fontWeight: 700 }} />}
        {row.judges.length > 0 && (
          <PassFailChip
            passed={row.failedChecks.length === 0}
            label={`${row.judges.length - row.failedChecks.length}/${row.judges.length} passed`}
          />
        )}
        <Box sx={{ flex: 1 }} />
        <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{position} of {total}</Typography>
        <Tooltip title="Previous (↑)"><span><IconButton size="small" onClick={onPrev} disabled={position <= 1}><KeyboardArrowUpRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title="Next (↓)"><span><IconButton size="small" onClick={onNext} disabled={position >= total}><KeyboardArrowDownRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
        <Tooltip title="Close (Esc)"><IconButton size="small" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton></Tooltip>
      </Stack>

      <Stack divider={<Divider flexItem />} sx={{ px: 1.5, overflow: 'auto', flex: 1 }}>
        <Section label="Question">
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{row.question}</Typography>
        </Section>

        {row.expected && (
          <Section label="Expected answer">
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{row.expected}</Typography>
          </Section>
        )}

        {compareOpen ? (
          <Section label="Compared with another variant">{compare}</Section>
        ) : (
          <Section label="Answer">
            <CitedAnswer
              key={row.id}
              answer={row.answer}
              docs={docs}
              sourcesOpen={sections.sources}
              onSourcesOpenChange={open => setSection('sources', open)}
            />
          </Section>
        )}

        {docs.length > 0 && !compareOpen && (
          <CollapsibleSection
            label="Why this answer?"
            open={sections.attribution}
            onToggle={() => setSection('attribution', !sections.attribution)}
          >
            <AnswerAttribution key={row.id} traceId={row.id} docs={docs} cited={cited} />
          </CollapsibleSection>
        )}

        {judges.length > 0 && (
          <CollapsibleSection
            label="Checks"
            meta={`${row.failedChecks.length} failed of ${judges.length}`}
            metaColor={row.failedChecks.length ? 'error.main' : undefined}
            open={sections.checks}
            onToggle={() => setSection('checks', !sections.checks)}
          >
            <Stack spacing={0.75}>
              {judges.map(j => (
                <Stack key={j.name} direction="row" spacing={1} alignItems="flex-start">
                  <Box sx={{ flexShrink: 0, pt: 0.25 }}><PassFailChip passed={j.passed} label={j.passed ? 'PASS' : 'FAIL'} /></Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{j.name}</Typography>
                    {j.rationale && <Typography variant="caption" color="text.secondary">{j.rationale}</Typography>}
                  </Box>
                </Stack>
              ))}
            </Stack>
          </CollapsibleSection>
        )}

        {scores.length > 0 && (
          <CollapsibleSection
            label="Annotations"
            meta={String(scores.length)}
            open={sections.annotations}
            onToggle={() => setSection('annotations', !sections.annotations)}
          >
            <Stack spacing={0.75}>
              {scores.map(s => {
                const tone = scoreTone(s);
                const source = scoreSource(s.name);

                return (
                  <Stack key={s.id} direction="row" spacing={1} alignItems={s.comment ? 'flex-start' : 'center'}>
                    <Box sx={{ flexShrink: 0, pt: s.comment ? 0.25 : 0, display: 'flex' }}>
                      <Chip
                        size="small"
                        icon={tone === 'bad' && source !== 'human' ? <FlagRoundedIcon sx={{ fontSize: '12px !important' }} /> : undefined}
                        label={SCORE_SOURCE_LABEL[source]}
                        sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700, bgcolor: alpha(SCORE_SOURCE_COLOR[source], 0.12), color: SCORE_SOURCE_COLOR[source] }}
                      />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600, color: TONE_COLOR[tone] }}>
                        {dimensionLabel(s.name)}: {s.stringValue ?? s.value ?? '—'}
                      </Typography>
                      {s.comment && <Typography variant="caption" color="text.secondary">{s.comment}</Typography>}
                    </Box>
                  </Stack>
                );
              })}
            </Stack>
          </CollapsibleSection>
        )}

        {/* <Section label="Human annotation"> */}
          <Box sx={{ py: 1.5 }}>
            <AnnotateForm scores={[]} showScores={false} targetLabel="trace" onSave={handleAnnotate} saving={saving} />
          </Box>
        {/* </Section> */}

        <CollapsibleSection
          label="Steps"
          meta={`${formatMs(row.latencyMs)}${row.tokens ? ` · ${row.tokens.toLocaleString()} tokens` : ''}`}
          open={sections.steps}
          onToggle={() => setSection('steps', !sections.steps)}
        >
          <ObservationWaterfall observations={row.trace.observations} />
        </CollapsibleSection>
      </Stack>

      <Divider />
      <Stack direction="row" spacing={1} sx={{ p: 1, justifyContent: 'flex-end' }}>
        <Button
          size="small"
          variant={compareOpen ? 'contained' : 'outlined'}
          startIcon={<CompareArrowsRoundedIcon />}
          onClick={onToggleCompare}
        >
          {compareOpen ? 'Hide comparison' : 'Compare with baseline'}
        </Button>
        <Button size="small" startIcon={<LaunchRoundedIcon />} onClick={onOpenFull}>Open full trace</Button>
      </Stack>
    </Paper>
  );
}
