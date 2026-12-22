import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActiveJobsPill } from '../components/ActiveJobsPill';
import { WorkspaceBanners } from '../components/WorkspaceBanners';
import { texts } from '../i18n';
import { uiStrings } from '../i18n/uiStrings';

describe('Wave 5 UI components: WorkspaceBanners and ActiveJobsPill', () => {
  it('renders external change banner with concise file list truncation and reload/dismiss actions', () => {
    const html = renderToStaticMarkup(createElement(WorkspaceBanners, {
      formattedError: null,
      onErrorAction: () => {},
      onClearError: () => {},
      pendingDraft: null,
      onRestoreDraft: () => {},
      onDiscardDraft: () => {},
      externalChange: {
        changed: true,
        currentRevision: 'watch-2',
        changedFiles: ['start.par', 'weight', 'hgo-040.esr', 'ODF.par', 'namODFR.nam'],
      },
      onReloadExternal: () => {},
      onDismissExternal: () => {},
      t: texts.ru,
      u: uiStrings.ru,
    }));

    expect(html).toContain('data-testid="external-change-banner"');
    expect(html).toContain('Файлы в папке изменены снаружи');
    expect(html).toContain('start.par, weight, hgo-040.esr (+2 ещё)');
    expect(html).toContain('data-testid="external-reload-btn"');
    expect(html).toContain('Перечитать');
    expect(html).toContain('data-testid="external-dismiss-btn"');
  });

  it('hides ActiveJobsPill when idle and renders compact job count when active jobs exist', () => {
    const emptyHtml = renderToStaticMarkup(createElement(ActiveJobsPill, {
      jobs: [],
      onStopJob: () => {},
      t: texts.ru,
      u: uiStrings.ru,
    }));
    expect(emptyHtml).toBe('');

    const activeHtml = renderToStaticMarkup(createElement(ActiveJobsPill, {
      jobs: [
        { jobId: 'j1', dir: 'C:/calc/py40', namPath: 'C:/calc/py40/namODFR.nam', label: 'start-1', mode: 'calc', ranks: 0, status: 'running', startedAt: '2026-12-07T00:00:00Z' },
        { jobId: 'j2', dir: 'C:/calc/lc-fl', namPath: 'C:/calc/lc-fl/namODFR.nam', label: 'start-2', mode: 'fit', ranks: 0, status: 'preparing', startedAt: '2026-12-07T00:00:01Z' },
      ],
      onStopJob: () => {},
      t: texts.ru,
      u: uiStrings.ru,
    }));
    expect(activeHtml).toContain('data-testid="active-jobs-btn"');
    expect(activeHtml).toContain('Задачи: 2');
  });
});
