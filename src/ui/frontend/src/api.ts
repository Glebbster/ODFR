import * as bindings from '../wailsjs/go/main/App';
import { EventsOn } from '../wailsjs/runtime/runtime';
import type {
  EsrPrepOptions, InspectSpectrumRequest, InspectedSpectrum,
  SavePreparedEsrRequest, SavePreparedEsrResult,
} from './esrPrep';
export type {
  EsrPrepOptions, InspectSpectrumRequest, InspectedSpectrum,
  SavePreparedEsrRequest, SavePreparedEsrResult,
};

export type Language = 'ru' | 'en';
export type Theme = 'dark' | 'light';
export type Settings = {
  serial: string; mpi: string; mpiExec: string; theme: Theme; language: Language;
  recentFolders: string[] | null;
  workspaces: Record<string, { label?: string; namPath?: string; ranks?: number }> | null;
};
export type BinaryInfo = {
  path: string; exists: boolean; sha256?: string; size?: number; error?: string;
};
export type BuildInfo = {
  version: string; commit: string; commitDirty?: boolean; buildDate?: string; goVersion: string;
  app: BinaryInfo; serial: BinaryInfo; mpi: BinaryInfo;
};
export type SyntheticPreset = 'singlet' | 'nitroxide' | 'doublet';
export type SynthesisDistortions = {
  noiseMode: 'none' | 'snr' | 'sigma'; noiseSNR: number; noiseSigma: number; seed: string;
  baselineC0: number; baselineC1: number; baselineC2: number;
};
export type SynthesisResult = { hMod: number[]; sModTotal: number[]; components: number[][]; elapsedMs: number };
export type SynthesisState = { par: ParFile; meta?: { freqGHz?: number; distortions: SynthesisDistortions } | null };
export type SynthesisExportRequest = {
  dir: string; namPath: string; task: number; spectrum: number; par: ParFile; freqGHz?: number;
  hMod: number[]; sModTotal: number[]; distortions: SynthesisDistortions;
  targetMode: 'init' | 'subdir' | 'replace' | 'new'; subdirName: string; newFilename: string;
  starterMode: 'singlet' | 'truth' | 'perturbed';
};
export type SynthesisExportResult = {
  dir: string; namPath: string; filename: string; backup: string; seed: string; workspace: Snapshot;
};
export type DatToEsrOptions = {
  source: 'start' | 'finish'; mode: 'replace' | 'new'; newFilename: string;
  noiseSNR: number; seed: string; saveTruthPar: boolean;
};
export type NamSpectrum = { parIn: string; parOut: string; specIn: string; specOut: string; odfType: number };
export type NamTask = { index: number; odfIn: string; odfOut: string; spectra: NamSpectrum[] };
export type NamFile = { path: string; tasks: NamTask[]; raw?: string; source?: string };
export type Param = { value: number; flag: number };
export type ExtraNucleus = { in2: number; aPerp: Param; aPar: Param; eq: number };
export type Site = {
  siteType: number; in2: number; gamman: number; nort: number; keyLib: number; ipdf: number; ipt: number;
  itw: number; ist: number; cgtol: number; nstep: number; basis: number[]; nonBrownian: number[];
  shift: Param; phase: Param; content: Param; gib0: Param; gib2: Param; gibX: Param; lbg: Param; lbl: Param;
  w: Param[]; g: Param[]; a: Param[]; magTilt: Param[]; d: Param[]; diffTilt: Param[]; pm: Param[];
  jumps: Param[]; pot1: Param[]; pot2: Param[]; lib1: Param[]; lib2: Param[]; angles: Param[];
  addNuclei: ExtraNucleus[] | null;
};
export type ParFile = {
  path: string; kcontrol: number; keyIparm: number; keyCov: number; fileNprm: number; nfld: number;
  naver: number; keySpExp: number; keySpCalc: number; shiftExp: number; rmsn: number; iwflag: number; b0: number;
  fieldI: number; fieldF: number; xtol: number; ftol: number; gtol: number; sites: Site[];
  raw?: string; source?: string;
};
export type OdfFile = {
  path: string; control: number; penFlg: number; penLev: number; knet: number; odfType: number;
  sites: { jmx: number; keyOdf: number; rows: { rank: number; coefficients: Param[] }[] | null }[];
  raw?: string; source?: string;
};
export type Diagnostic = { severity: 'error' | 'warning'; message: string; path?: string };
export type Inheritance = Record<string, boolean>;
export type TaskInputs = { pars: (ParFile | null)[]; odf: OdfFile | null };
export type ActiveVariable = {
  index: number; spectrum: number; site: number; path: string; label: string; flag: number;
  transform: '' | 'g_milli' | 'log10'; value: number; optimizerValue: number;
  sourceFlag?: number; generated?: boolean;
};
export type CovarianceSummary = {
  values: number[]; sigmas: (number | null)[]; strongCorrelations: { i: number; j: number; r: number }[] | null;
  nprm: number; sseW: number; sseUnw: number; cpuSeconds?: number;
};
export type LossPoint = { iter: number; sseW: number; sseUnw?: number | null; sampled?: boolean };
export type ModelingOrigin = {
  kind: string; sourceLabel?: string; sourceTask?: number; createdAt: string;
};
export type CreateModelingRequest = {
  dir: string; namPath: string; name: string; sourceLabel?: string; sourceTask?: number;
  originKind?: string; revision: string; tasks: TaskInputs[];
};
export type RunSummary = {
  label: string; modelId?: string; managed?: boolean; legacy?: boolean;
  origin?: ModelingOrigin; startStale?: boolean;
  hasStart: boolean; hasFinish: boolean; hasResultPar: boolean; hasResultOdf: boolean;
  startSSEW?: number; finishSSEW?: number; finishSSEUnw?: number; deltaSSEW?: number;
  modifiedAt: string; hasCovariance: boolean; cpuSeconds?: number;
  solverMode?: string; solverStatus?: string;
};
export type RunResult = {
  summary: RunSummary; resultPars: (ParFile | null)[] | null; resultOdf?: OdfFile | null;
  covariance?: CovarianceSummary | null; lossHistory: LossPoint[] | null; variables?: ActiveVariable[] | null; issues?: string[] | null;
};
export type CompareRunsRequest = {
  dir: string; namPath: string; task: number; spectrum: number; labelA: string; labelB: string;
};
export type RunParameterDiff = {
  key: string; label: string; site?: number; source: 'par' | 'odf'; a: number; b: number; delta: number;
};
export type RunFractionDiff = { site: number; a?: number; b?: number; delta?: number };
export type RunComparison = {
  labelA: string; labelB: string;
  conditions?: ConditionsComparison;
  sseWA?: number; sseWB?: number; deltaSseW?: number;
  sseWSpA?: number; sseWSpB?: number; deltaSseWSp?: number; hasDistinctSpectrumLoss: boolean;
  sseUnwA?: number; sseUnwB?: number; deltaSseUnw?: number;
  nprmA?: number; nprmB?: number; deltaNprm?: number;
  nprmSourceA?: 'result' | 'covariance' | 'current_inputs';
  nprmSourceB?: 'result' | 'covariance' | 'current_inputs';
  cpuA?: number; cpuB?: number; deltaCpu?: number;
  fractions: RunFractionDiff[]; hasParComparison: boolean; siteCount: number; paramDiffs: RunParameterDiff[];
  issuesA?: string[]; issuesB?: string[];
};
export type RunManifest = {
  version: number; jobId: string; task: number; label: string; mode: string;
  startedAt: string; finishedAt: string; status: string; exitCode: number; ranks: number;
  solverPath: string; solverSha256: string; fieldWindow?: number[];
  weightFlag?: number; rmsn?: number[];
  weightSha256?: string; weightFile?: string; weightHashes?: Record<string, string>;
  inputHashes: Record<string, string>; odfTypes: number[];
};
export type ConditionsComparison = {
  status: 'match' | 'differ' | 'unknown';
  differences?: ('data' | 'weights' | 'field_window' | 'solver' | 'odf_inputs')[];
  manifestA?: RunManifest; manifestB?: RunManifest;
};
export type JobStatus = {
  jobId: string; dir: string; namPath: string; label: string; mode: string; ranks: number;
  status: string; startedAt: string;
};
export type ExternalChangeStatus = {
  changed: boolean; currentRevision: string; changedFiles?: string[];
};
export type CodedError = {
  code: 'missing_input' | 'reversed_field' | 'empty_outputs' | 'invalid_fit_kcontrol'
    | 'revision_conflict' | 'workspace_busy' | 'solver_not_found' | 'invalid_label'
    | 'modeling_exists' | 'modeling_not_found';
  message: string; params?: Record<string, string>;
};
export type Inspection = {
  counts: { fileNprm: number[]; nprm4: number; jVar: number }; diagnostics: Diagnostic[] | null;
  inheritance: Inheritance[];
  variables?: ActiveVariable[] | null;
};
export type Task = TaskInputs & Pick<Inspection, 'diagnostics' | 'inheritance' | 'variables'>;
export type InitScan = {
  dir: string; spectra: string[] | null; pars: string[] | null; odfs: string[] | null;
  weights: string[] | null; draft: NamFile | null;
};
export type FileRole = 'odfIn' | 'odfOut' | 'parIn' | 'parOut' | 'specIn' | 'specOut' | 'weight';
export type Snapshot = {
  dir: string; namFiles: string[] | null; nam: NamFile | null; labels: string[] | null;
  activeLabel?: string; activeModelId?: string; activeManaged?: boolean; activeOrigin?: ModelingOrigin;
  files: { task: number; spectrum: number; role: FileRole; path: string; exists: boolean }[] | null;
  scan: InitScan | null; tasks: Task[] | null; revision: string; watchRevision?: string; issues: string[] | null;
};
export type BuildNamRequest = {
  dir: string;
  namFilename: string;
  overwriteNam: boolean;
  createBackup: boolean;
  nam: NamFile;
  parSourceMode: 'none' | 'preset' | 'template';
  parPreset?: SyntheticPreset;
  parTemplatePath?: string;
  parSources?: Record<string, string>;
  odfTemplatePath?: string;
};
export type BuildNamWorkspaceResult = {
  namPath: string;
  backup?: string;
  createdFiles?: string[];
  workspace: Snapshot;
};
export type SaveDraftRequest = {
  dir: string; namPath: string; modelId?: string; modelingLabel?: string;
  revision: string; stepCount: number; lastLabel?: string;
  nam: NamFile; tasks: TaskInputs[];
};
export type DraftCache = {
  version: number; dir: string; namPath: string; modelId?: string; modelingLabel?: string;
  revision: string; savedAt: string;
  stepCount: number; lastLabel?: string; nam: NamFile; tasks: TaskInputs[];
};
export type Spectrum = {
  hExp: number[] | null; sExp: number[] | null; hMod: number[] | null; sModTotal: number[] | null;
  components: number[][] | null; metadata: Record<string, unknown> | null; residual?: (number | null)[]; spectrumIndex?: number; path?: string;
};
export type WeightState = {
  path: string; exists: boolean; expectedPoints: number; actualPoints: number; valid: boolean;
  spectra: number[][]; issues: string[];
};
export type SeriesCurve = { hExp?: number[] | null; sExp?: number[] | null; hMod?: number[] | null; sModTotal?: number[] | null };
export type SeriesSpectrum = {
  index: number; parIn: string; specIn: string; psi?: number | null;
  exp?: SeriesCurve | null; start?: SeriesCurve | null; finish?: SeriesCurve | null;
  sseW?: number | null; sseUnw?: number | null; deltaSseW?: number | null; issues?: string[] | null;
};
export type SeriesView = { spectra: SeriesSpectrum[] | null; issues: string[] | null };
export type ODFDistribution = {
  mode: 'isotropic' | 'axial' | 'orthorhombic' | 'nonorthorhombic' | 'potential';
  axial: boolean; alpha: number[]; beta: number[]; values: number[][];
  s2: number; s4: number; negativeFraction: number; potentialKind?: 'dlam' | 'local'; momentsDefined?: boolean; meanNormalized?: boolean;
};
export type View = {
  experiment: Spectrum | null; start: Spectrum | null; finish: Spectrum | null; fieldWindow: number[] | null;
  issues: string[] | null; resultPar?: ParFile; resultOdf?: OdfFile; resultOdfIssue?: string;
  naver: number; residualStart: (number | null)[] | null; residualFinish: (number | null)[] | null;
  startFractions?: number[]; finishFractions?: number[];
  liveFrames?: { iteration: number; evaluations: number; hMod: number[]; sModTotal: number[] }[];
};
export type Step = Spectrum & { index: number; iteration: number; evaluations: number; spectra?: Spectrum[] };
export type RunRequest = {
  jobId?: string; dir: string; namPath: string; label: string; expectedRevision?: string; ranks: number;
};
export type RunFinishedEvent = {
  jobId?: string;
  label?: string;
  mode?: string;
  status?: string; error?: string; exitCode?: number; stopAcknowledged?: boolean;
  codedError?: CodedError;
  lastStepPath?: string; checkpointDir?: string; acceptedStep?: Step; acceptedTask?: number;
};
type Events = {
  'run:started': { jobId?: string; command?: string[]; mode?: string; label?: string };
  'run:log': { jobId?: string; line: string; stream: string };
  'run:step': { jobId?: string; step?: Step; task?: number; spectrum?: number };
  'run:loss': LossPoint & { jobId?: string; task: number; exact?: boolean };
  'run:finished': RunFinishedEvent;
};
type AppBinding = {
  PickDirectory(): Promise<string>;
  PickFile(title: string, filters: { displayName: string; pattern: string }[]): Promise<string>;
  OpenWorkspace(dir: string, selectedNam: string): Promise<Snapshot>;
  OpenModeling(dir: string, selectedNam: string, label: string): Promise<Snapshot>;
  CreateModeling(req: CreateModelingRequest): Promise<Snapshot>;
  SynthesizeSpectrum(req: { par: ParFile; freqGHz?: number }): Promise<SynthesisResult>;
  ExportSyntheticEsr(req: SynthesisExportRequest): Promise<SynthesisExportResult>;
  LoadSynthesisState(dir: string): Promise<SynthesisState | null>;
  InspectRawSpectrum(req: InspectSpectrumRequest): Promise<InspectedSpectrum>;
  SavePreparedEsr(req: SavePreparedEsrRequest): Promise<SavePreparedEsrResult>;
  CreateBlankWorkspace(req: { dir: string; preset: SyntheticPreset; b0?: number; freqGHz?: number }): Promise<Snapshot>;
  GenerateStarterPar(req: { dir: string; preset: SyntheticPreset }): Promise<Snapshot>;
  PromoteDatToEsr(req: DatToEsrOptions & { dir: string; namPath: string; label: string; task: number; spectrum: number }):
    Promise<{ workspace: Snapshot; filename: string; backup: string; seed: string }>;
  CheckWorkspaceFiles(dir: string, nam: NamFile): Promise<NonNullable<Snapshot['files']>>;
  ScanFolderForInit(dir: string): Promise<InitScan>;
  CreateNamFromSelection(req: { dir: string; nam: NamFile }): Promise<Snapshot>;
  BuildNamWorkspace(req: BuildNamRequest): Promise<BuildNamWorkspaceResult>;
  PreviewNamText(nam: NamFile): Promise<string>;
  SaveWorkspace(req: { dir: string; label?: string; nam: NamFile; tasks: TaskInputs[]; revision: string }): Promise<Snapshot>;
  SaveDraftCache(req: SaveDraftRequest): Promise<void>;
  LoadDraftCache(dir: string, namPath: string): Promise<DraftCache | null>;
  LoadModelingDraftCache(dir: string, namPath: string, modelId: string): Promise<DraftCache | null>;
  ClearDraftCache(dir: string, namPath: string): Promise<void>;
  ClearModelingDraftCache(dir: string, namPath: string, modelId: string): Promise<void>;
  PreviewParText(par: ParFile): Promise<string>;
  PreviewOdfText(odf: OdfFile): Promise<string>;
  FormatSitePar(site: Site, includeSiteType: boolean): Promise<string>;
  ParseSitePar(text: string): Promise<Site>;
  InspectTask(task: TaskInputs): Promise<Inspection>;
  ApplyRunLabel(dir: string, namPath: string, label: string): Promise<NamFile>;
  ListRuns(dir: string, namPath: string, task: number): Promise<RunSummary[] | null>;
  LoadRunResult(dir: string, namPath: string, label: string, task: number): Promise<RunResult>;
  CompareRuns(req: CompareRunsRequest): Promise<RunComparison>;
  ParseErrorCode(message: string): Promise<CodedError | null>;
  LoadWeights(dir: string, namPath: string, task: number): Promise<WeightState>;
  SaveWeights(dir: string, namPath: string, task: number, spectra: number[][]): Promise<WeightState>;
  SaveExportFile(defaultName: string, filterName: string, pattern: string, contentBase64: string, isBinary: boolean): Promise<string>;
  LoadSeriesView(dir: string, namPath: string, label: string, task: number): Promise<SeriesView>;
  EvaluateODF(par: ParFile, odf: OdfFile, site: number): Promise<ODFDistribution>;
  LoadSpectrumView(req: Omit<RunRequest, 'ranks'> & { task: number; spectrum: number }): Promise<View>;
  RunSingleCalc(req: RunRequest): Promise<void>;
  RunFit(req: RunRequest): Promise<void>;
  StopRun(force: boolean): Promise<void>; SetDirty(value: boolean): Promise<void>;
  ListActiveJobs(): Promise<JobStatus[]>;
  StopJob(jobId: string, force: boolean): Promise<void>;
  CheckExternalChanges(dir: string, namPath: string, knownRevision: string): Promise<ExternalChangeStatus>;
  CheckExternalChangesForModeling(dir: string, namPath: string, label: string, knownRevision: string): Promise<ExternalChangeStatus>;
  GetSettings(): Promise<Settings>;
  SaveSettings(settings: Settings): Promise<void>;
  GetBuildInfo(): Promise<BuildInfo>;
  GetInitialWorkdir(): Promise<string>;
};
declare global {
  interface Window {
    go?: { main: { App: unknown } };
    runtime?: { EventsOnMultiple(name: string, handler: (...data: unknown[]) => void, counter: number): () => void };
  }
}

// Wails injects these bindings when the native application loads the assets.
export function app(): AppBinding {
  const binding = window.go?.main?.App;
  if (!binding) throw new Error('Wails backend is unavailable. Launch ODFR or wails dev.');
  // Generated Wails types omit nulls and describe Go []byte as number[] even though JSON sends base64.
  const generated: Record<keyof AppBinding, unknown> = bindings;
  return generated as AppBinding;
}

export function onEvent<K extends keyof Events>(name: K, handler: (data: Events[K]) => void) {
  return window.runtime ? EventsOn(name, (data: unknown) => handler(data as Events[K])) : undefined;
}
