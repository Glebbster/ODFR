import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkDraftFiles } from '../hooks/useWorkspaceFiles';
import type { Snapshot } from '../api';
import { localPath, WorkspaceTab } from '../components/WorkspaceTab';
import { texts } from '../i18n';

/**
 * When the user opens a folder whose namODFR.nam originally maps
 *   parIn=res.par, parOut=replay.par, specOut=replay.dat
 * and manually edits or re-picks existing files in the folder
 *   parIn=replay.par, parOut=res.par, specOut=res.dat
 * BEFORE clicking "Сохранить", WorkspaceTab must not mark those existing
 * files as "Отсутствует" / "Ожидает расчёта" just because data.files still
 * holds the pre-edit NAM paths.
 */
describe('WorkspaceTab manual file reselection status', () => {
  function fixture() {
    const dir = 'C:\\data\\two sites\\20%\\best\\run';
    const snapshot: Snapshot = {
      dir,
      namFiles: ['namODFR.nam'],
      nam: {
        path: `${dir}\\namODFR.nam`,
        tasks: [{
          index: 1,
          odfIn: 'ODF.par',
          odfOut: 'ODFres.par',
          spectra: [{
            // User manually reselected existing files in the draft (not yet saved):
            parIn: 'replay.par',
            parOut: 'res.par',
            specIn: '../spectra/sample.esr',
            specOut: 'res.dat',
            odfType: 0,
          }],
        }],
      },
      // Stale snapshot files list from before the draft edit (original NAM pointed to res.par -> replay.par -> replay.dat):
      files: [
        { role: 'odfIn', path: 'ODF.par', exists: true, task: 1, spectrum: 0 },
        { role: 'odfOut', path: 'ODFres.par', exists: true, task: 1, spectrum: 0 },
        { role: 'parIn', path: 'res.par', exists: true, task: 1, spectrum: 1 },
        { role: 'parOut', path: 'replay.par', exists: true, task: 1, spectrum: 1 },
        { role: 'specIn', path: '../spectra/sample.esr', exists: true, task: 1, spectrum: 1 },
        { role: 'specOut', path: 'replay.dat', exists: true, task: 1, spectrum: 1 },
        { role: 'weight', path: 'weight', exists: true, task: 1, spectrum: 1 },
      ],
      scan: null,
      labels: [],
      tasks: [],
      revision: 'rev-1',
      issues: [],
    };

    return snapshot;
  }

  function render(snapshot: Snapshot) {
    const html = renderToStaticMarkup(createElement(WorkspaceTab, {
      data: snapshot,
      recent: [],
      t: texts.ru,
      language: 'ru',
      theme: 'light',
      busy: false,
      selection: { task: 0, spectrum: 0 },
      beforePrep: async () => true,
      beforeBuilder: async () => true,
      onSaved: () => {},
      onNamBuilt: () => {},
      onError: () => {},
      createBlank: () => {},
      openSynthesis: () => {},
      generateStarter: () => {},
      onOpen: () => {},
      pickDirectory: () => {},
      pickFile: async () => '',
      edit: () => {},
      rescan: () => {},
      onModel: () => {},
    }));

    const rowStatus = (label: string) => {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`<th[^>]*>${escaped}</th>.*?<span class="file-status" data-status="([^"]+)">`, 's');
      const m = html.match(re);
      return m ? m[1] : null;
    };

    return { html, rowStatus };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('checks the actual unsaved NAM through Wails before Save, and supersedes a late result', async () => {
    vi.useFakeTimers();
    const snapshot = fixture();
    const rows = snapshot.files!.map(row => {
      const sp = snapshot.nam!.tasks[0].spectra[0];
      return ['parIn', 'parOut', 'specOut'].includes(row.role)
        ? { ...row, path: sp[row.role as 'parIn'|'parOut'|'specOut'] } : row;
    });
    let resolve!: (value: typeof rows) => void;
    const slow = new Promise<typeof rows>(r => { resolve = r; });
    const check = vi.fn().mockReturnValueOnce(slow).mockResolvedValue(rows);
    vi.stubGlobal('window', { go: { main: { App: { CheckWorkspaceFiles: check } } } });
    const apply = vi.fn(), report = vi.fn();
    const stop = checkDraftFiles(snapshot, apply, report);
    await vi.advanceTimersByTimeAsync(120);
    expect(check).toHaveBeenCalledWith(snapshot.dir, snapshot.nam);
    stop!();
    checkDraftFiles(snapshot, apply, report);
    await vi.advanceTimersByTimeAsync(120);
    resolve([]);
    await slow;
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ snapshot, files: rows });
    expect(report).not.toHaveBeenCalled();
    const { rowStatus } = render({ ...snapshot, files: apply.mock.calls[0][0].files });
    for (const role of ['odfIn','odfOut','specIn','parIn','parOut','specOut'] as const) {
      expect(rowStatus(texts.ru[role])).toBe('found');
    }
    expect(snapshot.files![2].path).toBe('res.par');
  });

  it('keeps the previous file list on a backend error and cancels pending requests', async () => {
    vi.useFakeTimers();
    const snapshot = fixture();
    const check = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('window', { go: { main: { App: { CheckWorkspaceFiles: check } } } });
    const apply = vi.fn(), report = vi.fn();
    checkDraftFiles(snapshot, apply, report)!();
    checkDraftFiles(snapshot, apply, report);
    await vi.advanceTimersByTimeAsync(121);
    expect(check).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledWith({ snapshot, files: snapshot.files });
  });

  it('does not edit shared NAM or offer to fill outputs in a managed model', () => {
    const snapshot = fixture();
    snapshot.nam!.tasks[0].odfOut = '';
    expect(render(snapshot).html).toContain(texts.ru.fillOutputs);
    snapshot.activeManaged = true;
    expect(render(snapshot).html).not.toContain(texts.ru.fillOutputs);
    expect(checkDraftFiles(snapshot, vi.fn(), vi.fn())).toBeUndefined();
  });
});

it('keeps picked UNC paths relative even if server and share case differs', () => {
  expect(localPath('\\\\Server\\Share\\job', '\\\\server\\share\\JOB\\replay.par')).toBe('replay.par');
  expect(localPath('/tmp/job', '/tmp/JOB/replay.par')).toBe('/tmp/JOB/replay.par');
});
