import { create } from 'zustand';
import type { JobStatus, LossPoint, RunFinishedEvent, Step } from '../api';
import { finishedRunStatus, lossFromStep, recordLoss, type FinishedRunStatus, type LiveLoss } from '../runHistory';

export const SLOW_CALC_THRESHOLD_SECONDS = 1.5;
export const MAX_LOG_LINES = 5000;

export type RunPhase =
  | 'idle'
  | 'saving'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'reloading'
  | 'finished'
  | 'stopped'
  | 'terminated'
  | 'failed';

export type RunMode = 'calc' | 'fit';
export type LogLine = { line: string; stream: string };
export type ActiveStep = { task: number; step: Step; accepted?: boolean };
export type StatusBarState = 'ready' | 'running' | 'stopping' | FinishedRunStatus;

export function isRunBusy(phase: RunPhase): boolean {
  return (
    phase === 'saving'
    || phase === 'starting'
    || phase === 'running'
    || phase === 'stopping'
    || phase === 'reloading'
  );
}

export function isRunActive(phase: RunPhase): boolean {
  return phase === 'starting' || phase === 'running' || phase === 'stopping';
}

export function statusBarState(phase: RunPhase, terminalPhase?: FinishedRunStatus | null): StatusBarState {
  switch (phase) {
    case 'idle':
    case 'saving':
      return 'ready';
    case 'starting':
    case 'running':
      return 'running';
    case 'stopping':
      return 'stopping';
    case 'reloading':
      return terminalPhase ?? 'running';
    case 'finished':
    case 'stopped':
    case 'terminated':
    case 'failed':
      return phase;
  }
}

function nowTime(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function appendLog(logs: readonly LogLine[], item: LogLine): LogLine[] {
  if (logs.length >= MAX_LOG_LINES) {
    return [...logs.slice(-(MAX_LOG_LINES - 1)), item];
  }
  return [...logs, item];
}

export type RunMachineState = {
  phase: RunPhase;
  terminalPhase: FinishedRunStatus | null;
  mode: RunMode | null;
  activeLabel: string;
  activeJobId: string | null;
  activeJobs: JobStatus[];
  beganAtMs: number | null;
  lastCalcTime: number | null;
  slowCalc: boolean;
  autoCalc: boolean;
  typingNumber: boolean;
  sliderDragging: boolean;
  step: ActiveStep | null;
  logs: LogLine[];
  liveLoss: LiveLoss;
  runSeq: number;
  reloadToken: number;
};

export type ReloadStartResult = {
  terminal: FinishedRunStatus;
  failed: boolean;
  recoveredStep: ActiveStep | null;
  reloadToken: number;
};

type RunMachineActions = {
  resetForWorkspace(): void;
  clearLiveForLabel(): void;
  beginSaving(): void;
  finishSaving(ok: boolean): void;
  beginStarting(mode: RunMode, label: string, nowMs?: number, jobId?: string): boolean;
  onStarted(command?: string[], jobId?: string): void;
  setActiveJobs(jobs: JobStatus[]): void;
  onLog(item: LogLine): void;
  onStep(taskIndex: number, step: Step): void;
  onLoss(taskIndex: number, point: LossPoint, exact: boolean): void;
  beginStopping(): void;
  beginReloading(event: RunFinishedEvent, nowMs?: number): ReloadStartResult;
  completeReload(token?: number): void;
  failLaunch(): void;
  bumpRunSeq(): void;
  setAutoCalc(value: boolean): void;
  setTypingNumber(value: boolean): void;
  setSliderDragging(value: boolean): void;
};

type RunMachine = RunMachineState & RunMachineActions;

function initialState(runSeq = 0, reloadToken = 0, activeJobs: JobStatus[] = []): RunMachineState {
  return {
    phase: 'idle',
    terminalPhase: null,
    mode: null,
    activeLabel: '',
    activeJobId: null,
    activeJobs,
    beganAtMs: null,
    lastCalcTime: null,
    slowCalc: false,
    autoCalc: false,
    typingNumber: false,
    sliderDragging: false,
    step: null,
    logs: [],
    liveLoss: {},
    runSeq,
    reloadToken,
  };
}

export const useRunMachine = create<RunMachine>()((set, get) => ({
  ...initialState(0, 0),

  resetForWorkspace: () => set((state) => initialState(state.runSeq, state.reloadToken + 1, state.activeJobs)),

  clearLiveForLabel: () => set({ step: null, liveLoss: {} }),

  beginSaving: () => set((state) => {
    if (isRunBusy(state.phase)) return {};
    return { phase: 'saving' };
  }),

  finishSaving: (ok) => set((state) => {
    if (state.phase !== 'saving') return {};
    return {
      phase: 'idle',
      terminalPhase: null,
      runSeq: ok ? state.runSeq + 1 : state.runSeq,
    };
  }),

  beginStarting: (mode, label, nowMs, jobId) => {
    if (isRunBusy(get().phase)) return false;
    set((state) => ({
      phase: 'starting',
      terminalPhase: null,
      mode,
      activeLabel: label,
      activeJobId: jobId ?? null,
      beganAtMs: mode === 'calc' ? (nowMs ?? nowTime()) : null,
      step: null,
      logs: [],
      liveLoss: {},
      reloadToken: state.reloadToken + 1,
    }));
    return true;
  },

  onStarted: (command, jobId) => set((state) => {
    const nextPhase: RunPhase = state.phase === 'starting' ? 'running' : state.phase;
    const nextJobId = jobId && !state.activeJobId ? jobId : state.activeJobId;
    if (!command?.length) {
      if (nextPhase === state.phase && nextJobId === state.activeJobId) return {};
      return { phase: nextPhase, activeJobId: nextJobId };
    }
    return {
      phase: nextPhase,
      activeJobId: nextJobId,
      logs: appendLog(state.logs, { line: command.join(' '), stream: '' }),
    };
  }),

  setActiveJobs: (jobs) => set({ activeJobs: jobs }),

  onLog: (item) => set((state) => ({ logs: appendLog(state.logs, item) })),

  onStep: (taskIndex, step) => set((state) => {
    const nextStep: ActiveStep = { task: taskIndex, step };
    if (state.mode !== 'fit') return { step: nextStep };
    const point = lossFromStep(step);
    if (!point) return { step: nextStep };
    return {
      step: nextStep,
      liveLoss: recordLoss(state.liveLoss, taskIndex, point, false),
    };
  }),

  onLoss: (taskIndex, point, exact) => set((state) => {
    if (state.mode !== 'fit') return {};
    const liveLoss = recordLoss(state.liveLoss, taskIndex, point, exact);
    return liveLoss === state.liveLoss ? {} : { liveLoss };
  }),

  beginStopping: () => set((state) => (
    state.phase === 'starting' || state.phase === 'running'
      ? { phase: 'stopping' }
      : {}
  )),

  beginReloading: (event, nowMs) => {
    const current = get();
    let lastCalcTime = current.lastCalcTime;
    let slowCalc = current.slowCalc;
    let autoCalc = current.autoCalc;
    if (current.beganAtMs != null) {
      const elapsedSeconds = Math.max(0, ((nowMs ?? nowTime()) - current.beganAtMs) / 1000);
      lastCalcTime = elapsedSeconds;
      slowCalc = elapsedSeconds > SLOW_CALC_THRESHOLD_SECONDS;
      if (slowCalc) autoCalc = false;
    }
    const terminal = finishedRunStatus(event);
    const failed = terminal === 'failed' || Boolean(event.error);
    const recoveredStep: ActiveStep | null = failed && event.stopAcknowledged && event.acceptedStep
      ? { task: (event.acceptedTask ?? 1) - 1, step: event.acceptedStep, accepted: true }
      : null;
    const reloadToken = current.reloadToken + 1;
    set({
      phase: 'reloading',
      terminalPhase: terminal,
      mode: null,
      activeJobId: null,
      beganAtMs: null,
      lastCalcTime,
      slowCalc,
      autoCalc,
      step: recoveredStep,
      reloadToken,
    });
    return { terminal, failed, recoveredStep, reloadToken };
  },

  completeReload: (token) => set((state) => {
    if (state.phase !== 'reloading') return {};
    if (token !== undefined && token !== state.reloadToken) return {};
    return {
      phase: state.terminalPhase ?? 'idle',
      runSeq: state.runSeq + 1,
    };
  }),

  failLaunch: () => set((state) => ({
    phase: 'failed',
    terminalPhase: 'failed',
    mode: null,
    activeJobId: null,
    beganAtMs: null,
    runSeq: state.runSeq + 1,
    reloadToken: state.reloadToken + 1,
  })),

  bumpRunSeq: () => set((state) => ({ runSeq: state.runSeq + 1 })),

  setAutoCalc: (value) => set((state) => ({
    autoCalc: value,
    slowCalc: value ? false : state.slowCalc,
  })),

  setTypingNumber: (value) => set({ typingNumber: value }),

  setSliderDragging: (value) => set({ sliderDragging: value }),
}));

export function createClientJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const timePart = Date.now().toString(16);
  const randPart = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
  return `job_${timePart}_${randPart}`;
}

