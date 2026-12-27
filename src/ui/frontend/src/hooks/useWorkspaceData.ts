import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  app,
  type Inspection,
  type Language,
  type RunComparison,
  type RunResult,
  type RunSummary,
  type SeriesView,
  type Snapshot,
  type Task,
  type View,
} from '../api';
import { formatAppError } from '../errorFormat';

export type WorkspaceDataParams = {
  saved: Snapshot | null;
  taskDraft: Task | undefined;
  tab: 'workspace' | 'workbench' | 'odf' | 'synthesis';
  leftView: 'spectrum' | 'series';
  task: number;
  spectrum: number;
  appliedLabel: string;
  compareLabel: string | null;
  runActive: boolean;
  runSeq: number;
  language: Language;
  onError(reason: unknown): void;
  onClearCompare(): void;
};

export type SeriesOutput = {
  data: SeriesView | null;
  issue?: string;
};

export type WorkspaceDataResult = {
  view: View | null;
  setView: Dispatch<SetStateAction<View | null>>;
  spectrumBusy: boolean;
  runs: RunSummary[];
  runListLoading: boolean;
  storedRun: RunResult | null;
  comparison: RunComparison | null;
  comparisonLoading: boolean;
  comparisonError: string | undefined;
  compareView: View | null;
  seriesOutput: SeriesOutput | null;
  inspection: Inspection | null;
  inspectionBusy: boolean;
  clearCompareCaches(): void;
};

const NO_RUNS: RunSummary[] = [];

