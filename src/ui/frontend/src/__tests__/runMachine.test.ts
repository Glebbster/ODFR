import { beforeEach, describe, expect, it } from 'vitest';
import type { Step } from '../api';
import {
  MAX_LOG_LINES,
  createClientJobId,
  isRunActive,
  isRunBusy,
  matchesForegroundEvent,
  resetRunMachineForTests,
  statusBarState,
  useRunMachine,
} from '../store/runMachine';

function makeStep(iteration: number, sseW: number, sseUnw = sseW * 1.1): Step {
  return {
    index: iteration,
    iteration,
    evaluations: iteration * 4,
    hExp: [3300, 3310],
    sExp: [0.1, -0.1],
    hMod: [3300, 3310],
    sModTotal: [0.09, -0.09],
    components: null,
    metadata: { sse_w: sseW, sse_unw: sseUnw },
  };
}

describe('runMachine finite state machine', () => {
  beforeEach(() => {
    resetRunMachineForTests();
  });

  it('transitions cleanly through saving -> idle -> starting -> running -> stopping -> reloading -> terminal', () => {
    const store = useRunMachine.getState;
    expect(store().phase).toBe('idle');
    expect(isRunBusy(store().phase)).toBe(false);
    expect(isRunActive(store().phase)).toBe(false);
    expect(store().runSeq).toBe(0);

    // Save cycle
    store().beginSaving();
    expect(store().phase).toBe('saving');
    expect(isRunBusy(store().phase)).toBe(true);
    expect(isRunActive(store().phase)).toBe(false);
    store().finishSaving(true);
    expect(store().phase).toBe('idle');
    expect(store().runSeq).toBe(1);

    // Failed save does not bump runSeq
    store().beginSaving();
    store().finishSaving(false);
    expect(store().phase).toBe('idle');
    expect(store().runSeq).toBe(1);

    // Launch fit
    expect(store().beginStarting('fit', 'run_01', 1000)).toBe(true);
    expect(store().phase).toBe('starting');
    expect(store().mode).toBe('fit');
    expect(store().activeLabel).toBe('run_01');
    expect(store().beganAtMs).toBeNull();
    expect(isRunActive(store().phase)).toBe(true);
    expect(isRunBusy(store().phase)).toBe(true);

    // Runner started
    store().onStarted(['ODFR5_serial.exe', 'namODFR.nam']);
    expect(store().phase).toBe('running');
    expect(store().logs).toEqual([{ line: 'ODFR5_serial.exe namODFR.nam', stream: '' }]);

    // Graceful stop requested
    store().beginStopping();
    expect(store().phase).toBe('stopping');
    expect(isRunActive(store().phase)).toBe(true);

    // Finish -> reloading -> stopped
    const reload = store().beginReloading({ status: 'stopped' });
    expect(reload).toMatchObject({ terminal: 'stopped', failed: false, recoveredStep: null });
    expect(reload.reloadToken).toBeGreaterThan(0);
    expect(store().phase).toBe('reloading');
    expect(store().terminalPhase).toBe('stopped');
    expect(store().mode).toBeNull();
    expect(isRunBusy(store().phase)).toBe(true);
    expect(isRunActive(store().phase)).toBe(false);
    expect(statusBarState(store().phase, store().terminalPhase)).toBe('stopped');

    store().completeReload(reload.reloadToken);
    expect(store().phase).toBe('stopped');
    expect(store().runSeq).toBe(2);
    expect(isRunBusy(store().phase)).toBe(false);

    // Start another run from terminal state and finish normally
    expect(store().beginStarting('calc', 'run_02', 2000)).toBe(true);
    store().onStarted();
    const okReload = store().beginReloading({ status: 'finished' }, 2400);
    expect(okReload.terminal).toBe('finished');
    expect(okReload.failed).toBe(false);
    store().completeReload();
    expect(store().phase).toBe('finished');
    expect(store().runSeq).toBe(3);

    // Failed run with stopAcknowledged + acceptedStep recovers accepted step
    const accepted = makeStep(12, 0.045);
    expect(store().beginStarting('fit', 'run_03')).toBe(true);
    store().onStarted();
    const failedReload = store().beginReloading({
      status: 'failed',
      error: 'solver aborted',
      stopAcknowledged: true,
      acceptedStep: accepted,
      acceptedTask: 2,
    });
    expect(failedReload.terminal).toBe('failed');
    expect(failedReload.failed).toBe(true);
    expect(failedReload.recoveredStep).toEqual({ task: 1, step: accepted, accepted: true });
    expect(store().step).toEqual({ task: 1, step: accepted, accepted: true });
    store().completeReload();
    expect(store().phase).toBe('failed');
    expect(store().runSeq).toBe(4);
  });

  it('rejects double-start attempts while starting, running, or stopping', () => {
    const store = useRunMachine.getState;
    expect(store().beginStarting('calc', 'first', 500)).toBe(true);
    store().onLog({ line: 'booting', stream: 'stdout' });

    // Rejected in starting
    expect(store().beginStarting('fit', 'second', 600)).toBe(false);
    expect(store().mode).toBe('calc');
    expect(store().activeLabel).toBe('first');
    expect(store().beganAtMs).toBe(500);
    expect(store().logs).toHaveLength(1);

    // Rejected in running (and beginSaving also ignored while active)
    store().onStarted(['odfr5']);
    expect(store().beginStarting('fit', 'third')).toBe(false);
    store().beginSaving();
    expect(store().phase).toBe('running');

    // Rejected in stopping
    store().beginStopping();
    expect(store().beginStarting('calc', 'fourth')).toBe(false);
    expect(store().phase).toBe('stopping');

    // Late onStarted does not regress stopping back to running
    store().onStarted(['late-cmd']);
    expect(store().phase).toBe('stopping');

    // Rejected in reloading AND stale reload token cannot clobber a new workspace or run
    const { reloadToken } = store().beginReloading({ status: 'finished' });
    expect(store().phase).toBe('reloading');
    expect(store().beginStarting('calc', 'during-reload')).toBe(false);
    expect(store().activeLabel).toBe('first');

    // Wrong token is ignored while reloading
    store().completeReload(reloadToken - 1);
    expect(store().phase).toBe('reloading');

    // Switching workspace invalidates in-flight reload token
    store().resetForWorkspace();
    expect(store().phase).toBe('idle');
    expect(store().beginStarting('calc', 'new-workspace')).toBe(true);
    store().completeReload(reloadToken);
    expect(store().phase).toBe('starting');
    expect(store().activeLabel).toBe('new-workspace');

    // Rejected while saving
    store().resetForWorkspace();
    store().beginSaving();
    expect(store().beginStarting('calc', 'during-save')).toBe(false);
    expect(store().phase).toBe('saving');
  });

  it('auto-pauses autoCalc when single calc exceeds 1.5s and clears slowCalc when re-enabled', () => {
    const store = useRunMachine.getState;
    store().setAutoCalc(true);
    expect(store().autoCalc).toBe(true);

    // Exactly 1.5s is NOT slow (> 1.5s threshold).
    expect(store().beginStarting('calc', '', 1000)).toBe(true);
    store().onStarted();
    store().beginReloading({ status: 'finished' }, 2500);
    expect(store().lastCalcTime).toBeCloseTo(1.5, 6);
    expect(store().slowCalc).toBe(false);
    expect(store().autoCalc).toBe(true);
    store().completeReload();

    // 1.6s exceeds 1.5s -> sets slowCalc and pauses autoCalc.
    expect(store().beginStarting('calc', '', 3000)).toBe(true);
    store().onStarted();
    store().beginReloading({ status: 'finished' }, 4600);
    expect(store().lastCalcTime).toBeCloseTo(1.6, 6);
    expect(store().slowCalc).toBe(true);
    expect(store().autoCalc).toBe(false);
    store().completeReload();

    // Re-enabling autoCalc clears slowCalc.
    store().setAutoCalc(true);
    expect(store().autoCalc).toBe(true);
    expect(store().slowCalc).toBe(false);
  });

  it('recovers cleanly from failLaunch before run:finished arrives', () => {
    const store = useRunMachine.getState;
    expect(store().beginStarting('calc', 'bad', 100)).toBe(true);
    expect(store().runSeq).toBe(0);

    store().failLaunch();
    expect(store().phase).toBe('failed');
    expect(store().mode).toBeNull();
    expect(store().beganAtMs).toBeNull();
    expect(store().runSeq).toBe(1);
    expect(isRunActive(store().phase)).toBe(false);

    // Subsequent launch succeeds after failure recovery.
    expect(store().beginStarting('fit', 'retry')).toBe(true);
    expect(store().phase).toBe('starting');
  });

  it('records liveLoss only in fit mode and ignores loss updates in calc mode', () => {
    const store = useRunMachine.getState;

    // Calc mode: step updates active step, but liveLoss remains empty.
    expect(store().beginStarting('calc', 'c1', 0)).toBe(true);
    store().onStarted();
    const calcStep = makeStep(0, 1.25);
    store().onStep(0, calcStep);
    store().onLoss(0, { iter: 0, sseW: 1.25 }, true);
    expect(store().step).toEqual({ task: 0, step: calcStep });
    expect(store().liveLoss).toEqual({});
    store().beginReloading({ status: 'finished' }, 100);
    store().completeReload();

    // Fit mode: both onStep (sampled) and onLoss (exact) record into liveLoss.
    expect(store().beginStarting('fit', 'f1')).toBe(true);
    store().onStarted();
    store().onStep(0, makeStep(1, 0.8, 0.9));
    expect(store().liveLoss[0]).toEqual({
      exact: false,
      points: [{ iter: 1, sseW: 0.8, sseUnw: 0.9, sampled: true }],
    });

    store().onLoss(0, { iter: 1, sseW: 0.75, sseUnw: 0.85 }, true);
    store().onLoss(0, { iter: 2, sseW: 0.5, sseUnw: 0.6 }, true);
    expect(store().liveLoss[0]).toEqual({
      exact: true,
      points: [
        { iter: 1, sseW: 0.75, sseUnw: 0.85 },
        { iter: 2, sseW: 0.5, sseUnw: 0.6 },
      ],
    });

    // Switching label clears step and liveLoss.
    store().clearLiveForLabel();
    expect(store().step).toBeNull();
    expect(store().liveLoss).toEqual({});
  });

  it('maps every RunPhase accurately in statusBarState', () => {
    expect(statusBarState('idle')).toBe('ready');
    expect(statusBarState('saving')).toBe('ready');
    expect(statusBarState('starting')).toBe('running');
    expect(statusBarState('running')).toBe('running');
    expect(statusBarState('stopping')).toBe('stopping');
    expect(statusBarState('reloading')).toBe('running');
    expect(statusBarState('reloading', null)).toBe('running');
    expect(statusBarState('reloading', 'finished')).toBe('finished');
    expect(statusBarState('reloading', 'stopped')).toBe('stopped');
    expect(statusBarState('reloading', 'terminated')).toBe('terminated');
    expect(statusBarState('reloading', 'failed')).toBe('failed');
    expect(statusBarState('finished')).toBe('finished');
    expect(statusBarState('stopped')).toBe('stopped');
    expect(statusBarState('terminated')).toBe('terminated');
    expect(statusBarState('failed')).toBe('failed');
  });

  it('caps logs at 5000 lines and resets workspace state while preserving runSeq', () => {
    const store = useRunMachine.getState;
    for (let i = 0; i < MAX_LOG_LINES + 5; i++) {
      store().onLog({ line: `line-${i}`, stream: 'stdout' });
    }
    expect(store().logs).toHaveLength(MAX_LOG_LINES);
    expect(store().logs[0].line).toBe('line-5');
    expect(store().logs[MAX_LOG_LINES - 1].line).toBe(`line-${MAX_LOG_LINES + 4}`);

    store().bumpRunSeq();
    store().bumpRunSeq();
    store().setAutoCalc(true);
    store().setTypingNumber(true);
    store().setSliderDragging(true);
    expect(store().runSeq).toBe(2);

    store().resetForWorkspace();
    expect(store().phase).toBe('idle');
    expect(store().logs).toEqual([]);
    expect(store().step).toBeNull();
    expect(store().liveLoss).toEqual({});
    expect(store().lastCalcTime).toBeNull();
    expect(store().slowCalc).toBe(false);
    expect(store().autoCalc).toBe(false);
    expect(store().typingNumber).toBe(false);
    expect(store().sliderDragging).toBe(false);
    expect(store().runSeq).toBe(2);
  });

  it('binds activeJobId and filters out unrelated background job events while keeping activeJobs list across workspace switches', () => {
    const store = useRunMachine.getState;
    expect(store().beginStarting('fit', 'job-a')).toBe(true);

    // Before jobId is bound: matching label accepted, different background label ignored
    expect(matchesForegroundEvent(store(), 'id-b', 'job-b', 'started')).toBe(false);
    expect(matchesForegroundEvent(store(), 'id-a', 'job-a', 'started')).toBe(true);
    store().onStarted(['ODFR5_serial.exe'], 'id-a');
    expect(store().activeJobId).toBe('id-a');
    expect(store().phase).toBe('running');

    // Bound jobId strictly filters stream and finished events
    expect(matchesForegroundEvent(store(), 'id-b', 'job-b', 'stream')).toBe(false);
    expect(matchesForegroundEvent(store(), 'id-b', 'job-b', 'finished')).toBe(false);
    expect(matchesForegroundEvent(store(), 'id-a', 'job-a', 'stream')).toBe(true);
    expect(matchesForegroundEvent(store(), 'id-a', 'job-a', 'finished')).toBe(true);

    // Active jobs list survives workspace switch
    store().setActiveJobs([
      { jobId: 'id-a', dir: 'C:/a', namPath: 'C:/a/namODFR.nam', label: 'job-a', mode: 'fit', ranks: 0, status: 'running', startedAt: '2026-12-07T00:00:00Z' },
      { jobId: 'id-b', dir: 'C:/b', namPath: 'C:/b/namODFR.nam', label: 'job-b', mode: 'calc', ranks: 0, status: 'preparing', startedAt: '2026-12-07T00:00:01Z' },
    ]);
    store().resetForWorkspace();
    expect(store().activeJobId).toBeNull();
    expect(store().activeJobs).toHaveLength(2);
  });

  it('pre-binds client jobId on beginStarting and rejects foreign same-label started and early tagged stream events (R4)', () => {
    const store = useRunMachine.getState;
    const ownId = createClientJobId();
    const otherId = createClientJobId();
    expect(ownId).toMatch(/^[a-z0-9_-]{8,64}$/);
    expect(ownId).not.toBe(otherId);

    // Pre-bound jobId rejects foreign started/stream/finished even when label is identical
    expect(store().beginStarting('calc', 'shared-label', 1000, ownId)).toBe(true);
    expect(store().activeJobId).toBe(ownId);
    expect(matchesForegroundEvent(store(), 'foreign-workspace-job', 'shared-label', 'started')).toBe(false);
    expect(matchesForegroundEvent(store(), 'foreign-workspace-job', 'shared-label', 'stream')).toBe(false);
    expect(matchesForegroundEvent(store(), 'foreign-workspace-job', 'shared-label', 'finished')).toBe(false);
    expect(matchesForegroundEvent(store(), ownId, 'shared-label', 'started')).toBe(true);
    expect(matchesForegroundEvent(store(), ownId, 'shared-label', 'stream')).toBe(true);

    // Even in legacy starting without pre-bound jobId, tagged stream/finished events from unrelated jobs are rejected
    resetRunMachineForTests();
    expect(store().beginStarting('calc', 'shared-label')).toBe(true);
    expect(store().activeJobId).toBeNull();
    expect(matchesForegroundEvent(store(), 'unrelated-job', undefined, 'stream')).toBe(false);
    expect(matchesForegroundEvent(store(), 'unrelated-job', 'shared-label', 'finished')).toBe(false);
    expect(matchesForegroundEvent(store(), undefined, undefined, 'stream')).toBe(true);
  });
});
