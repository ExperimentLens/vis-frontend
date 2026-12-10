import { Fragment, useMemo, useState } from 'react';
import { Box, ButtonBase, Collapse, Stack, Tooltip, Typography, alpha, useTheme } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import type { Theme } from '@mui/material';
import { MONO } from '../../../shared/models/observability/agentic-conventions';
import { citedIndexes, splitCitations } from '../../../shared/utils/citations';
import type { RetrievedDoc } from '../../../shared/utils/citations';

interface Props {
  answer: string;
  /** The retriever's documents; without any, the answer renders as plain text. */
  docs: RetrievedDoc[];
  /** Controls the Sources list from outside (e.g. to keep it shut while paging traces); open by default. */
  sourcesOpen?: boolean;
  onSourcesOpenChange?: (open: boolean) => void;
}

const PREVIEW_CHARS = 280;

const docLabel = (d: RetrievedDoc) => d.title ?? d.source ?? d.docId ?? `Document ${d.index}`;

const CiteChip = ({ n, doc, selected, onClick }: { n: number; doc?: RetrievedDoc; selected: boolean; onClick: () => void }) => {
  const theme = useTheme();
  const color = doc ? theme.palette.primary.main : theme.palette.error.main;

  return (
    <Tooltip
      arrow
      title={doc ? (
        <Box sx={{ maxWidth: 320 }}>
          <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }}>[{n}] {docLabel(doc)}</Typography>
          {doc.source && doc.title && <Typography variant="caption" sx={{ opacity: 0.75, display: 'block' }}>{doc.source}</Typography>}
          <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
            {doc.content.length > PREVIEW_CHARS ? `${doc.content.slice(0, PREVIEW_CHARS)}…` : doc.content}
          </Typography>
        </Box>
      ) : `Cites [${n}], but the retriever returned no document ${n}.`}
    >
      <ButtonBase
        onClick={onClick}
        disabled={!doc}
        aria-label={doc ? `Show source ${n}` : `Citation ${n} has no matching document`}
        sx={{
          mx: '1px',
          px: '4px',
          borderRadius: 0.75,
          fontFamily: MONO,
          fontSize: '0.7em',
          fontWeight: 700,
          lineHeight: 1.5,
          verticalAlign: 'super',
          color,
          bgcolor: alpha(color, selected ? 0.22 : 0.1),
          border: `1px solid ${alpha(color, selected ? 0.6 : 0.25)}`,
          textDecoration: doc ? 'none' : 'line-through',
          // Disabled buttons drop pointer events, which would also kill the tooltip.
          '&.Mui-disabled': { pointerEvents: 'auto', cursor: 'help', color },
        }}
      >
        {n}
      </ButtonBase>
    </Tooltip>
  );
};

const sourceRowSx = (theme: Theme, cited: boolean, selected: boolean) => ({
  display: 'block',
  width: '100%',
  textAlign: 'left' as const,
  p: 0.75,
  borderRadius: 1,
  border: `1px solid ${selected ? alpha(theme.palette.primary.main, 0.5) : theme.palette.divider}`,
  bgcolor: selected ? alpha(theme.palette.primary.main, 0.06) : 'transparent',
  opacity: cited ? 1 : 0.6,
});

/** An answer whose `[n]` markers link to the retrieved documents they cite, with the sources below. */
export default function CitedAnswer({ answer, docs, sourcesOpen, onSourcesOpenChange }: Props) {
  const theme = useTheme();
  const parts = useMemo(() => (docs.length ? splitCitations(answer) : [{ text: answer }]), [answer, docs.length]);
  const cited = useMemo(() => citedIndexes(parts), [parts]);
  const [selected, setSelected] = useState<number | null>(null);

  const byIndex = useMemo(() => new Map(docs.map(d => [d.index, d])), [docs]);
  const unresolved = cited.filter(n => !byIndex.has(n));
  const citedSet = new Set(cited);

  const [localOpen, setLocalOpen] = useState(true);
  const open = sourcesOpen ?? localOpen;
  const setOpen = onSourcesOpenChange ?? setLocalOpen;

  const toggle = (n: number) => setSelected(prev => (prev === n ? null : n));
  // A citation in the answer opens the sources at the document it cites.
  const showCited = (n: number) => {
    if (selected !== n) setOpen(true);
    toggle(n);
  };

  return (
    <Stack spacing={1}>
      <Box sx={{ p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
        <Typography variant="body2" component="div" sx={{ whiteSpace: 'pre-wrap' }}>
          {parts.map((p, i) => (
            'text' in p
              ? <Fragment key={i}>{p.text}</Fragment>
              : (
                <Fragment key={i}>
                  {p.cites.map(n => (
                    <CiteChip key={n} n={n} doc={byIndex.get(n)} selected={open && selected === n} onClick={() => showCited(n)} />
                  ))}
                </Fragment>
              )
          ))}
        </Typography>
      </Box>

      {docs.length > 0 && (
        <Stack spacing={0.5}>
          <ButtonBase
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            sx={{ alignSelf: 'flex-start', gap: 0.25, borderRadius: 0.5, textAlign: 'left' }}
          >
            <ExpandMoreRoundedIcon
              sx={{ fontSize: 16, color: 'text.secondary', transition: 'transform 0.15s ease', transform: open ? 'none' : 'rotate(-90deg)' }}
            />
            <Typography variant="caption" color="text.secondary">
              Sources · {docs.length} retrieved · {cited.length - unresolved.length} cited
              {unresolved.length > 0 && (
                <Box component="span" sx={{ color: 'error.main', fontWeight: 700 }}>
                  {' '}· {unresolved.map(n => `[${n}]`).join(' ')} not retrieved
                </Box>
              )}
            </Typography>
          </ButtonBase>
          <Collapse in={open} unmountOnExit>
          <Stack spacing={0.5}>
          {docs.map(d => {
            const isCited = citedSet.has(d.index);
            const isSelected = selected === d.index;

            return (
              <ButtonBase key={d.index} onClick={() => toggle(d.index)} sx={sourceRowSx(theme, isCited, isSelected)}>
                <Stack direction="row" spacing={0.75} alignItems="baseline" sx={{ minWidth: 0 }}>
                  <Typography variant="caption" sx={{ fontFamily: MONO, fontWeight: 700, color: isCited ? 'primary.main' : 'text.secondary', flexShrink: 0 }}>
                    [{d.index}]
                  </Typography>
                  <Typography variant="caption" sx={{ fontWeight: 600, minWidth: 0 }} noWrap title={docLabel(d)}>{docLabel(d)}</Typography>
                  {!isCited && <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>· not cited</Typography>}
                </Stack>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    display: '-webkit-box',
                    mt: 0.25,
                    whiteSpace: 'pre-wrap',
                    overflow: 'hidden',
                    WebkitBoxOrient: 'vertical',
                    WebkitLineClamp: isSelected ? 'unset' : 2,
                  }}
                >
                  {d.content}
                </Typography>
              </ButtonBase>
            );
          })}
          </Stack>
          </Collapse>
        </Stack>
      )}
    </Stack>
  );
}
