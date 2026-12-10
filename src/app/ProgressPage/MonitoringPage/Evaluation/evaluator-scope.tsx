import { useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Box, Stack } from '@mui/material';
import SearchableSelect from '../../../../shared/components/searchable-select';
import { useAppDispatch, useAppSelector } from '../../../../store/store';
import type { RootState } from '../../../../store/store';
import { setEvaluatorScope } from '../../../../store/slices/monitorPageSlice';
import { evaluatorKey, evaluatorScopeData, scopedBaseline, scopeToEvaluator } from '../../../../shared/utils/evaluator-scope';
import type { RunRecord } from '../../../../shared/utils/run-statistics';

export interface EvaluatorScope<T> {
  /** True when the evaluator varies, so the records below are one evaluator's share. */
  active: boolean;
  params: string[];
  options: string[];
  option: string;
  setOption: (option: string) => void;
  /** The records scored by the chosen evaluator (all records when not active). */
  records: T[];
  /** Whether a run (workflow id) was scored by the chosen evaluator. */
  includesRun: (runId: string) => boolean;
  /** Default baseline among `groups` of `param`: the declared one, or its counterpart under this evaluator. */
  baseline: (groups: string[], param: string) => string;
}

/** The records of one evaluator setup, shared by the Summary and Quality tabs through redux. */
export function useEvaluatorScope<T extends RunRecord>(records: T[]): EvaluatorScope<T> {
  const dispatch = useAppDispatch();
  const chosen = useAppSelector((s: RootState) => s.monitorPage.evaluatorScope);
  const workflows = useAppSelector((s: RootState) => s.progressPage.workflows.data);

  const data = useMemo(() => evaluatorScopeData(records), [records]);
  const option = data.options.includes(chosen) ? chosen : data.defaultOption;
  const scoped = useMemo(() => scopeToEvaluator(records, data.params, option), [records, data.params, option]);

  const runIds = useMemo(() => {
    if (!data.params.length) return null;

    return new Set(workflows
      .filter(w => evaluatorKey(Object.fromEntries((w.params ?? []).map(p => [p.name, String(p.value)])), data.params) === option)
      .map(w => w.id));
  }, [workflows, data.params, option]);

  const setOption = useCallback((value: string) => dispatch(setEvaluatorScope(value)), [dispatch]);
  const includesRun = useCallback((runId: string) => !runIds || runIds.has(runId), [runIds]);
  const baseline = useCallback(
    (groups: string[], param: string) => scopedBaseline(records, scoped, data.params, param, groups),
    [records, scoped, data.params],
  );

  return {
    active: data.params.length > 0,
    params: data.params,
    options: data.options,
    option,
    setOption,
    records: scoped,
    includesRun,
    baseline,
  };
}

interface BarProps {
  scope: EvaluatorScope<RunRecord>;
  /** More controls shown next to the picker, e.g. the tab's group-by select. */
  controls?: ReactNode;
}

/** "Scored by: <judge>" picker, shown when the experiment varies its evaluator. */
export function EvaluatorScopeBar({ scope, controls }: BarProps) {
  if (!scope.active) return null;

  const label = scope.params.join(' · ');

  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexShrink: 0 }}>
      <Box sx={{ width: 260, flexShrink: 0 }}>
        <SearchableSelect
          labelId="evaluator-scope"
          inputLabel={`Scored by (${label})`}
          label={`Scored by (${label})`}
          value={scope.option}
          options={scope.options}
          onChange={scope.setOption}
          menuMaxHeight={300}
        />
      </Box>
      {controls}
    </Stack>
  );
}