export function matchesForegroundEvent(
  state: Pick<RunMachineState, 'phase' | 'activeJobId' | 'activeLabel'>,
  jobId?: string,
  label?: string,
  kind: 'started' | 'stream' | 'finished' = 'stream',
): boolean {
  if (state.activeJobId) {
    return !jobId || jobId === state.activeJobId;
  }
  if (!isRunActive(state.phase)) return false;
  if (kind === 'started') {
    if (state.phase !== 'starting') return false;
    return label === undefined || label === state.activeLabel;
  }
  if (kind === 'finished') {
    if (jobId && state.phase === 'starting') return false;
    return label === undefined || label === state.activeLabel;
  }
  if (jobId) return false;
  return true;
}

export function useRunView() {
  const phase = useRunMachine((s) => s.phase);
  const terminalPhase = useRunMachine((s) => s.terminalPhase);
  const step = useRunMachine((s) => s.step);
  const logs = useRunMachine((s) => s.logs);
  const liveLoss = useRunMachine((s) => s.liveLoss);
  const lastCalcTime = useRunMachine((s) => s.lastCalcTime);
  const slowCalc = useRunMachine((s) => s.slowCalc);
  const autoCalc = useRunMachine((s) => s.autoCalc);
  const runSeq = useRunMachine((s) => s.runSeq);
  const activeJobs = useRunMachine((s) => s.activeJobs);
  return { phase, terminalPhase, step, logs, liveLoss, lastCalcTime, slowCalc, autoCalc, runSeq, activeJobs };
}

export function resetRunMachineForTests(): void {
  useRunMachine.setState(initialState(0, 0, []));
}
