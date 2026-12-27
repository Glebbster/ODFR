import type { Inspection, Language, NamFile, RunResult, Snapshot, Task, View } from './api';
import type { Text } from './i18n';
import { modelingStrings } from './i18n/modelingStrings';
import { hasFitOutputs } from './parameters';

export type WorkbenchDerivedParams = {
  draft: Snapshot | null;
  saved: Snapshot | null;
  task: number;
  spectrum: number;
  editingLocked: boolean;
  weightsPending: boolean;
  weightsHasUnsaved: boolean;
  dirty: boolean;
  inspection: Inspection | null;
  inspectionBusy: boolean;
  visibleView: View | null;
  selectedRun: RunResult | null;
  language?: Language;
  t: Text;
};

export function deriveWorkbenchState({
  draft,
  saved,
  task,
  spectrum,
  editingLocked,
  weightsPending,
  weightsHasUnsaved,
  dirty,
  inspection,
  inspectionBusy,
  selectedRun,
  language = 'en',
  t,
}: WorkbenchDerivedParams) {
  const nam: NamFile | null | undefined = draft?.nam;
  const priorNam: NamFile | null | undefined = saved?.nam;
  const readyDraft = !!nam && !!draft?.tasks?.length;
  const taskDraft: Task | undefined = draft?.tasks?.[task];
  const persistedTask: Task | undefined = saved?.tasks?.[task];
  const par = taskDraft?.pars[spectrum] ?? null;
  const basePar = taskDraft?.pars[0];

  const parInputsMatch = !!nam && !!priorNam && nam.tasks.every((job, i) =>
    job.odfIn === priorNam.tasks[i]?.odfIn
    && job.spectra.every((row, j) => row.parIn === priorNam.tasks[i]?.spectra[j]?.parIn),
  );
  const allLinksMatch = parInputsMatch && !!nam && !!priorNam && nam.tasks.every((job, i) =>
    job.odfOut === priorNam.tasks[i]?.odfOut
    && job.spectra.every((row, j) => {
      const b = priorNam.tasks[i]?.spectra[j];
      return row.odfType === b?.odfType
        && row.parOut === b?.parOut
        && row.specIn === b?.specIn
        && row.specOut === b?.specOut;
    }),
  );

  const diagnostics = inspection?.diagnostics ?? taskDraft?.diagnostics;
  const hasErrors = !!diagnostics?.some((entry) => entry.severity === 'error');
  const fitConfigured = (draft?.tasks ?? []).every((job) => job.pars[0]?.kcontrol === 3 || job.pars[0]?.kcontrol === 0);
  const fitOutputsReady = hasFitOutputs(nam);
  const m = modelingStrings[language] ?? modelingStrings.en;
  const runDisabled = editingLocked || weightsPending || dirty || inspectionBusy || hasErrors || !par || !taskDraft?.odf || !readyDraft;
  const canSaveAndCalc = dirty && !editingLocked && !weightsPending && !inspectionBusy && !hasErrors && !!par && !!taskDraft?.odf && readyDraft && allLinksMatch;
  const canSaveAndFit = canSaveAndCalc && fitConfigured && fitOutputsReady;
  const calcDisabled = dirty ? !canSaveAndCalc : runDisabled;
  const fitDisabled = dirty ? !canSaveAndFit : (runDisabled || !fitConfigured || !fitOutputsReady);
  const calcHint = weightsHasUnsaved
    ? t.saveWeightsBeforeRun
    : (dirty && !allLinksMatch) ? t.saveLinks : (dirty ? `${t.saveAndCalc} (F5)` : `${t.calc} (F5)`);
  const fitHint = weightsHasUnsaved
    ? t.saveWeightsBeforeRun
    : (dirty && !allLinksMatch)
      ? t.saveLinks
      : !fitOutputsReady
        ? t.fitOutputsMissing
        : !fitConfigured
          ? t.fitMode
          : (dirty ? `${m.saveAndFit} (Shift+F5)` : `${t.fit} (Shift+F5)`);

  const inheritance = inspection?.inheritance?.[spectrum] ?? taskDraft?.inheritance?.[spectrum];

  const canPromote = !!selectedRun && !!taskDraft && allLinksMatch
    && (!selectedRun.summary.hasResultOdf || (!!selectedRun.resultOdf && selectedRun.resultOdf.sites.length === basePar?.sites.length))
    && (!!selectedRun.resultPars?.some((r, i) => !!r && !!taskDraft.pars[i])
      || (!!selectedRun.resultOdf && selectedRun.resultOdf.odfType === taskDraft.odf?.odfType));

  return {
    nam,
    readyDraft,
    taskDraft,
    persistedTask,
    par,
    basePar,
    parInputsMatch,
    allLinksMatch,
    hasErrors,
    fitOutputsReady,
    runDisabled,
    canSaveAndCalc,
    canSaveAndFit,
    calcDisabled,
    fitDisabled,
    calcHint,
    fitHint,
    inheritance,
    canPromote,
  };
}