export function useWorkspaceData({
  saved,
  taskDraft,
  tab,
  leftView,
  task,
  spectrum,
  appliedLabel,
  compareLabel,
  runActive,
  runSeq,
  language,
  onError,
  onClearCompare,
}: WorkspaceDataParams): WorkspaceDataResult {
  const [view, setView] = useState<View | null>(null);
  const [loadedSource, setLoadedSource] = useState('');
  const [spectrumBusy, setSpectrumBusy] = useState(false);
  const [runListState, setRunListState] = useState<{ token: string; runs: RunSummary[] } | null>(null);
  const [runResultState, setRunResultState] = useState<{ token: string; value: RunResult } | null>(null);
  const [compareViewState, setCompareViewState] = useState<{ token: string; view: View } | null>(null);
  const [comparisonState, setComparisonState] = useState<{
    token: string;
    data: RunComparison | null;
    errorReason?: unknown;
  } | null>(null);
  const [seriesState, setSeriesState] = useState<{ token: string; output: SeriesOutput } | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [inspectionBusy, setInspectionBusy] = useState(false);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onClearCompareRef = useRef(onClearCompare);
  onClearCompareRef.current = onClearCompare;
  const languageRef = useRef(language);
  languageRef.current = language;

  const dir = saved?.dir ?? '';
  const namPath = saved?.nam?.path ?? '';
  const revision = saved?.revision ?? '';
  const hasSpectrum = Boolean(dir && namPath && saved?.nam?.tasks[task]?.spectra[spectrum]);
  const canShowSeries = (saved?.nam?.tasks[task]?.spectra.length ?? 0) > 1;

  const baseToken = dir && namPath ? `${dir}|${namPath}|${revision}|${runSeq}` : '';
  // Never pair an old view (including its result PAR and fractions) with
  // a new assignment while the replacement is still loading. Preserve the
  // displayed curves during normal refreshes of the same files.
  const source = hasSpectrum ? JSON.stringify([
    dir, namPath, task, spectrum, appliedLabel, saved?.activeModelId,
    saved?.nam?.tasks[task]?.spectra[spectrum], saved?.nam?.tasks[task]?.odfIn, saved?.nam?.tasks[task]?.odfOut,
  ]) : '';
  const spectrumToken = source ? JSON.stringify([source, revision, runSeq]) : '';
  const runListToken = baseToken ? `${baseToken}|${task}` : '';

  const clearCompareCaches = useCallback(() => {
    setCompareViewState(null);
    setComparisonState(null);
  }, []);

  useEffect(() => {
    if (compareLabel === null) {
      clearCompareCaches();
    }
  }, [compareLabel, clearCompareCaches]);

  // 1. Primary spectrum view for the selected task, spectrum, and run label.
  useEffect(() => {
    if (!spectrumToken) {
      setView(null);
      setSpectrumBusy(false);
      return;
    }
    let current = true;
    setSpectrumBusy(true);
    app()
      .LoadSpectrumView({ dir, namPath, label: appliedLabel, task, spectrum })
      .then((value) => {
        if (current) {
          setLoadedSource(source);
          setView(value);
          setSpectrumBusy(false);
        }
      })
      .catch((reason: unknown) => {
        if (current) {
          setView(null);
          setSpectrumBusy(false);
          onErrorRef.current(reason);
        }
      });
    return () => {
      current = false;
    };
  }, [appliedLabel, dir, namPath, source, spectrum, spectrumToken, task]);

  // 2. Saved run list for the current task.
  useEffect(() => {
    if (!runListToken || runActive || tab !== 'workbench') return;
    let current = true;
    app()
      .ListRuns(dir, namPath, task)
      .then((value) => {
        if (current) setRunListState({ token: runListToken, runs: value ?? [] });
      })
      .catch((reason: unknown) => {
        if (current) {
          setRunListState({ token: runListToken, runs: [] });
          onErrorRef.current(reason);
        }
      });
    return () => {
      current = false;
    };
  }, [dir, namPath, runActive, runListToken, tab, task]);

  const runListReady = Boolean(runListToken && runListState?.token === runListToken);
  const runs = runListReady ? runListState!.runs : NO_RUNS;
  const runListLoading = Boolean(runListToken && tab === 'workbench' && !runActive && !runListReady);

  useEffect(() => {
    if (compareLabel !== null && runListReady && !runs.some((entry) => entry.label === compareLabel)) {
      onClearCompareRef.current();
    }
  }, [compareLabel, runListReady, runs]);

  // 3. Detailed run result when the active label exists in the saved run list.
  const selectedSummary = useMemo(
    () => runs.find((entry) => entry.label === appliedLabel),
    [runs, appliedLabel],
  );
  const runResultToken = runListToken && selectedSummary ? `${runListToken}|${appliedLabel}` : '';

  useEffect(() => {
    if (!runResultToken || runActive || tab !== 'workbench') return;
    let current = true;
    app()
      .LoadRunResult(dir, namPath, appliedLabel, task)
      .then((value) => {
        if (current) setRunResultState({ token: runResultToken, value });
      })
      .catch((reason: unknown) => {
        if (current) onErrorRef.current(reason);
      });
    return () => {
      current = false;
    };
  }, [appliedLabel, dir, namPath, runActive, runResultToken, tab, task]);

  const storedRun = runResultToken && runResultState?.token === runResultToken ? runResultState.value : null;

  // 4. Spectrum overlay for the compared run label.
  const compareActive = compareLabel !== null && compareLabel !== appliedLabel && !runActive;
  const compareViewToken = compareActive && runListToken ? `${runListToken}|${spectrum}|${compareLabel}` : '';

  useEffect(() => {
    if (!compareViewToken || compareLabel === null || tab !== 'workbench') return;
    let current = true;
    app()
      .LoadSpectrumView({ dir, namPath, label: compareLabel, task, spectrum })
      .then((value) => {
        if (current) setCompareViewState({ token: compareViewToken, view: value });
      })
      .catch((reason: unknown) => {
        if (current) onErrorRef.current(reason);
      });
    return () => {
      current = false;
    };
  }, [compareLabel, compareViewToken, dir, namPath, spectrum, tab, task]);

  const compareView = compareViewToken && compareViewState?.token === compareViewToken ? compareViewState.view : null;

  // 5. Run comparison summary and parameter diff between active and compared labels.
  const comparisonToken = compareActive && runListToken
    ? `${runListToken}|${spectrum}|${appliedLabel}|${compareLabel}`
    : '';

  useEffect(() => {
    if (!comparisonToken || compareLabel === null || tab !== 'workbench') return;
    let current = true;
    app()
      .CompareRuns({ dir, namPath, task, spectrum, labelA: appliedLabel, labelB: compareLabel })
      .then((value) => {
        if (current) setComparisonState({ token: comparisonToken, data: value });
      })
      .catch((reason: unknown) => {
        if (current) setComparisonState({ token: comparisonToken, data: null, errorReason: reason });
      });
    return () => {
      current = false;
    };
  }, [appliedLabel, compareLabel, comparisonToken, dir, namPath, spectrum, tab, task]);

  const comparisonEntry = comparisonToken && comparisonState?.token === comparisonToken ? comparisonState : null;
  const comparison = comparisonEntry?.data ?? null;
  const comparisonLoading = Boolean(
    comparisonToken && tab === 'workbench' && comparisonState?.token !== comparisonToken,
  );
  const comparisonError = useMemo(
    () => (comparisonEntry?.errorReason !== undefined
      ? formatAppError(comparisonEntry.errorReason, language).message
      : undefined),
    [comparisonEntry, language],
  );

  // 6. Multi-spectrum series view (only when series mode is active on the workbench tab).
  const seriesToken = baseToken && canShowSeries && leftView === 'series' && tab === 'workbench'
    ? `${baseToken}|${task}|${appliedLabel}`
    : '';

  useEffect(() => {
    if (!seriesToken || runActive) return;
    let current = true;
    app()
      .LoadSeriesView(dir, namPath, appliedLabel, task)
      .then((data) => {
        if (current) setSeriesState({ token: seriesToken, output: { data } });
      })
      .catch((reason: unknown) => {
        if (current) {
          const issue = formatAppError(reason, languageRef.current).message
            || (reason instanceof Error ? reason.message : String(reason));
          setSeriesState({ token: seriesToken, output: { data: null, issue } });
        }
      });
    return () => {
      current = false;
    };
  }, [appliedLabel, dir, namPath, runActive, seriesToken, task]);

  const seriesOutput = seriesToken && seriesState?.token === seriesToken ? seriesState.output : null;

  // 7. Debounced live inspection of task draft parameters and ODF.
  const pars = taskDraft?.pars;
  const odf = taskDraft?.odf;
  useEffect(() => {
    setInspection(null);
    if (!pars?.length || pars.some((par) => !par) || !odf) {
      setInspectionBusy(false);
      return;
    }
    let current = true;
    setInspectionBusy(true);
    const timeout = setTimeout(() => {
      app()
        .InspectTask({ pars, odf })
        .then((value) => {
          if (current) setInspection(value);
        })
        .catch((reason: unknown) => {
          if (current) onErrorRef.current(reason);
        })
        .finally(() => {
          if (current) setInspectionBusy(false);
        });
    }, 140);
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [pars, odf]);

  return {
    view: loadedSource === source ? view : null,
    setView,
    spectrumBusy,
    runs,
    runListLoading,
    storedRun,
    comparison,
    comparisonLoading,
    comparisonError,
    compareView,
    seriesOutput,
    inspection,
    inspectionBusy,
    clearCompareCaches,
  };
}
