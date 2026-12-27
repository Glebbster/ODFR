import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');

const url = process.env.ODFR_UI_TEST_URL;
const artifacts = process.env.ODFR_UI_TEST_SCREENSHOTS;
const fixtures = process.env.ODFR_UI_TEST_FIXTURES;
const browserPath = process.env.ODFR_UI_TEST_BROWSER;

function parseDisplayNumber(raw) {
  const cleaned = String(raw ?? '')
    .replace(/\u2212/g, '-')
    .replace(/\s+/g, '')
    .replace(',', '.')
    .replace(/[*×·xX]10\^([+-]?\d+)$/, 'e$1')
    .replace(/^([+-]?)10\^([+-]?\d+)$/, '$11e$2');
  const val = Number(cleaned);
  assert.ok(Number.isFinite(val), `Could not parse displayed metric "${raw}"`);
  return val;
}

function assertCloseRel(actual, expected, relTol, label) {
  const scale = Math.max(Math.abs(expected), 1e-12);
  const relErr = Math.abs(actual - expected) / scale;
  assert.ok(
    relErr <= relTol,
    `${label}: displayed=${actual} vs raw ODFR=${expected} (relErr=${relErr.toExponential(3)} > ${relTol})`,
  );
}

/**
 * Parse raw ODFR5 .dat header lines directly from disk (ground truth from Fortran solver):
 *   C SSE_W=  13.674177     SSE_UNW=  3.3458789     RED_W= ...
 *   C Spectrum=  1 NPTS=   1024 SSE_W_SP=  13.674177     SSE_UNW_SP=  3.3458789
 */
async function parseRawDatMetrics(filePath) {
  const text = await fs.readFile(filePath, 'utf8');
  const header = text.split(/\r?\n/).slice(0, 20).join('\n');
  const readTag = (name) => {
    const match = header.match(new RegExp(`\\b${name}\\s*=\\s*([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eEdD][+-]?\\d+)?)`, 'i'));
    return match ? Number(match[1].replace(/[dD]/, 'e')) : undefined;
  };
  const sseW = readTag('SSE_W');
  const sseUnw = readTag('SSE_UNW');
  const sseWSp = readTag('SSE_W_SP');
  const sseUnwSp = readTag('SSE_UNW_SP');
  assert.ok(Number.isFinite(sseW), `Missing SSE_W in raw ODFR output ${filePath}`);
  assert.ok(Number.isFinite(sseUnw), `Missing SSE_UNW in raw ODFR output ${filePath}`);
  return { sseW, sseUnw, sseWSp, sseUnwSp };
}

async function resolveStartDatPath(workDir, labeledSpecOut, label) {
  const candidates = [];
  const fullOut = path.join(workDir, labeledSpecOut);
  const ext = path.extname(fullOut);
  const base = ext ? fullOut.slice(0, -ext.length) : fullOut;
  candidates.push(`${base}_start${ext}`);
  if (label) {
    candidates.push(path.join(workDir, `${label}_start${ext || '.dat'}`));
  }
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error(`Could not locate start .dat output; checked: ${candidates.join(', ')}`);
}

/**
 * Read the REAL rendered ECharts state directly from the live chart instance in DOM:
 * rendered series IDs/names/point counts, dataZoom [start, end], and visible field range.
 */
async function inspectRenderedChart(page, chartElement = page.locator('.spectrum-panel .chart')) {
  return chartElement.evaluate(async (element) => {
    const moduleUrl = performance.getEntriesByType('resource').find(({ name }) =>
      name.includes('/echarts_core.js?'))?.name;
    if (!moduleUrl) throw new Error('ECharts core module not found in resource entries');
    const { getInstanceByDom } = await import(moduleUrl);
    const chart = getInstanceByDom(element);
    if (!chart) throw new Error('No ECharts instance mounted on .spectrum-panel .chart');
    const opt = chart.getOption();
    const series = (opt.series ?? []).filter(Boolean).map((s) => ({
      id: s.id ?? '',
      name: s.name ?? '',
      lineType: s.lineStyle?.type,
      points: Array.isArray(s.data) ? s.data.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).length : 0,
    }));
    const dz = Array.isArray(opt.dataZoom) && opt.dataZoom[0] ? opt.dataZoom[0] : {};
    const rect = element.getBoundingClientRect();
    // Query visible x-axis range from left/right grid edges
    const leftField = chart.convertFromPixel({ xAxisIndex: 0 }, 80);
    const rightField = chart.convertFromPixel({ xAxisIndex: 0 }, Math.max(120, rect.width - 26));
    return {
      series,
      zoomStart: typeof dz.start === 'number' ? dz.start : 0,
      zoomEnd: typeof dz.end === 'number' ? dz.end : 100,
      minField: Math.min(leftField, rightField),
      maxField: Math.max(leftField, rightField),
    };
  });
}

async function readMetricStrip(page) {
  return page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('.metric-strip > div'));
    const map = {};
    for (const el of items) {
      const valueEl = el.querySelector('strong');
      const value = valueEl?.textContent?.trim() ?? '';
      const label = (el.textContent ?? '').replace(value, '').trim();
      map[label] = value;
    }
    return map;
  });
}

async function zoomChartWithWheel(page) {
  const plot = page.locator('.spectrum-panel .chart');
  const box = await plot.boundingBox();
  assert.ok(box && box.width > 200 && box.height > 150, 'Spectrum chart must have visible dimensions');
  await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.45);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -180);
    await page.waitForTimeout(80);
  }
  let state = await inspectRenderedChart(page);
  for (let attempt = 0; attempt < 20 && (state.zoomEnd - state.zoomStart) >= 75; attempt++) {
    await page.mouse.wheel(0, -180);
    await page.waitForTimeout(80);
    state = await inspectRenderedChart(page);
  }
  assert.ok(
    (state.zoomEnd - state.zoomStart) < 75,
    `Expected mousewheel zoom to narrow field span below 75%, got [${state.zoomStart}, ${state.zoomEnd}]`,
  );
  return state;
}

/**
 * Prepare a fast-converging copy of py40 that preserves all 4 real HGO sites,
 * real hgo-040.esr, real weight file, and ODF.par, while leaving only Site 1
 * Shift and Content varying so NL2SOL fit completes reliably in a few seconds.
 */
async function prepareFastFitPy40(dstDir) {
  await fs.cp(path.join(fixtures, 'py40'), dstDir, { recursive: true });
  const parPath = path.join(dstDir, 'start.par');
  const lines = (await fs.readFile(parPath, 'utf8')).split(/\r?\n/);
  // Keep line 2 (NPRM=2, NSITE=4) consistent and keep only Site 1 Shift & Content varying.
  // Replace non-zero variation flags in parameter lines (lines starting after "flag") except first Shift/phase/content row.
  let inParams = false;
  let seenFirstShift = false;
  const updated = lines.map((line, idx) => {
    if (idx === 1) {
      return line.replace(/^\s*\d+(\s+4\b)/, ' 2$1');
    }
    if (/^\s*flag\s*$/i.test(line)) {
      inParams = true;
      return line;
    }
    if (!inParams) return line;
    if (/Shift,\s*phase,\s*content/i.test(line) && !seenFirstShift) {
      seenFirstShift = true;
      // Preserve real values of Shift, phase, content; set flags to 1, 0, 1
      const m = line.match(/^(\s*\S+\s+)\d+(\s+\S+\s+)\d+(\s+\S+\s+)\d+(.*)$/);
      if (m) return `${m[1]}1${m[2]}0${m[3]}1${m[4]}`;
    }
    // Zero out all other flag=1/2/3/4/5/6 on value-flag pairs while keeping values and site header intact
    if (/(?:gib0|Lorentz width|g-values|A-values|magnetic tilt|diffusion tensor|diffusion tilt|\[pml|jumps|potentials|angles|librations|Shift,\s*phase,\s*content)/i.test(line)) {
      const commentIdx = line.search(/\s+(?:Shift,|gib0|Lorentz|g-values|A-values|magnetic|diffusion|\[pml|jumps|potentials|angles|librations)/i);
      if (commentIdx > 0) {
        const body = line.slice(0, commentIdx);
        const tail = line.slice(commentIdx);
        const tokens = body.trim().split(/\s+/);
        if (tokens.length >= 6 && tokens.length % 2 === 0) {
          for (let i = 1; i < tokens.length; i += 2) {
            if (/^\d+$/.test(tokens[i]) && tokens[i] !== '0') {
              tokens[i] = '0';
            }
          }
          return '  ' + tokens.join('  ') + tail;
        }
      }
    }
    return line;
  });
  await fs.writeFile(parPath, updated.join('\n'), 'utf8');
}

async function confirmModifyCurrent(page) {
  const dlg = page.getByTestId('modeling-target-dialog');
  await dlg.waitFor({ timeout: 5_000 });
  await page.getByTestId('modeling-modify-current').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="modeling-target-dialog"]'));
}

async function ensureRu(page) {
  const lang = await page.evaluate(() => document.documentElement.lang || 'ru');
  if (lang === 'ru') return;
  await page.getByTestId('open-settings-btn').click();
  await page.locator('.settings-dialog').waitFor();
  await page.getByTestId('settings-lang-ru').click();
  await page.locator('.settings-dialog footer button.primary').click();
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
}

async function setupBrowser(t, width = 1360, height = 860) {
  assert.ok(url && artifacts && fixtures, 'Set ODFR_UI_TEST_URL, ODFR_UI_TEST_SCREENSHOTS, ODFR_UI_TEST_FIXTURES');
  await fs.mkdir(artifacts, { recursive: true });
  const browser = await chromium.launch(
    browserPath ? { executablePath: browserPath, headless: true } : { channel: 'msedge', headless: true },
  );
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  let complete = false;
  t.after(async () => {
    try {
      if (!complete) {
        await page.screenshot({ path: path.join(artifacts, `invariant-failure-${Date.now()}.png`) });
      }
    } finally {
      await browser.close();
    }
  });
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(25_000);

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await page.evaluate(() => {
    const api = window.go.main.App;
    const origCalc = api.RunSingleCalc;
    const origFit = api.RunFit;
    const origCompare = api.CompareRuns;
    window.uxInv = { finished: [], calcCalls: 0, fitCalls: 0, compareCalls: 0 };
    api.RunSingleCalc = (req) => { window.uxInv.calcCalls++; return origCalc(req); };
    api.RunFit = (req) => { window.uxInv.fitCalls++; return origFit(req); };
    if (typeof origCompare === 'function') {
      api.CompareRuns = (req) => { window.uxInv.compareCalls++; return origCompare(req); };
    }
    window.runtime.EventsOnMultiple('run:finished', (ev) => window.uxInv.finished.push(ev), -1);
  });

  async function setTheme(mode) {
    const current = await page.evaluate(() => document.documentElement.dataset.theme || 'light');
    if (current !== mode) {
      await page.getByTestId('open-settings-btn').click();
      await page.locator('.settings-dialog').waitFor();
      await page.getByTestId(`settings-theme-${mode}`).click();
      await page.locator('.settings-dialog footer button.primary').click();
      await page.waitForFunction((expected) => (document.documentElement.dataset.theme || 'light') === expected, mode);
    }
  }

  async function assertNoHorizontalOverflow() {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, `Horizontal overflow detected: ${overflow}px`);
  }

  async function openFolder(dir, goModel = true) {
    await page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
    const input = page.locator('.path-input');
    await input.fill(dir);
    await input.press('Enter');
    await page.waitForFunction((expected) => document.querySelector('.status-bar .status-file')?.title === expected, dir);
    if (goModel) {
      await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
      await page.locator('.spectrum-panel').waitFor();
    }
  }

  async function waitFinished(expectedCount) {
    await page.waitForFunction((count) => window.uxInv.finished.length >= count, expectedCount, { timeout: 120_000 });
    const ev = await page.evaluate((idx) => window.uxInv.finished[idx], expectedCount - 1);
    assert.equal(ev.status, 'complete', `Expected completed solver run, got ${JSON.stringify(ev)}`);
    assert.equal(ev.exitCode, 0, `Expected exitCode=0, got ${JSON.stringify(ev)}`);
    await page.waitForFunction(() => !document.querySelector('.status-dot[data-state="running"], .status-dot[data-state="stopping"]'));
    await page.waitForTimeout(450);
    return ev;
  }

  return { page, errors, setTheme, assertNoHorizontalOverflow, openFolder, waitFinished, done: () => { complete = true; } };
}

test('Invariant 1 (py40, 4 sites): Site 2 checkbox, rendered ECharts line, zoom range, and raw ODFR Loss survive Calc, Slider Auto-Calc, and Fit', { timeout: 240_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-py40-'));
  await prepareFastFitPy40(workDir);
  await openFolder(workDir);

  // Use a fresh run label so start & finish .dat files come strictly from this test's real solver runs
  const runLabel = 'inv-py40';
  const labelInput = page.locator('#run-label');
  await labelInput.fill(runLabel);
  await labelInput.press('Enter');
  await page.waitForTimeout(250);

  const labeledNam = await page.evaluate(
    ({ dir, label }) => window.go.main.App.ApplyRunLabel(dir, 'namODFR.nam', label),
    { dir: workDir, label: runLabel },
  );
  const labeledSpecOut = labeledNam.tasks[0].spectra[0].specOut;
  const finishDatFile = path.join(workDir, labeledSpecOut);

  // Initial calc to materialize start + 4 start site component curves
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(1);
  const startDatFile = await resolveStartDatPath(workDir, labeledSpecOut, runLabel);

  // Enable "Начало · Сайт 2" (false -> true), disable "Начало" (true -> false), and zoom the chart
  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const startSite2 = page.locator('.component-options label.curve-toggle[data-curve-id="start:1"] input[type="checkbox"]');
  const startTotalToggle = page.locator('.legend .curve-options label.curve-toggle[data-curve-id="start"] input[type="checkbox"]');
  await startSite2.check();
  await startTotalToggle.uncheck();
  await page.waitForTimeout(200);

  const baselineChart = await zoomChartWithWheel(page);
  const assertPlotInvariants = async (stageLabel) => {
    assert.equal(await startSite2.isChecked(), true, `[${stageLabel}] Checkbox "Начало · Сайт 2" must stay checked`);
    assert.equal(await startTotalToggle.isChecked(), false, `[${stageLabel}] Checkbox "Начало" must stay unchecked`);

    const state = await inspectRenderedChart(page);
    const site2Series = state.series.find((s) => s.id === '0.start:1');
    assert.ok(
      site2Series && site2Series.points >= 200,
      `[${stageLabel}] ECharts must actually render series "0.start:1" (Начало · Сайт 2), got: ${JSON.stringify(state.series)}`,
    );
    assert.equal(
      state.series.some((s) => s.id === '0.start'),
      false,
      `[${stageLabel}] ECharts must NOT render unchecked "0.start", got: ${JSON.stringify(state.series)}`,
    );
    assert.ok(
      (state.zoomEnd - state.zoomStart) < 75,
      `[${stageLabel}] ECharts zoom must NOT reset to full span, got [${state.zoomStart}, ${state.zoomEnd}]`,
    );
    assert.ok(
      Math.abs(state.zoomStart - baselineChart.zoomStart) < 2 && Math.abs(state.zoomEnd - baselineChart.zoomEnd) < 2,
      `[${stageLabel}] Zoom percentage drifted: [${state.zoomStart}, ${state.zoomEnd}] vs [${baselineChart.zoomStart}, ${baselineChart.zoomEnd}]`,
    );
    assert.ok(
      Math.abs(state.minField - baselineChart.minField) < 2.5 && Math.abs(state.maxField - baselineChart.maxField) < 2.5,
      `[${stageLabel}] Visible field range drifted: [${state.minField.toFixed(2)}, ${state.maxField.toFixed(2)}] vs [${baselineChart.minField.toFixed(2)}, ${baselineChart.maxField.toFixed(2)}]`,
    );
  };

  await assertPlotInvariants('baseline zoomed');

  // Verify raw ODFR Loss match after initial calc
  const rawAfterCalc1 = await parseRawDatMetrics(startDatFile);
  const stripAfterCalc1 = await readMetricStrip(page);
  assertCloseRel(parseDisplayNumber(stripAfterCalc1['Loss weighted']), rawAfterCalc1.sseW, 1e-3, 'py40 calc1 Loss weighted');
  assertCloseRel(parseDisplayNumber(stripAfterCalc1['Loss']), rawAfterCalc1.sseUnw, 1e-3, 'py40 calc1 Loss');

  // Action A: Manual "Рассчитать"
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(2);
  await assertPlotInvariants('after manual Рассчитать');

  // Action B: Contextual .par slider drag on Dx + "Авторасчёт"
  await page.getByTestId('par-slider-toggle').click();
  await page.getByTestId('par-slider-bar').waitFor();
  const dxInput = page.locator('[data-parameter-path="pars.0.sites.0.d.0.value"] input');
  const origDx = Number(await dxInput.getAttribute('data-raw-value'));
  await dxInput.focus();
  const sliderRange = page.getByTestId('par-slider-range');
  await sliderRange.waitFor();

  const autoBox = page.locator('.auto-calc input[type="checkbox"]');
  await autoBox.click();
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => document.querySelector('.auto-calc input[type="checkbox"]')?.checked === true);

  const box = await sliderRange.boundingBox();
  assert.ok(box && box.width > 80, 'Slider range must have usable width');
  const callsBeforeDrag = await page.evaluate(() => window.uxInv.calcCalls);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  for (const frac of [0.62, 0.72, 0.82]) {
    await page.mouse.move(box.x + box.width * frac, box.y + box.height / 2, { steps: 3 });
    await page.waitForTimeout(180);
  }
  await page.mouse.up();
  await waitFinished(3);
  assert.equal(await page.evaluate(() => window.uxInv.calcCalls), callsBeforeDrag + 1, 'Auto-Calc must fire once after slider release');
  await assertPlotInvariants('after slider + Авторасчёт');

  const rawAfterSlider = await parseRawDatMetrics(startDatFile);
  const stripAfterSlider = await readMetricStrip(page);
  assertCloseRel(parseDisplayNumber(stripAfterSlider['Loss weighted']), rawAfterSlider.sseW, 1e-3, 'py40 slider Auto-Calc Loss weighted');

  // Verify single Ctrl+Z restores exact original Dx (no broken Undo after Auto-Calc)
  await autoBox.uncheck();
  await page.locator('.panel-title h2').first().click();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(
    (expected) => Math.abs(Number(document.querySelector('[data-parameter-path="pars.0.sites.0.d.0.value"] input')?.getAttribute('data-raw-value')) - expected) <= Math.abs(expected) * 1e-6,
    origDx,
  );
  await page.locator('.edit-tools button', { hasText: 'Сохранить' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled === true);

  // Action C: Real NL2SOL "Подогнать" on 4-site py40
  await page.getByRole('button', { name: 'Подогнать', exact: true }).click();
  await waitFinished(4);
  await assertPlotInvariants('after Подогнать');

  const rawAfterFit = await parseRawDatMetrics(finishDatFile);
  const stripAfterFit = await readMetricStrip(page);
  assertCloseRel(parseDisplayNumber(stripAfterFit['Loss weighted']), rawAfterFit.sseW, 1e-3, 'py40 fit finish Loss weighted');
  assertCloseRel(parseDisplayNumber(stripAfterFit['Loss']), rawAfterFit.sseUnw, 1e-3, 'py40 fit finish Loss');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 2 (lc-fl, 14-spectrum series): Site 2 checkbox, rendered ECharts line, and zoom range survive Calc', { timeout: 180_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-lcfl-view-'));
  await fs.cp(path.join(fixtures, 'lc-fl'), workDir, { recursive: true });
  await openFolder(workDir);

  const labelInput = page.locator('#run-label');
  await labelInput.fill('series-view');
  await labelInput.press('Enter');
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(1);

  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const startSite2 = page.locator('.component-options label.curve-toggle[data-curve-id="start:1"] input[type="checkbox"]');
  await startSite2.check();
  await page.waitForTimeout(200);
  const baselineZoom = await zoomChartWithWheel(page);

  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(2);

  assert.equal(await startSite2.isChecked(), true, '[lc-fl] Checkbox "Начало · Сайт 2" must stay checked after Рассчитать');
  const afterCalcChart = await inspectRenderedChart(page);
  const site2Line = afterCalcChart.series.find((s) => s.id === '0.start:1');
  assert.ok(site2Line && site2Line.points >= 200, `[lc-fl] ECharts must keep rendering "0.start:1", got ${JSON.stringify(afterCalcChart.series)}`);
  assert.ok(
    Math.abs(afterCalcChart.zoomStart - baselineZoom.zoomStart) < 2 && Math.abs(afterCalcChart.zoomEnd - baselineZoom.zoomEnd) < 2,
    `[lc-fl] Zoom drifted after Рассчитать: [${afterCalcChart.zoomStart}, ${afterCalcChart.zoomEnd}] vs [${baselineZoom.zoomStart}, ${baselineZoom.zoomEnd}]`,
  );

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 3 (lc-fl, 14-spectrum series): Run A vs Run B global Loss weighted matches raw ODFR (not per-spectrum SSE_W_SP)', { timeout: 240_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-lcfl-cmp-'));
  await fs.cp(path.join(fixtures, 'lc-fl'), workDir, { recursive: true });
  await openFolder(workDir);

  // Run A on 14-spectrum series
  const labelInput = page.locator('#run-label');
  await labelInput.fill('series-A');
  await labelInput.press('Enter');
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(1);

  // Modify Shift on site 1, save, and run series-B
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.fill(String((origShift + 2.5).toFixed(4)));
  await shiftInput.press('Enter');
  await page.getByTestId('save-btn').click();
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-btn"] .activity-dot'));

  await labelInput.fill('series-B');
  await labelInput.press('Enter');
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(2);

  // Ground-truth raw ODFR outputs on disk for spectrum 1 of series-A and series-B
  const rawA = await parseRawDatMetrics(path.join(workDir, 'outputs', 'series-A', '000_start.dat'));
  const rawB = await parseRawDatMetrics(path.join(workDir, 'outputs', 'series-B', '000_start.dat'));
  assert.ok(Number.isFinite(rawA.sseWSp) && Number.isFinite(rawB.sseWSp), 'lc-fl .dat outputs must include SSE_W_SP');
  assert.ok(rawA.sseW > rawA.sseWSp * 2, `Expected 14-spectrum global SSE_W (${rawA.sseW}) >> single-spectrum SSE_W_SP (${rawA.sseWSp})`);
  assert.ok(rawB.sseW > rawB.sseWSp * 2, `Expected 14-spectrum global SSE_W (${rawB.sseW}) >> single-spectrum SSE_W_SP (${rawB.sseWSp})`);

  // Open Расчёты, select series-A, compare against series-B
  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  await page.locator('.run-table').waitFor();
  await page.locator('.run-table button.fit-row-target', { hasText: 'series-A' }).click();
  await page.waitForFunction(() => document.querySelector('#run-label')?.value === 'series-A');
  await page.waitForTimeout(250);

  // Metric strip on spectrum 1 must show series scope, unified format, and match global & per-spectrum raw ODFR values
  const headerMetrics = await page.evaluate(() => {
    const primaryEl = document.querySelector('[data-testid="metric-loss-weighted"]');
    const primaryVal = primaryEl?.querySelector('strong')?.textContent?.trim() ?? '';
    const primaryLabel = (primaryEl?.textContent ?? '').replace(primaryVal, '').trim();
    const spEl = document.querySelector('[data-testid="metric-spectrum-loss"]');
    const spVal = spEl?.querySelector('strong')?.textContent?.trim() ?? '';
    const spLabel = (spEl?.textContent ?? '').replace(spVal, '').trim();
    return { primaryLabel, primaryVal, spLabel, spVal };
  });
  assert.ok(headerMetrics.primaryLabel.includes('серия (14)'), `Header Loss weighted must show series scope, got: "${headerMetrics.primaryLabel}"`);
  assertCloseRel(parseDisplayNumber(headerMetrics.primaryVal), rawA.sseW, 1e-3, 'lc-fl series-A header Loss weighted');
  assert.ok(headerMetrics.spLabel.includes('спектр 1/14'), `Header should show per-spectrum scope 1/14, got: "${headerMetrics.spLabel}"`);
  assertCloseRel(parseDisplayNumber(headerMetrics.spVal), rawA.sseWSp, 1e-3, 'lc-fl series-A header spectrum Loss weighted');

  await page.getByTestId('run-compare-series-B').click();
  await page.getByTestId('run-compare-card').waitFor();
  // Wait for async Go CompareRuns + compareView to settle
  await page.waitForFunction(() => {
    const legendHasCompare = Boolean(document.querySelector('[data-testid="clear-compare-legend"]'))
      || Boolean(document.querySelector('.legend .curve-options')?.textContent?.includes('series-B'));
    const card = document.querySelector('[data-testid="run-compare-card"]');
    const primaryB = card?.querySelector('table tbody tr td:nth-of-type(2)')?.textContent?.trim();
    return legendHasCompare && primaryB && primaryB !== '—';
  }, { timeout: 15_000 });
  await page.waitForTimeout(250);

  // Confirm UI delegated comparison to Go internal/app.CompareRuns
  assert.ok((await page.evaluate(() => window.uxInv.compareCalls)) >= 1, 'Expected UI to call Go App.CompareRuns');

  const tableAndCard = await page.evaluate(() => {
    const findRunRow = (name) => Array.from(document.querySelectorAll('.run-table tbody tr')).find((tr) => tr.textContent?.includes(name));
    const rowA = findRunRow('series-A');
    const rowB = findRunRow('series-B');
    const tableStartA = rowA?.querySelectorAll('td')[0]?.textContent?.trim() ?? '';
    const tableStartB = rowB?.querySelectorAll('td')[0]?.textContent?.trim() ?? '';

    const cardRows = Array.from(document.querySelectorAll('[data-testid="run-compare-card"] table')).at(0)?.querySelectorAll('tbody tr') ?? [];
    const primaryRow = cardRows[0];
    const primaryLabel = primaryRow?.querySelector('th')?.textContent?.trim() ?? '';
    const primaryA = primaryRow?.querySelectorAll('td')[0]?.textContent?.trim() ?? '';
    const primaryB = primaryRow?.querySelectorAll('td')[1]?.textContent?.trim() ?? '';

    const spRow = document.querySelector('[data-testid="compare-row-sse-w-sp"]');
    const spA = spRow?.querySelectorAll('td')[0]?.textContent?.trim() ?? '';
    const spB = spRow?.querySelectorAll('td')[1]?.textContent?.trim() ?? '';

    return { tableStartA, tableStartB, primaryLabel, primaryA, primaryB, hasSpRow: Boolean(spRow), spA, spB };
  });

  // Unified number format invariant: header, table, and compare card must render the EXACT same formatted string!
  assert.equal(
    headerMetrics.primaryVal,
    tableAndCard.tableStartA,
    `Header Loss weighted ("${headerMetrics.primaryVal}") must use the exact same format as run table ("${tableAndCard.tableStartA}")`,
  );

  // Table displays global series Loss weighted
  assertCloseRel(parseDisplayNumber(tableAndCard.tableStartA), rawA.sseW, 1e-3, 'lc-fl table series-A global Loss weighted');
  assertCloseRel(parseDisplayNumber(tableAndCard.tableStartB), rawB.sseW, 1e-3, 'lc-fl table series-B global Loss weighted');

  // Compare card primary "Loss weighted" MUST match global SSE_W (NOT single-spectrum SSE_W_SP!)
  assertCloseRel(parseDisplayNumber(tableAndCard.primaryA), rawA.sseW, 1e-3, 'lc-fl compare card global Loss weighted A');
  assertCloseRel(parseDisplayNumber(tableAndCard.primaryB), rawB.sseW, 1e-3, 'lc-fl compare card global Loss weighted B');
  assert.equal(tableAndCard.primaryA, tableAndCard.tableStartA, 'Compare card global Loss weighted A must match run table');
  assert.equal(tableAndCard.primaryB, tableAndCard.tableStartB, 'Compare card global Loss weighted B must match run table');

  // Multi-spectrum comparison MUST also expose distinct per-spectrum Loss weighted matching raw SSE_W_SP
  assert.ok(tableAndCard.hasSpRow, '14-spectrum series comparison must show explicit Loss weighted (спектр) row');
  assertCloseRel(parseDisplayNumber(tableAndCard.spA), rawA.sseWSp, 1e-3, 'lc-fl compare card per-spectrum SSE_W_SP A');
  assertCloseRel(parseDisplayNumber(tableAndCard.spB), rawB.sseWSp, 1e-3, 'lc-fl compare card per-spectrum SSE_W_SP B');

  await page.screenshot({ path: path.join(artifacts, 'wave2-lcfl-series-scope-compare-dark.png') });
  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 4 (py40): Explicit "Сохранить и рассчитать" saves & runs in one click, preserves Undo, Site 2, zoom, and responds to F5', { timeout: 180_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-savecalc-'));
  await prepareFastFitPy40(workDir);
  await openFolder(workDir);

  const labelInput = page.locator('#run-label');
  await labelInput.fill('savecalc-run');
  await labelInput.press('Enter');
  await page.waitForTimeout(200);

  const labeledNam = await page.evaluate(
    ({ dir }) => window.go.main.App.ApplyRunLabel(dir, 'namODFR.nam', 'savecalc-run'),
    { dir: workDir },
  );
  const labeledSpecOut = labeledNam.tasks[0].spectra[0].specOut;

  // Initial calc
  const calcBtn = page.getByTestId('calc-btn');
  assert.equal((await calcBtn.innerText()).trim(), 'Рассчитать');
  await calcBtn.click();
  await waitFinished(1);
  const startDatFile = await resolveStartDatPath(workDir, labeledSpecOut, 'savecalc-run');

  // Check Site 2 + zoom
  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const startSite2 = page.locator('.component-options label.curve-toggle[data-curve-id="start:1"] input[type="checkbox"]');
  await startSite2.check();
  await page.waitForTimeout(150);
  const baselineZoom = await zoomChartWithWheel(page);

  // Edit Shift WITHOUT pressing Save: button MUST stay enabled and explicitly read "Сохранить и рассчитать"
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.getAttribute('data-raw-value'));
  const nextShift = Number((origShift + 3.0).toFixed(4));
  await shiftInput.fill(String(nextShift));
  await shiftInput.press('Enter');
  await page.waitForTimeout(250);

  assert.equal(await calcBtn.isDisabled(), false, '"Сохранить и рассчитать" must be enabled on dirty valid draft');
  assert.equal((await calcBtn.innerText()).trim(), 'Сохранить и рассчитать');

  await calcBtn.click();
  await confirmModifyCurrent(page);
  await waitFinished(2);

  // After one-click Save & Calculate: draft is clean, button reverts to "Рассчитать", Site 2 + zoom survive, Loss matches disk
  assert.equal((await calcBtn.innerText()).trim(), 'Рассчитать');
  assert.equal(await startSite2.isChecked(), true, 'Site 2 must stay checked after Сохранить и рассчитать');
  const chartAfter = await inspectRenderedChart(page);
  assert.ok(chartAfter.series.some((s) => s.id === '0.start:1' && s.points >= 200), '0.start:1 must remain rendered');
  assert.ok(Math.abs(chartAfter.zoomStart - baselineZoom.zoomStart) < 2 && Math.abs(chartAfter.zoomEnd - baselineZoom.zoomEnd) < 2, 'Zoom must survive Сохранить и рассчитать');

  const rawAfter = await parseRawDatMetrics(startDatFile);
  const headerVal = (await page.locator('[data-testid="metric-loss-weighted"] strong').innerText()).trim();
  assertCloseRel(parseDisplayNumber(headerVal), rawAfter.sseW, 1e-3, 'Сохранить и рассчитать Loss weighted');

  // Undo MUST STILL revert Shift to origShift in 1 single Ctrl+Z!
  await page.locator('.panel-title h2').first().click();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(
    (expected) => Math.abs(Number(document.querySelector('[data-parameter-path="pars.0.sites.0.shift.value"] input')?.getAttribute('data-raw-value')) - expected) < 1e-4,
    origShift,
  );
  // Now dirty again -> wait for debounced InspectTask to enable button, then press F5 shortcut!
  assert.equal((await calcBtn.innerText()).trim(), 'Сохранить и рассчитать');
  await page.waitForFunction(() => document.querySelector('[data-testid="calc-btn"]')?.disabled === false);
  await page.keyboard.press('F5');
  await waitFinished(3);
  assert.equal((await calcBtn.innerText()).trim(), 'Рассчитать');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 5 (CodedError & ConfirmDialog): Russian localized errors with action buttons (zero [ODFR_ERR: leak) and built-in ConfirmDialog (zero window.confirm)', { timeout: 120_000 }, async (t) => {
  const { page, errors, openFolder, done } = await setupBrowser(t);
  const dirA = await fs.mkdtemp(path.join(artifacts, 'inv-err-a-'));
  const dirB = await fs.mkdtemp(path.join(artifacts, 'inv-err-b-'));
  await prepareFastFitPy40(dirA);
  await fs.cp(path.join(fixtures, 'lc-fl'), dirB, { recursive: true });
  await openFolder(dirA);

  // Spy on native window.confirm to guarantee ZERO browser confirm dialogs are ever invoked
  await page.evaluate(() => {
    window.__nativeConfirmCalls = 0;
    window.confirm = () => { window.__nativeConfirmCalls++; return false; };
  });

  // Part A: Invalid run label triggers CodedError -> Russian message, ZERO "[ODFR_ERR:", and clickable action button focusing #run-label
  const labelInput = page.locator('#run-label');
  await labelInput.fill('bad:label');
  await labelInput.press('Enter');
  await page.getByTestId('calc-btn').click();

  const banner = page.getByTestId('error-banner');
  await banner.waitFor({ timeout: 15_000 });
  const bannerText = await banner.innerText();
  assert.ok(!bannerText.includes('[ODFR_ERR:'), `Raw transport envelope leaked to UI: ${bannerText}`);
  assert.match(bannerText, /Недопустимое имя результата/, `Expected localized Russian CodedError, got: ${bannerText}`);
  const actionBtn = page.getByTestId('error-action-btn');
  await actionBtn.waitFor();
  assert.match(await actionBtn.innerText(), /Исправить имя/);
  await actionBtn.click();
  await page.waitForFunction(() => document.activeElement?.id === 'run-label');
  await labelInput.fill('');
  await labelInput.press('Enter');

  // Part B: Unsaved edit + folder switch opens built-in ConfirmDialog instead of window.confirm
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.fill(String((origShift + 1.25).toFixed(4)));
  await shiftInput.press('Enter');
  await page.waitForTimeout(150);

  await page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
  const pathInput = page.locator('.path-input');
  await pathInput.fill(dirB);
  await pathInput.press('Enter');

  const confirmDialog = page.getByTestId('confirm-dialog');
  await confirmDialog.waitFor();
  assert.equal(await page.evaluate(() => window.__nativeConfirmCalls), 0, 'Native window.confirm must NEVER be called');

  // Cancel keeps current workspace dirA
  await page.getByTestId('confirm-dialog-cancel').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'));
  assert.equal(await page.locator('.status-bar .status-file').first().getAttribute('title'), dirA);

  // Confirm switches cleanly to dirB
  await pathInput.fill(dirB);
  await pathInput.press('Enter');
  await confirmDialog.waitFor();
  await page.getByTestId('confirm-dialog-ok').click();
  await page.waitForFunction((expected) => document.querySelector('.status-bar .status-file')?.title === expected, dirB);
  assert.equal(await page.evaluate(() => window.__nativeConfirmCalls), 0, 'Native window.confirm must remain 0');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 6 (WorkspaceTab & About): Explicit import formats, labeled Prepare button, human-readable ODF types, and About build info', { timeout: 120_000 }, async (t) => {
  const { page, errors, setTheme, assertNoHorizontalOverflow, openFolder, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-ws-'));
  await fs.cp(path.join(fixtures, 'py40'), workDir, { recursive: true });

  await setTheme('light');
  await openFolder(workDir, false);

  const importBtn = page.getByTestId('workspace-import-esr');
  await importBtn.waitFor();
  const importText = (await importBtn.innerText()).trim();
  const importTitle = (await importBtn.getAttribute('title')) ?? '';
  assert.ok(importText.includes('BES3T') && importText.includes('CSV') && importText.includes('TXT'), `Import button should list formats, got: "${importText}"`);
  assert.ok(importTitle.includes('.DTA') && importTitle.includes('.DSC'), `Import tooltip should list extensions, got: "${importTitle}"`);

  const prepBtn = page.getByTestId('workspace-prep-esr-0-0');
  await prepBtn.waitFor();
  assert.equal((await prepBtn.innerText()).trim(), 'Обработать', 'ESR prepare button must have explicit Russian text label');

  const odfOptions = await page.locator('.odf-type-select option').allTextContents();
  assert.ok(odfOptions.some((o) => o.includes('0 — изотропное')), `Expected readable ODF type 0 label, got: ${JSON.stringify(odfOptions)}`);
  assert.ok(odfOptions.some((o) => o.includes('1 — локальный потенциал')), `Expected readable ODF type 1 label, got: ${JSON.stringify(odfOptions)}`);
  assert.ok(odfOptions.some((o) => o.includes('2 — орторомбическая ODF')), `Expected readable ODF type 2 label, got: ${JSON.stringify(odfOptions)}`);
  assert.ok(odfOptions.some((o) => o.includes('3 — общая ODF')), `Expected readable ODF type 3 label, got: ${JSON.stringify(odfOptions)}`);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave2-workspace-light-1280.png') });

  // Open Settings -> About section displays version, commit, and binary SHA-256
  await page.setViewportSize({ width: 1400, height: 900 });
  await setTheme('dark');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.getByTestId('about-section').waitFor();
  const versionText = (await page.getByTestId('about-version').innerText()).trim();
  assert.match(versionText, /^v\d+\.\d+\.\d+/);
  await page.screenshot({ path: path.join(artifacts, 'wave2-settings-about-dark-1400.png') });
  await page.locator('.settings-dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 7 (py40, 4 sites): Go CompareRuns DTO drives Run A vs Run B with 4 spin fractions, NPRM, and parameter diffs', { timeout: 180_000 }, async (t) => {
  const { page, errors, setTheme, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-py40-cmp-'));
  await prepareFastFitPy40(workDir);
  await setTheme('light');
  await openFolder(workDir);

  const labelInput = page.locator('#run-label');
  await labelInput.fill('cmp-A');
  await labelInput.press('Enter');
  await page.getByTestId('fit-btn').click();
  await confirmModifyCurrent(page);
  await waitFinished(1);

  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.fill(String((origShift + 4.0).toFixed(4)));
  await shiftInput.press('Enter');
  await page.locator('.edit-tools button', { hasText: 'Сохранить' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled === true);

  await labelInput.fill('cmp-B');
  await labelInput.press('Enter');
  await page.getByTestId('fit-btn').click();
  await waitFinished(2);

  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  await page.locator('.run-table').waitFor();
  await page.locator('.run-table button.fit-row-target', { hasText: 'cmp-A' }).click();
  await page.waitForFunction(() => document.querySelector('#run-label')?.value === 'cmp-A');
  await page.waitForTimeout(200);

  const beforeCalls = await page.evaluate(() => window.uxInv.compareCalls);
  await page.getByTestId('run-compare-cmp-B').click();
  await page.getByTestId('run-compare-card').waitFor();
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-testid="run-compare-card"]');
    return Boolean(card?.textContent?.includes('Доля · Сайт 4'));
  }, { timeout: 15_000 });

  assert.ok((await page.evaluate(() => window.uxInv.compareCalls)) > beforeCalls, 'Expected Go CompareRuns call for py40 comparison');
  const cardText = await page.getByTestId('run-compare-card').innerText();
  assert.ok(cardText.includes('Доля · Сайт 1') && cardText.includes('Доля · Сайт 4'), `Expected all 4 site spin fractions from Go, got: ${cardText}`);
  assert.ok(cardText.includes('Переменные (NPRM)'), 'Expected NPRM row from Go CompareRuns');

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave2-py40-compare-light-1280.png') });

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

async function listTreeRelative(rootDir, prefix = '') {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    out.push(rel);
    if (entry.isDirectory()) {
      out.push(...await listTreeRelative(path.join(rootDir, entry.name), rel));
    }
  }
  return out.sort();
}

test('Invariant 8 (lc-fl, 14-spectrum series): Shared curves persist across angles & reload, physical zoom survives G -> mT -> reload, and "Сбросить вид" restores defaults', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-lcfl-persist-'));
  await fs.cp(path.join(fixtures, 'lc-fl'), workDir, { recursive: true });
  await openFolder(workDir);

  const labelInput = page.locator('#run-label');
  await labelInput.fill('view-persist');
  await labelInput.press('Enter');
  await page.waitForTimeout(200);
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);

  // On Spectrum 1 (000.par): enable "Начало · Сайт 2", disable "Начало", and zoom in Gauss
  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const startSite2 = page.locator('.component-options label.curve-toggle[data-curve-id="start:1"] input[type="checkbox"]');
  const startTotal = page.locator('.legend .curve-options label.curve-toggle[data-curve-id="start"] input[type="checkbox"]');
  await startSite2.check();
  await startTotal.uncheck();
  await page.waitForTimeout(200);

  const spec1GaussZoom = await zoomChartWithWheel(page);
  await page.waitForTimeout(200);

  // Switch field axis from Gauss -> mT and confirm physical window is preserved
  const mtBtn = page.locator('.field-axis-control button', { hasText: /^мТл$/ });
  await mtBtn.click();
  await page.waitForFunction(() => document.querySelector('.field-axis-control button[aria-pressed="true"]')?.textContent?.trim() === 'мТл');
  await page.waitForTimeout(200);
  const spec1MtZoomBeforeSwitch = await inspectRenderedChart(page);

  const specSelect = page.locator('.spectrum-picker select').last();

  // Switch to Spectrum 2 (010.par): shared curves & mT axis MUST persist, per-spectrum zoom MUST start unzoomed
  await specSelect.selectOption('1');
  await page.waitForFunction(() => document.querySelector('[data-testid="metric-spectrum-loss"]')?.textContent?.includes('спектр 2/14'));
  await page.waitForTimeout(300);
  assert.equal(await startSite2.isChecked(), true, '[lc-fl spec 2] Shared Site 2 checkbox must stay checked');
  assert.equal(await startTotal.isChecked(), false, '[lc-fl spec 2] Shared Start checkbox must stay unchecked');
  const spec2Chart = await inspectRenderedChart(page);
  assert.ok(spec2Chart.series.some((s) => s.id === '0.start:1' && s.points >= 200), `[lc-fl spec 2] Expected 0.start:1 rendered, got ${JSON.stringify(spec2Chart.series)}`);
  assert.equal(spec2Chart.series.some((s) => s.id === '0.start'), false, '[lc-fl spec 2] Unchecked 0.start must remain hidden');
  assert.ok((spec2Chart.zoomEnd - spec2Chart.zoomStart) > 95, `[lc-fl spec 2] Expected unzoomed full span on untouched spectrum 2, got [${spec2Chart.zoomStart}, ${spec2Chart.zoomEnd}]`);

  // Switch to Spectrum 3 (020.par): shared curves MUST STILL persist
  await specSelect.selectOption('2');
  await page.waitForFunction(() => document.querySelector('[data-testid="metric-spectrum-loss"]')?.textContent?.includes('спектр 3/14'));
  await page.waitForTimeout(250);
  const spec3Chart = await inspectRenderedChart(page);
  assert.ok(spec3Chart.series.some((s) => s.id === '0.start:1' && s.points >= 200), '[lc-fl spec 3] Expected 0.start:1 rendered');
  assert.equal(spec3Chart.series.some((s) => s.id === '0.start'), false, '[lc-fl spec 3] Unchecked 0.start must remain hidden');

  // Switch back to Spectrum 1 (000.par): BOTH shared curves AND physical mT zoom MUST match before switch!
  await specSelect.selectOption('0');
  await page.waitForFunction(() => document.querySelector('[data-testid="metric-spectrum-loss"]')?.textContent?.includes('спектр 1/14'));
  await page.waitForTimeout(300);
  const spec1Returned = await inspectRenderedChart(page);
  assert.ok(spec1Returned.series.some((s) => s.id === '0.start:1' && s.points >= 200), '[lc-fl spec 1 return] Expected 0.start:1 rendered');
  assert.ok(
    Math.abs(spec1Returned.minField - spec1MtZoomBeforeSwitch.minField) < 0.5
      && Math.abs(spec1Returned.maxField - spec1MtZoomBeforeSwitch.maxField) < 0.5,
    `[lc-fl spec 1 return in mT] Physical mT window drifted: [${spec1Returned.minField}, ${spec1Returned.maxField}] vs [${spec1MtZoomBeforeSwitch.minField}, ${spec1MtZoomBeforeSwitch.maxField}]`,
  );

  // Reload app (simulated restart) and reopen same folder: shared curves, mT axis, AND physical field window MUST survive reload!
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await openFolder(workDir);
  await page.waitForFunction(() => document.querySelector('[data-testid="metric-spectrum-loss"]')?.textContent?.includes('спектр 1/14'));
  await page.waitForTimeout(450);

  assert.equal(await startSite2.isChecked(), true, '[lc-fl reload] Site 2 checkbox must survive app reload');
  assert.equal(await startTotal.isChecked(), false, '[lc-fl reload] Unchecked Start checkbox must survive app reload');
  assert.equal(
    await page.locator('.field-axis-control button[aria-pressed="true"]').innerText(),
    'мТл',
    '[lc-fl reload] mT axis mode must persist across reload',
  );
  const afterReloadMt = await inspectRenderedChart(page);
  assert.ok(afterReloadMt.series.some((s) => s.id === '0.start:1' && s.points >= 200), `[lc-fl reload] Expected 0.start:1 after reload, got ${JSON.stringify(afterReloadMt.series)}`);
  assert.equal(afterReloadMt.series.some((s) => s.id === '0.start'), false, '[lc-fl reload] Unchecked 0.start must remain hidden after reload');
  assert.ok(
    Math.abs(afterReloadMt.minField - spec1MtZoomBeforeSwitch.minField) < 0.5
      && Math.abs(afterReloadMt.maxField - spec1MtZoomBeforeSwitch.maxField) < 0.5,
    `[lc-fl reload in mT] Physical mT window drifted after reload! Got [${afterReloadMt.minField}, ${afterReloadMt.maxField}] vs [${spec1MtZoomBeforeSwitch.minField}, ${spec1MtZoomBeforeSwitch.maxField}]`,
  );

  // Switch back to Gauss after reload -> physical Gauss window MUST match original spec1GaussZoom!
  await page.locator('.field-axis-control button', { hasText: /^Гс$/ }).click();
  await page.waitForTimeout(250);
  const afterReloadGauss = await inspectRenderedChart(page);
  assert.ok(
    Math.abs(afterReloadGauss.minField - spec1GaussZoom.minField) < 3.5
      && Math.abs(afterReloadGauss.maxField - spec1GaussZoom.maxField) < 3.5,
    `[lc-fl reload g -> Гс] Physical Gauss range drifted: [${afterReloadGauss.minField.toFixed(2)}, ${afterReloadGauss.maxField.toFixed(2)}] vs [${spec1GaussZoom.minField.toFixed(2)}, ${spec1GaussZoom.maxField.toFixed(2)}]`,
  );

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave4-lcfl-view-persist-dark-1280.png') });

  // Click explicit "Сбросить вид" button -> defaults restored (Gauss axis, Start checked, Site 2 off, zoom full [0, 100])
  const resetBtn = page.getByTestId('reset-view-btn');
  assert.equal((await resetBtn.innerText()).trim(), 'Сбросить вид');
  await resetBtn.click();
  await page.waitForTimeout(300);

  assert.equal(await startTotal.isChecked(), true, '[lc-fl reset view] Start must be re-checked after Сбросить вид');
  const afterResetChart = await inspectRenderedChart(page);
  assert.ok(afterResetChart.series.some((s) => s.id === '0.start' && s.points >= 200), `[lc-fl reset view] Expected 0.start restored, got ${JSON.stringify(afterResetChart.series)}`);
  assert.equal(afterResetChart.series.some((s) => s.id === '0.start:1'), false, '[lc-fl reset view] 0.start:1 must be hidden after Сбросить вид');
  assert.ok((afterResetChart.zoomEnd - afterResetChart.zoomStart) > 98, `[lc-fl reset view] Expected full zoom span after Сбросить вид, got [${afterResetChart.zoomStart}, ${afterResetChart.zoomEnd}]`);

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 9 (py40): Informative Undo labels, pending-banner cache protection, stale-revision conflict dialog, and ZERO files written inside workDir', { timeout: 180_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-draft-undo-'));
  await prepareFastFitPy40(workDir);
  const treeBefore = await listTreeRelative(workDir);

  await openFolder(workDir);

  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const dxInput = page.locator('[data-parameter-path="pars.0.sites.0.d.0.value"] input');
  const b0Input = page.locator('input[aria-label="B0"]');
  const origShift = Number(await shiftInput.getAttribute('data-raw-value'));
  const origDx = Number(await dxInput.getAttribute('data-raw-value'));
  const origB0 = Number(await b0Input.getAttribute('data-raw-value'));
  const nextShift = Number((origShift + 3.5).toFixed(4));
  const nextDx = Number((origDx + 500000).toFixed(2));

  // Two distinct parameter edits
  await shiftInput.fill(String(nextShift));
  await shiftInput.press('Enter');
  await page.waitForTimeout(150);
  await dxInput.fill(String(nextDx));
  await dxInput.press('Enter');
  await page.waitForTimeout(150);

  // Open named Undo history dropdown: labels MUST be distinct and name the actual edited parameters!
  const historyBtn = page.getByTestId('undo-history-btn');
  await historyBtn.waitFor();
  await historyBtn.click();
  const historyMenu = page.getByTestId('undo-history-menu');
  await historyMenu.waitFor();
  const menuItems = historyMenu.locator('button[role="menuitem"]');
  assert.ok((await menuItems.count()) >= 2, `Expected >=2 named undo steps, got ${await menuItems.count()}`);
  const step1Text = (await menuItems.nth(0).innerText()).trim();
  const step2Text = (await menuItems.nth(1).innerText()).trim();
  assert.ok(step1Text.includes('Dx') && step1Text.includes('−1'), `Expected Dx label on latest undo step, got: "${step1Text}"`);
  assert.ok(step2Text.includes('Shift') && step2Text.includes('−2'), `Expected Shift label on second undo step, got: "${step2Text}"`);
  assert.notEqual(step1Text, step2Text, 'Distinct parameter edits must have distinct Undo labels');

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave4-undo-history-dark-1360.png') });

  // Jump back 2 steps -> both Shift and Dx revert immediately
  await menuItems.nth(1).click();
  await page.waitForFunction(
    ({ expShift, expDx }) => {
      const s = Number(document.querySelector('[data-parameter-path="pars.0.sites.0.shift.value"] input')?.getAttribute('data-raw-value'));
      const d = Number(document.querySelector('[data-parameter-path="pars.0.sites.0.d.0.value"] input')?.getAttribute('data-raw-value'));
      return Math.abs(s - expShift) < 1e-4 && Math.abs(d - expDx) < 1;
    },
    { expShift: origShift, expDx: origDx },
  );

  // Redo both steps via Ctrl+Y
  await page.locator('.panel-title h2').first().click();
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(100);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(
    ({ expShift, expDx }) => {
      const s = Number(document.querySelector('[data-parameter-path="pars.0.sites.0.shift.value"] input')?.getAttribute('data-raw-value'));
      const d = Number(document.querySelector('[data-parameter-path="pars.0.sites.0.d.0.value"] input')?.getAttribute('data-raw-value'));
      return Math.abs(s - expShift) < 1e-4 && Math.abs(d - expDx) < 1;
    },
    { expShift: nextShift, expDx: nextDx },
  );

  // Wait past 650ms debounce for Go SaveDraftCache to flush to config.CacheDir()
  await page.waitForTimeout(1000);

  // Guardrail: workDir must remain 100% clean (ZERO .odfr5/ or draft.json inside user workspace!)
  const treeAfterEdit = await listTreeRelative(workDir);
  assert.deepEqual(treeAfterEdit, treeBefore, `Draft cache leaked files into workspace directory! Diff: ${JSON.stringify(treeAfterEdit)}`);

  // Part A (P2 regression): Reload -> banner appears -> make a NEW edit to B0 BEFORE deciding -> wait 950ms ->
  // verify cached draft (nextShift/nextDx) was NOT overwritten in cache, and clicking Restore restores it!
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await openFolder(workDir);

  const recoveryBanner = page.getByTestId('draft-recovery-banner');
  await recoveryBanner.waitFor({ timeout: 10_000 });
  const bannerText = (await recoveryBanner.innerText()).trim();
  assert.match(bannerText, /Найдены несохранённые правки/, `Expected Russian draft recovery banner, got: ${bannerText}`);
  assert.equal(await recoveryBanner.getAttribute('data-stale'), null, 'Matching revision banner must not be marked stale');

  // Make a new edit while recovery banner is unresolved and wait past autosave debounce
  await b0Input.fill(String(origB0 + 15));
  await b0Input.press('Enter');
  await page.waitForTimeout(950);

  // Reload again: original cached draft (nextShift/nextDx, NOT origB0+15!) MUST still be preserved in cache!
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await openFolder(workDir);
  await recoveryBanner.waitFor({ timeout: 10_000 });

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave4-draft-recovery-dark-1360.png') });

  await page.getByTestId('draft-restore-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="draft-recovery-banner"]'));
  await page.waitForFunction(
    ({ expShift, expDx, expB0 }) => {
      const s = Number(document.querySelector('[data-parameter-path="pars.0.sites.0.shift.value"] input')?.getAttribute('data-raw-value'));
      const d = Number(document.querySelector('[data-parameter-path="pars.0.sites.0.d.0.value"] input')?.getAttribute('data-raw-value'));
      const b = Number(document.querySelector('input[aria-label="B0"]')?.getAttribute('data-raw-value'));
      return Math.abs(s - expShift) < 1e-4 && Math.abs(d - expDx) < 1 && Math.abs(b - expB0) < 1e-3;
    },
    { expShift: nextShift, expDx: nextDx, expB0: origB0 },
  );
  assert.equal(await page.getByTestId('save-btn').isDisabled(), false, 'Save button must be enabled after restoring cached draft');
  assert.equal(await page.locator('.auto-calc input[type="checkbox"]').isDisabled(), true, 'Auto-Calc must stay disabled (requiresManualSave) after restoring cached draft');

  // Wait for restored draft to be cached with rev-1, then externally modify start.par on disk (rev-1 -> rev-2!)
  await page.waitForTimeout(900);
  const startParPath = path.join(workDir, 'start.par');
  const parText = await fs.readFile(startParPath, 'utf8');
  const externalB0 = origB0 + 100;
  const updatedParText = parText.replace(String(origB0), String(externalB0));
  assert.notEqual(updatedParText, parText, 'Expected external B0 edit to change start.par on disk');
  await fs.writeFile(startParPath, updatedParText, 'utf8');

  // Part B (P1 regression): Reload -> banner MUST flag stale revision conflict AND require ConfirmDialog before overwriting disk B0!
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await openFolder(workDir);

  await recoveryBanner.waitFor({ timeout: 10_000 });
  assert.equal(await recoveryBanner.getAttribute('data-stale'), 'true', 'Stale-revision draft banner must set data-stale="true"');
  assert.match(await recoveryBanner.innerText(), /Черновик устарел/, 'Stale banner must warn about disk changes');
  await page.screenshot({ path: path.join(artifacts, 'wave4-draft-stale-conflict-1360.png') });

  // Clicking Restore on stale draft opens ConfirmDialog; Cancel keeps disk externalB0 intact!
  await page.getByTestId('draft-restore-btn').click();
  const confirmDialog = page.getByTestId('confirm-dialog');
  await confirmDialog.waitFor();
  await page.getByTestId('confirm-dialog-cancel').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'));
  assert.ok(Math.abs(Number(await b0Input.inputValue()) - externalB0) < 1e-3, 'Cancelling stale restore must preserve external disk B0');
  assert.equal(await recoveryBanner.isVisible(), true, 'Stale banner must stay visible after cancel');

  // Confirming stale restore replaces values in editor (undoable) and still enforces manual save; Save clears cache cleanly
  await page.getByTestId('draft-restore-btn').click();
  await confirmDialog.waitFor();
  await page.getByTestId('confirm-dialog-ok').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="draft-recovery-banner"]'));
  await page.waitForFunction(
    (expShift) => Math.abs(Number(document.querySelector('[data-parameter-path="pars.0.sites.0.shift.value"] input')?.getAttribute('data-raw-value')) - expShift) < 1e-4,
    nextShift,
  );
  await page.getByTestId('save-btn').click();
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled === true);
  await page.waitForTimeout(300);

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await openFolder(workDir);
  await page.waitForTimeout(700);
  assert.equal(await page.locator('[data-testid="draft-recovery-banner"]').count(), 0, 'No false-positive draft recovery banner should appear after saving');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 10 (Wave 5, py40): Isolated staging keeps namODFR.nam untouched and CompareRuns shows match / differ (IWflag) / unknown (tampered DAT) conditions', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-w5-cond-'));
  await prepareFastFitPy40(workDir);
  const namPath = path.join(workDir, 'namODFR.nam');
  const namBefore = await fs.readFile(namPath);
  const namStatBefore = await fs.stat(namPath);

  await openFolder(workDir);

  // Run cond-A (IWflag=4)
  const labelInput = page.locator('#run-label');
  await labelInput.fill('cond-A');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);

  // Edit Shift (same weighting conditions!) and run cond-B
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.fill(String((origShift + 2.0).toFixed(4)));
  await shiftInput.press('Enter');
  await page.waitForTimeout(150);
  await labelInput.fill('cond-B');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await confirmModifyCurrent(page);
  await waitFinished(2);

  // Guardrail: staged solver runs MUST NOT touch namODFR.nam or create .odfr-run-* / .odfr5 / temp* in workDir
  const namAfter = await fs.readFile(namPath);
  const namStatAfter = await fs.stat(namPath);
  assert.equal(Buffer.compare(namAfter, namBefore), 0, 'namODFR.nam bytes must remain untouched during staged runs');
  assert.equal(namStatAfter.mtimeMs, namStatBefore.mtimeMs, 'namODFR.nam mtime must remain untouched during staged runs');
  const entries = await fs.readdir(workDir);
  assert.equal(entries.some((name) => name.startsWith('.odfr') || name.startsWith('temp')), false, `Unexpected solver clutter in workDir: ${JSON.stringify(entries)}`);

  // Compare cond-A vs cond-B -> Conditions MUST show "Совпадают" (status="match")
  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  await page.locator('.run-table').waitFor();
  await page.locator('.run-table button.fit-row-target', { hasText: 'cond-A' }).click();
  await page.waitForFunction(() => document.querySelector('#run-label')?.value === 'cond-A');
  await page.waitForTimeout(200);
  await page.getByTestId('run-compare-cond-B').click();

  const condEl = page.getByTestId('run-compare-conditions');
  await condEl.waitFor({ timeout: 15_000 });
  assert.equal(await condEl.getAttribute('data-status'), 'match');
  assert.match(await condEl.innerText(), /Совпадают/);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave5-compare-conditions-match-1280.png') });

  // Switch IWflag 4 -> 0 (unweighted!) on .par tab, save & run cond-unw -> compare cond-A vs cond-unw MUST show differ: веса!
  await page.locator('.parameter-panel').getByRole('button', { name: '.par', exact: true }).click();
  const iwInput = page.locator('input[aria-label="IWflag"]');
  await iwInput.fill('0');
  await iwInput.press('Enter');
  await page.waitForTimeout(150);
  await labelInput.fill('cond-unw');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await waitFinished(3);

  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  await page.locator('.run-table').waitFor();
  await page.locator('.run-table button.fit-row-target', { hasText: 'cond-A' }).click();
  await page.waitForFunction(() => document.querySelector('#run-label')?.value === 'cond-A');
  await page.waitForTimeout(200);
  await page.getByTestId('run-compare-cond-unw').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="run-compare-conditions"]')?.getAttribute('data-status') === 'differ', { timeout: 15_000 });
  const differText = (await condEl.innerText()).trim();
  assert.match(differText, /Отличаются.*веса/, `Expected weight difference when IWflag changed 4 -> 0, got: "${differText}"`);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave5-compare-conditions-differ-1280.png') });

  // Externally modify cond-B_start.dat on disk -> compare cond-A vs cond-B MUST report status="unknown" ("Условия неизвестны")!
  const labeledB = await page.evaluate(
    ({ dir }) => window.go.main.App.ApplyRunLabel(dir, 'namODFR.nam', 'cond-B'),
    { dir: workDir },
  );
  const condBDat = await resolveStartDatPath(workDir, labeledB.tasks[0].spectra[0].specOut, 'cond-B');
  await fs.appendFile(condBDat, '\n', 'utf8');

  await page.getByTestId('run-compare-cond-B').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="run-compare-conditions"]')?.getAttribute('data-status') === 'unknown', { timeout: 15_000 });
  assert.match(await condEl.innerText(), /Условия неизвестны/);

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 11 (Wave 5, py40): External changes banner has zero false positives on own runs/saves, detects disk edits on focus, reloads cleanly, and background job does not wipe active draft', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-w5-ext-'));
  await prepareFastFitPy40(workDir);
  await openFolder(workDir);

  // Own staged calc -> focus check MUST NOT trigger false-positive external change banner
  const labelInput = page.locator('#run-label');
  await labelInput.fill('own-run');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(450);
  assert.equal(await page.locator('[data-testid="external-change-banner"]').count(), 0, 'Own solver run must not trigger external-change banner');

  // Own UI save -> focus check MUST NOT trigger false-positive external change banner
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.fill(String((origShift + 1.5).toFixed(4)));
  await shiftInput.press('Enter');
  await page.getByTestId('save-btn').click();
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled === true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(450);
  assert.equal(await page.locator('[data-testid="external-change-banner"]').count(), 0, 'Own SaveWorkspace must not trigger external-change banner');

  // Externally modify start.par (B0) and weight on disk -> focus triggers external-change banner!
  const b0Input = page.locator('input[aria-label="B0"]');
  const origB0 = Number(await b0Input.inputValue());
  const externalB0 = origB0 + 75;
  const startParPath = path.join(workDir, 'start.par');
  const parText = await fs.readFile(startParPath, 'utf8');
  await fs.writeFile(startParPath, parText.replace(String(origB0), String(externalB0)), 'utf8');
  const weightPath = path.join(workDir, 'weight');
  const weightText = await fs.readFile(weightPath, 'utf8');
  await fs.writeFile(weightPath, weightText.replace('1.000000', '0.750000'), 'utf8');

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const extBanner = page.getByTestId('external-change-banner');
  await extBanner.waitFor({ timeout: 10_000 });
  const extText = (await extBanner.innerText()).trim();
  assert.match(extText, /Файлы в папке изменены снаружи/, `Expected Russian external change banner, got: "${extText}"`);
  assert.ok(extText.includes('start.par') && extText.includes('weight'), `Banner must list modified files, got: "${extText}"`);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave5-external-change-banner-1360.png') });

  // Click Reload -> banner disappears and UI displays the updated external B0!
  await page.getByTestId('external-reload-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="external-change-banner"]'));
  await page.waitForFunction(
    (expected) => Math.abs(Number(document.querySelector('input[aria-label="B0"]')?.value) - expected) < 1e-3,
    externalB0,
  );

  // Background job isolation: make an unsaved draft edit in UI, launch an unrelated background job via Go API,
  // wait for background job to finish -> active unsaved draft in UI MUST survive intact!
  const draftShift = Number((origShift + 9.25).toFixed(4));
  await shiftInput.fill(String(draftShift));
  await shiftInput.press('Enter');
  await page.waitForTimeout(150);

  await page.evaluate(
    ({ dir }) => window.go.main.App.RunSingleCalc({ dir, namPath: 'namODFR.nam', label: 'bg-isolated', ranks: 0 }),
    { dir: workDir },
  );
  await waitFinished(2);

  assert.ok(
    Math.abs(Number(await shiftInput.getAttribute('data-raw-value')) - draftShift) < 1e-4,
    'Completion of an unrelated background job must NEVER wipe an active unsaved draft in the editor',
  );
  assert.equal(await page.getByTestId('save-btn').isDisabled(), false, 'Unsaved draft must remain dirty after unrelated background job completes');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 12 (Wave 5.1, py40): Pending recovery draft survives Reload (R1), ESR-only & clean weight-only Reload refresh UI (R2), external edit during calc is reported (R3), and cancel keeps banner', { timeout: 240_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-w51-ext-'));
  await prepareFastFitPy40(workDir);
  await openFolder(workDir);

  const installCounters = async () => {
    await page.evaluate(() => {
      const api = window.go.main.App;
      window.uxInv = { finished: [], calcCalls: 0, fitCalls: 0, compareCalls: 0 };
      window.w51 = { specCalls: 0, specResolved: 0, lastExpFirstY: null, weightCalls: 0, clearDraftCalls: 0 };
      const origSpec = api.LoadSpectrumView;
      const origWeights = api.LoadWeights;
      const origClear = api.ClearModelingDraftCache;
      api.LoadSpectrumView = async (...args) => {
        window.w51.specCalls++;
        const res = await origSpec(...args);
        window.w51.lastExpFirstY = res?.experiment?.sExp?.[0] ?? null;
        window.w51.specResolved++;
        return res;
      };
      api.LoadWeights = (...args) => { window.w51.weightCalls++; return origWeights(...args); };
      api.ClearModelingDraftCache = (...args) => { window.w51.clearDraftCalls++; return origClear(...args); };
      window.runtime.EventsOnMultiple('run:finished', (ev) => window.uxInv.finished.push(ev), -1);
    });
  };

  // --- R1 + UX cancel: Pending recovery draft A + separate edit B + external PAR + cancel/confirm Reload ---
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  const draftAShift = Number((origShift + 3.25).toFixed(4));
  await shiftInput.fill(String(draftAShift));
  await shiftInput.press('Enter');
  await page.waitForTimeout(1000); // Allow 650ms debounced SaveDraftCache to persist draft A

  // Reload browser so recovery banner for draft A opens
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await installCounters();
  await openFolder(workDir);
  const draftBanner = page.getByTestId('draft-recovery-banner');
  await draftBanner.waitFor({ timeout: 10_000 });

  // Make separate edit B while pending draft A banner is open
  const editBShift = Number((origShift + 7.5).toFixed(4));
  await shiftInput.fill(String(editBShift));
  await shiftInput.press('Enter');
  await page.waitForTimeout(200);

  // Externally modify B0 in start.par on disk -> focus triggers external-change banner
  const b0Input = page.locator('input[aria-label="B0"]');
  const origB0 = Number(await b0Input.inputValue());
  const externalB0 = origB0 + 60;
  const startParPath = path.join(workDir, 'start.par');
  const parText = await fs.readFile(startParPath, 'utf8');
  await fs.writeFile(startParPath, parText.replace(String(origB0), String(externalB0)), 'utf8');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const extBanner = page.getByTestId('external-change-banner');
  await extBanner.waitFor({ timeout: 10_000 });

  // UX cancel check: clicking Reload opens ConfirmDialog while banner stays visible; Cancel keeps banner AND draft B
  await page.getByTestId('external-reload-btn').click();
  const confirmDialog = page.getByTestId('confirm-dialog');
  await confirmDialog.waitFor();
  assert.equal(await extBanner.isVisible(), true, 'External-change banner must remain visible during discard confirmation');
  await page.getByTestId('confirm-dialog-cancel').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"][open]'));
  assert.equal(await extBanner.isVisible(), true, 'Cancelling reload confirmation must keep external-change banner visible');
  assert.ok(Math.abs(Number(await shiftInput.inputValue()) - editBShift) < 1e-3, 'Cancelling reload must preserve editor draft B');

  // Confirm Reload -> external B0 loads, AND cached recovery draft A MUST NOT be cleared and stays visible as stale!
  const clearBefore = await page.evaluate(() => window.w51.clearDraftCalls);
  await page.getByTestId('external-reload-btn').click();
  await confirmDialog.waitFor();
  await page.getByTestId('confirm-dialog-ok').click();
  await page.waitForFunction((exp) => Math.abs(Number(document.querySelector('input[aria-label="B0"]')?.value) - exp) < 1e-3, externalB0);
  await page.waitForTimeout(450);

  const afterR1 = await page.evaluate(async ({ dir }) => {
    const cached = await window.go.main.App.LoadDraftCache(dir, 'namODFR.nam');
    return { clearCalls: window.w51.clearDraftCalls, hasCached: Boolean(cached), cachedLabel: cached?.lastLabel ?? null };
  }, { dir: workDir });
  assert.equal(afterR1.clearCalls, clearBefore, 'Reload with unresolved pending recovery draft A must NEVER call ClearDraftCache');
  assert.equal(afterR1.hasCached, true, 'Cached recovery draft A must remain persisted on disk after Reload');
  await draftBanner.waitFor({ timeout: 10_000 });
  assert.equal(await draftBanner.getAttribute('data-stale'), 'true', 'Pending recovery draft A must now be marked stale after PAR changed');

  // Explicitly discard draft A before R2/R3 checks
  await page.getByTestId('draft-discard-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="draft-recovery-banner"]'));

  // --- R2a: ESR-only external change + Reload MUST invoke LoadSpectrumView and keep chart populated ---
  const esrPath = path.join(workDir, 'hgo-040.esr');
  const esrText = await fs.readFile(esrPath, 'utf8');
  const esrLines = esrText.split(/\r?\n/);
  const dataIdx = esrLines.findIndex((line) => /^\s*3\d{3}/.test(line));
  assert.ok(dataIdx >= 0, 'Expected numeric ESR data row');
  const parts = esrLines[dataIdx].trim().split(/\s+/);
  const expectedFirstY = Number((Number(parts[1]) + 0.05).toFixed(6));
  esrLines[dataIdx] = `${parts[0]}\t${expectedFirstY.toFixed(6)}`;
  await fs.writeFile(esrPath, esrLines.join('\n'), 'utf8');

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await extBanner.waitFor({ timeout: 10_000 });
  assert.ok((await extBanner.innerText()).includes('hgo-040.esr'), 'External banner must list modified ESR file');
  const specCallsBefore = await page.evaluate(() => window.w51.specCalls);
  const specResolvedBefore = await page.evaluate(() => window.w51.specResolved);
  await page.getByTestId('external-reload-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="external-change-banner"]'));
  await page.waitForFunction((prev) => window.w51.specResolved > prev, specResolvedBefore, { timeout: 10_000 });
  await page.waitForTimeout(200);
  const esrReloadState = await page.evaluate(() => ({ calls: window.w51.specCalls, firstY: window.w51.lastExpFirstY }));
  assert.ok(esrReloadState.calls > specCallsBefore, 'ESR-only reload must call LoadSpectrumView');
  assert.ok(esrReloadState.firstY !== null && Math.abs(esrReloadState.firstY - expectedFirstY) < 1e-4, `Expected updated ESR point ${expectedFirstY}, got ${esrReloadState.firstY}`);
  const chartAfterEsr = await inspectRenderedChart(page);
  assert.ok(chartAfterEsr.series.some((s) => s.points >= 200), `Expected populated spectrum chart after ESR-only reload, got ${JSON.stringify(chartAfterEsr.series)}`);

  // --- R2b: Clean weight-only external change + Reload MUST invoke LoadWeights and display 0.25 (not stale 1) ---
  await page.getByRole('button', { name: 'Веса', exact: true }).click();
  const weightInput = page.locator('.weight-editor input[aria-label="Вес"]');
  await weightInput.waitFor({ timeout: 10_000 });
  assert.equal(Number(await weightInput.inputValue()), 1, 'Expected initial weight 1 in clean weight editor');

  const weightPath = path.join(workDir, 'weight');
  const origWeightText = await fs.readFile(weightPath, 'utf8');
  await fs.writeFile(weightPath, origWeightText.replaceAll('1.000000', '0.250000'), 'utf8');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await extBanner.waitFor({ timeout: 10_000 });
  assert.ok((await extBanner.innerText()).includes('weight'), 'External banner must list modified weight file');

  const weightCallsBefore = await page.evaluate(() => window.w51.weightCalls);
  await page.getByTestId('external-reload-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="external-change-banner"]'));
  await page.waitForFunction((prev) => window.w51.weightCalls > prev, weightCallsBefore, { timeout: 10_000 });
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('.weight-editor input[aria-label="Вес"]')?.value) - 0.25) < 1e-6, { timeout: 10_000 });

  // --- R3 + stale idle poll race: External weight edit during active foreground calc MUST NOT be hidden
  // by post-run reload OR by a delayed clean idle poll started before the calc! ---
  await page.evaluate(() => {
    const api = window.go.main.App;
    const origCheck = api.CheckExternalChangesForModeling;
    window.__r3Started = false;
    window.__stalePollHeld = false;
    let releaseStalePoll;
    const stalePollGate = new Promise((resolve) => { releaseStalePoll = resolve; });
    window.__releaseStalePoll = releaseStalePoll;
    let releaseRunCheck;
    const runCheckGate = new Promise((resolve) => { releaseRunCheck = resolve; });
    window.__r3Release = releaseRunCheck;
    window.runtime.EventsOnMultiple('run:started', () => { window.__r3Started = true; }, 1);
    let capturedStale = false;
    let gatedRun = false;
    api.CheckExternalChangesForModeling = async (...args) => {
      if (!capturedStale && !window.__r3Started) {
        capturedStale = true;
        const cleanResult = await origCheck(...args);
        window.__stalePollHeld = true;
        await stalePollGate;
        return cleanResult;
      }
      if (!gatedRun && window.__r3Started) {
        gatedRun = true;
        await runCheckGate;
      }
      return origCheck(...args);
    };
  });

  // Start an idle clean poll BEFORE launching calc, hold its clean reply in-flight
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => window.__stalePollHeld === true, { timeout: 10_000 });

  const labelInput = page.locator('#run-label');
  await labelInput.fill('r3-watch');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await page.waitForFunction(() => window.__r3Started === true, { timeout: 30_000 });
  await fs.writeFile(weightPath, origWeightText.replaceAll('1.000000', '0.500000'), 'utf8');
  await page.evaluate(() => window.__r3Release());
  await waitFinished(1);

  await extBanner.waitFor({ timeout: 10_000 });
  assert.ok((await extBanner.innerText()).includes('weight'), 'External weight edit during foreground calc must immediately show external-change banner');

  // Now deliver the pre-run stale clean poll reply -> banner MUST stay visible immediately (without waiting for focus)!
  await page.evaluate(() => window.__releaseStalePoll());
  await page.waitForTimeout(250);
  assert.equal(await extBanner.isVisible(), true, 'Stale clean idle poll resolving after run completion must NEVER hide external-change banner');

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(350);
  assert.equal(await extBanner.isVisible(), true, 'External-change banner from run window must remain visible after focus');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 13 (Wave 5.1, py40): Client jobId prevents same-label foreign hijack during starting (R4) and stale ListActiveJobs cannot resurrect finished jobs (R7)', { timeout: 240_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t, 1280, 800);
  const dirA = await fs.mkdtemp(path.join(artifacts, 'inv-w51-r4a-'));
  const dirB = await fs.mkdtemp(path.join(artifacts, 'inv-w51-r4b-'));
  await prepareFastFitPy40(dirA);
  await prepareFastFitPy40(dirB);
  await openFolder(dirA);

  // Wrap RunSingleCalc to verify client jobId is sent and launch a real concurrent same-label run in dirB BEFORE dirA starts
  await page.evaluate(({ foreignDir }) => {
    const api = window.go.main.App;
    const origCalc = api.RunSingleCalc;
    window.r4Check = { ownJobId: '', stopCalledWith: null };
    let injected = false;
    api.RunSingleCalc = async (req) => {
      if (!injected && req.dir !== foreignDir) {
        injected = true;
        window.r4Check.ownJobId = req.jobId || '';
        await origCalc({ dir: foreignDir, namPath: 'namODFR.nam', label: req.label, ranks: 0 });
        await new Promise((r) => setTimeout(r, 350));
        return origCalc(req);
      }
      return origCalc(req);
    };
  }, { foreignDir: dirB });

  const labelInput = page.locator('#run-label');
  await labelInput.fill('shared-r4');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await waitFinished(2);

  const r4Result = await page.evaluate(() => ({
    ownJobId: window.r4Check.ownJobId,
    finishedIds: window.uxInv.finished.map((e) => e.jobId),
  }));
  assert.match(r4Result.ownJobId, /^[a-z0-9_-]{16,64}$/, `Expected client jobId passed to RunSingleCalc, got "${r4Result.ownJobId}"`);
  assert.ok(r4Result.finishedIds.includes(r4Result.ownJobId), `Expected own jobId in finished events, got ${JSON.stringify(r4Result.finishedIds)}`);
  assert.equal(new Set(r4Result.finishedIds).size, 2, 'Both foreign and own same-label jobs should have distinct jobIds');

  // --- R7: Out-of-order ListActiveJobs responses must NOT resurrect completed job in ActiveJobsPill ---
  await page.evaluate(() => {
    const api = window.go.main.App;
    const origList = api.ListActiveJobs;
    let callCount = 0;
    window.r7Resolvers = [];
    api.ListActiveJobs = () => {
      callCount++;
      if (callCount <= 2) {
        return new Promise((resolve) => { window.r7Resolvers.push(resolve); });
      }
      return origList();
    };
  });

  await page.evaluate(({ dir }) => window.go.main.App.RunSingleCalc({ dir, namPath: 'namODFR.nam', label: 'r7-order', ranks: 0 }), { dir: dirA });
  await waitFinished(3);
  await page.waitForFunction(() => window.r7Resolvers.length >= 2, { timeout: 10_000 });

  // Resolve newer call (#2) with [] FIRST, then resolve older call (#1) with a stale running job
  await page.evaluate(() => { window.r7Resolvers[1]([]); });
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    window.r7Resolvers[0]([{
      jobId: 'stale-job-id', dir: 'C:/stale', namPath: 'namODFR.nam', label: 'r7-order',
      mode: 'calc', ranks: 0, status: 'running', startedAt: new Date().toISOString(),
    }]);
  });
  await page.waitForTimeout(150);

  assert.equal(await page.locator('[data-testid="active-jobs-btn"]').count(), 0, 'Older ListActiveJobs response must NOT resurrect a finished job in ActiveJobsPill');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 14 (NAM Task Builder): Empty folder 4-workflow hub, series creation from base PAR + real calc, and multi-task save-as-new NAM from WorkspaceTab button', { timeout: 240_000 }, async (t) => {
  const { page, errors, setTheme, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1280, 800);

  // --- Workflow 4: Empty folder shows 4-workflow hub ---
  const emptyDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-empty-'));
  await setTheme('light');
  await openFolder(emptyDir, false);
  await page.getByTestId('empty-workspace-hub').waitFor({ timeout: 10_000 });
  await page.getByTestId('empty-open-builder').waitFor();
  await page.getByTestId('empty-create-starter').waitFor();
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'nam-empty-hub-light-1280.png') });

  // --- Workflow 3: Angular series folder with 3 ESRs and only 1 base PAR (no NAM) ---
  const seriesDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-series-'));
  const lcflSrc = path.join(fixtures, 'lc-fl');
  for (const rel of ['data/000.esr', 'data/010.esr', 'data/020.esr', 'params/000.par']) {
    const dest = path.join(seriesDir, path.basename(rel));
    await fs.copyFile(path.join(lcflSrc, rel), dest);
  }
  const origBasePar = await fs.readFile(path.join(seriesDir, '000.par'));

  await openFolder(seriesDir, false);
  await page.getByTestId('folder-ready-card').waitFor({ timeout: 10_000 });
  await page.getByTestId('folder-quick-series').click();

  const dialog = page.getByTestId('nam-builder-dialog');
  await dialog.waitFor({ timeout: 10_000 });
  await page.getByTestId('nam-layout-subfolders').click();
  await page.getByTestId('nam-task-odftype').selectOption('2');
  const planned = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(planned.includes('params/spec_2.par') && planned.includes('params/spec_3.par') && planned.includes('ODF.par'), `Expected missing series files planned under params/spec_N.par, got: ${planned}`);
  const preview = await page.getByTestId('nam-builder-preview').innerText();
  assert.ok(
    preview.includes('000.esr')
    && preview.includes('020.esr')
    && preview.includes('Result_params/spec_1.par')
    && preview.includes('Result_data/spec_3.dat')
    && preview.includes('Result_ODF/ODFres.par'),
    `Unexpected single-task subfolder preview: ${preview}`,
  );
  assert.ok(!/start|finish|result\.par|result\.dat/i.test(preview), `Single-task subfolder preview must use spec_1/spec_2 without start/finish: ${preview}`);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'nam-builder-series-light-1280.png') });

  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });
  await page.getByTestId('workspace-nam-builder').waitFor({ timeout: 10_000 });

  // Verify base 000.par untouched and new params/spec_2.par, params/spec_3.par, ODF.par, namODFR.nam created
  assert.equal(Buffer.compare(await fs.readFile(path.join(seriesDir, '000.par')), origBasePar), 0, 'Existing 000.par must not be overwritten');
  for (const name of ['params/spec_2.par', 'params/spec_3.par', 'ODF.par', 'namODFR.nam']) {
    await fs.access(path.join(seriesDir, name));
  }

  // Zero false-positive external-change banner on focus
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(350);
  assert.equal(await page.locator('[data-testid="external-change-banner"]').count(), 0, 'Builder creation must not trigger external-change banner');

  // --- Workflows 1 & 2 + A1/A2/A3: Existing 1-ESR NAM -> presets work with 1 ESR + subfolders task1/task2 start/result + real calc ---
  const pyDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-multi-'));
  await prepareFastFitPy40(pyDir);
  const origRootStartPar = await fs.readFile(path.join(pyDir, 'start.par'));
  await setTheme('dark');
  await openFolder(pyDir, false);
  await page.getByTestId('workspace-prep-esr-0-0').waitFor();
  await page.getByTestId('workspace-nam-builder').click();
  await dialog.waitFor({ timeout: 10_000 });

  // A1: 1-ESR folder shows count badge and clicking "Серия спектров" creates 2 slots + hint
  assert.equal((await page.getByTestId('nam-folder-esr-count').innerText()).trim(), '1 .esr');
  await page.getByTestId('nam-mode-series').click();
  await page.getByTestId('nam-spectrum-row-1').waitFor();
  await page.getByTestId('nam-preset-hint').waitFor();

  // A3: Single task in subfolders uses spec_1 without start/finish in output names
  await page.getByTestId('nam-mode-single').click();
  await page.getByTestId('nam-layout-subfolders').click();
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-testid="nam-builder-preview"]')?.textContent ?? '';
    return text.includes('Result_params/spec_1.par') && text.includes('Result_data/spec_1.dat') && text.includes('Result_ODF/ODFres.par');
  }, { timeout: 10_000 });

  // A1 + A2: Clicking "Несколько задач" in subfolders on 1-ESR folder builds task1/task2 with start/result + auto-fills start.par template!
  await page.getByTestId('nam-mode-multi').click();
  await page.getByTestId('nam-task-tab-1').waitFor();
  await page.getByTestId('nam-preset-hint').waitFor();
  assert.equal(await page.getByTestId('nam-par-template-input').inputValue(), 'start.par', 'Expected auto-filled start.par template for task1/start.par & task2/start.par');
  const plannedMulti = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(plannedMulti.includes('task1/start.par') && plannedMulti.includes('task2/start.par'), `Expected task1/start.par & task2/start.par planned, got: ${plannedMulti}`);
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-testid="nam-builder-preview"]')?.textContent ?? '';
    return text.includes('task1/start.par')
      && text.includes('task1/result.par')
      && text.includes('task1/result.dat')
      && text.includes('task1/ODFres.par')
      && text.includes('task2/start.par')
      && text.includes('task2/result.par')
      && text.includes('task2/result.dat')
      && text.includes('task2/ODFres.par');
  }, { timeout: 10_000 });

  await page.getByTestId('nam-target-new').click();
  await page.getByTestId('nam-filename-input').fill('nam_2tasks.nam');
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'nam-builder-multi-dark-1280.png') });

  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });
  await page.waitForFunction(() => {
    const sel = document.querySelector('[data-testid="workspace-nam-select"]');
    return Boolean(sel && sel.value.endsWith('nam_2tasks.nam'));
  }, { timeout: 10_000 });
  assert.equal(Buffer.compare(await fs.readFile(path.join(pyDir, 'start.par')), origRootStartPar), 0, 'Root start.par must remain untouched');
  await fs.access(path.join(pyDir, 'task1', 'start.par'));
  await fs.access(path.join(pyDir, 'task2', 'start.par'));
  await page.screenshot({ path: path.join(artifacts, 'nam-workspace-button-dark-1280.png') });

  // Switch to modeling and run real calc on newly created 2-task subfolder NAM!
  await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
  await page.locator('.spectrum-panel').waitFor();
  const labelInput = page.locator('#run-label');
  await labelInput.fill('built-2t');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);
  // Settings persist across browser contexts on the shared desktop backend.
  await setTheme('light');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 15 (Wave 5.3.1, NAM Builder safeguards B1/B2/B3/B5): Pending recovery draft survives Builder save, unsaved weights prompt and survive Cancel, same-basename subdir ESRs generate unique PARs + pass real calc, and custom output paths survive adding tasks', { timeout: 240_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t, 1280, 800);

  // --- B1: Pending recovery draft A must survive opening & saving NAM in Builder ---
  const pyDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-b1b2-'));
  await prepareFastFitPy40(pyDir);
  await openFolder(pyDir);

  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.fill(String((origShift + 4.25).toFixed(4)));
  await shiftInput.press('Enter');
  await page.waitForTimeout(1000); // Allow debounced SaveDraftCache to persist draft A

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await page.evaluate(() => {
    window.uxInv = { finished: [], calcCalls: 0, fitCalls: 0, compareCalls: 0 };
    window.runtime.EventsOnMultiple('run:finished', (ev) => window.uxInv.finished.push(ev), -1);
  });

  await openFolder(pyDir, false);
  const draftBanner = page.getByTestId('draft-recovery-banner');
  await draftBanner.waitFor({ timeout: 10_000 });

  await page.getByTestId('workspace-nam-builder').click();
  const dialog = page.getByTestId('nam-builder-dialog');
  await dialog.waitFor({ timeout: 10_000 });
  await page.getByTestId('nam-dup-task').click();
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });
  await page.waitForTimeout(350);

  const cachedAfterB1 = await page.evaluate(
    ({ dir }) => window.go.main.App.LoadDraftCache(dir, 'namODFR.nam'),
    { dir: pyDir },
  );
  assert.ok(cachedAfterB1, 'B1: BuildNamWorkspace must NOT delete unreviewed pending recovery draft A');
  await draftBanner.waitFor({ timeout: 10_000 });
  assert.equal(await draftBanner.getAttribute('data-stale'), 'true', 'B1: Pending recovery draft A must remain visible and marked stale after NAM update');

  // Explicitly discard draft A before B2
  await page.getByTestId('draft-discard-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="draft-recovery-banner"]'));

  // --- B2: Unsaved weight edit triggers ConfirmDialog on Builder click and survives Cancel ---
  await page.locator('.nav-tabs').getByRole('button', { name: 'Моделирование', exact: true }).click();
  await page.locator('.spectrum-panel').waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Веса', exact: true }).click();
  const weightInput = page.locator('.weight-editor input[aria-label="Вес"]');
  await weightInput.waitFor({ timeout: 10_000 });
  await weightInput.fill('0.37');
  await weightInput.press('Enter');
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('.weight-editor input[aria-label="Вес"]')?.value) - 0.37) < 1e-6);

  await page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
  await page.getByTestId('workspace-nam-builder').click();
  const confirmDialog = page.getByTestId('confirm-dialog');
  await confirmDialog.waitFor({ timeout: 10_000 });
  await page.getByTestId('confirm-dialog-cancel').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"][open]'));
  assert.equal(await page.locator('[data-testid="nam-builder-dialog"][open]').count(), 0, 'B2: Cancelling unsaved-weights confirmation must not open Builder');

  const ensureWeightEditorVisible = async () => {
    await page.locator('.nav-tabs').getByRole('button', { name: 'Моделирование', exact: true }).click();
    await page.locator('.spectrum-panel').waitFor({ timeout: 10_000 });
    if (!(await weightInput.isVisible())) {
      await page.getByRole('button', { name: 'Веса', exact: true }).click();
    }
    await weightInput.waitFor({ timeout: 10_000 });
  };

  await ensureWeightEditorVisible();
  assert.ok(Math.abs(Number(await weightInput.inputValue()) - 0.37) < 1e-6, 'B2: Unsaved weight 0.37 must survive cancelling Builder confirmation');

  // Also verify confirming discard warning then cancelling inside Builder still preserves 0.37
  await page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
  await page.getByTestId('workspace-nam-builder').click();
  await confirmDialog.waitFor({ timeout: 10_000 });
  await page.getByTestId('confirm-dialog-ok').click();
  await dialog.waitFor({ timeout: 10_000 });
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'));
  await ensureWeightEditorVisible();
  assert.ok(Math.abs(Number(await weightInput.inputValue()) - 0.37) < 1e-6, 'B2: Unsaved weight 0.37 must survive cancelling inside Builder');

  // --- B3: Same-basename ESRs in roomA/ and roomB/ generate distinct PARs and pass real ODFR5_serial calc ---
  const subDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-b3-'));
  await fs.mkdir(path.join(subDir, 'roomA'), { recursive: true });
  await fs.mkdir(path.join(subDir, 'roomB'), { recursive: true });
  const srcEsr = path.join(fixtures, 'lc-fl', 'data', '000.esr');
  await fs.copyFile(srcEsr, path.join(subDir, 'roomA', 'sample.esr'));
  await fs.copyFile(srcEsr, path.join(subDir, 'roomB', 'sample.esr'));

  // Navigate to subDir (accepting the unsaved weights discard prompt from pyDir)
  await page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
  const pathInput = page.locator('.path-input');
  await pathInput.fill(subDir);
  await pathInput.press('Enter');
  await confirmDialog.waitFor({ timeout: 10_000 });
  await page.getByTestId('confirm-dialog-ok').click();
  await page.waitForFunction((expected) => document.querySelector('.status-bar .status-file')?.title === expected, subDir);

  await page.getByTestId('folder-ready-card').waitFor({ timeout: 10_000 });
  await page.getByTestId('folder-quick-series').click();
  await dialog.waitFor({ timeout: 10_000 });
  const plannedB3 = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(
    plannedB3.includes('roomA/sample.par') && plannedB3.includes('roomB/sample.par') && plannedB3.includes('ODF.par'),
    `B3: Expected distinct roomA/sample.par and roomB/sample.par in planned creates, got: ${plannedB3}`,
  );
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });
  await fs.access(path.join(subDir, 'roomA', 'sample.par'));
  await fs.access(path.join(subDir, 'roomB', 'sample.par'));

  await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
  await page.locator('.spectrum-panel').waitFor({ timeout: 10_000 });
  const labelInput = page.locator('#run-label');
  await labelInput.fill('b3-series');
  await labelInput.press('Enter');
  await page.waitForTimeout(150);
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);

  // --- B5: Adding a task in Builder preserves existing task's custom output path verbatim ---
  const customDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-b5-'));
  await prepareFastFitPy40(customDir);
  await fs.copyFile(path.join(customDir, 'hgo-040.esr'), path.join(customDir, 'second.esr'));
  const customNamPath = path.join(customDir, 'namODFR.nam');
  const origNam = await fs.readFile(customNamPath, 'utf8');
  const customNam = origNam.replace(/\bres\.dat\b/i, "'kept/custom-result.dat'");
  assert.ok(customNam.includes('kept/custom-result.dat'), 'Setup failed: expected custom output in namODFR.nam');
  await fs.writeFile(customNamPath, customNam, 'utf8');

  await openFolder(customDir, false);
  await page.getByTestId('workspace-nam-builder').click();
  await dialog.waitFor({ timeout: 10_000 });
  await page.getByTestId('nam-add-task').click();
  await page.getByTestId('nam-task-tab-1').waitFor();
  const previewB5 = await page.getByTestId('nam-builder-preview').innerText();
  assert.ok(previewB5.includes('kept/custom-result.dat'), `B5: Preview lost custom output path after +Task: ${previewB5}`);
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });

  const savedNamB5 = await fs.readFile(customNamPath, 'utf8');
  assert.ok(savedNamB5.includes('kept/custom-result.dat'), `B5: Saved NAM lost custom output path: ${savedNamB5}`);

  // --- C1: Partial local PAR (only roomB/sample.par exists) keeps roomB/sample.par on roomB/sample.esr and creates roomA/sample.par ---
  const partialDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-c1-'));
  await fs.mkdir(path.join(partialDir, 'roomA'), { recursive: true });
  await fs.mkdir(path.join(partialDir, 'roomB'), { recursive: true });
  const makeRangeEsr = (low, high) => {
    const lines = ['# test ESR', 'Freq. = 9.420000', 'Spectr:'];
    for (let i = 0; i < 32; i++) {
      const h = low + ((high - low) * i) / 31;
      lines.push(`${h.toFixed(4)} 0.01`);
    }
    return `${lines.join('\n')}\n`;
  };
  await fs.writeFile(path.join(partialDir, 'roomA', 'sample.esr'), makeRangeEsr(3300, 3340), 'utf8');
  await fs.writeFile(path.join(partialDir, 'roomB', 'sample.esr'), makeRangeEsr(3430, 3470), 'utf8');
  const tplParSrc = await fs.readFile(path.join(fixtures, 'lc-fl', 'params', '000.par'), 'utf8');
  const roomBParPath = path.join(partialDir, 'roomB', 'sample.par');
  await fs.writeFile(roomBParPath, tplParSrc, 'utf8');
  const roomBParBefore = await fs.readFile(roomBParPath);

  await openFolder(partialDir, false);
  await page.getByTestId('folder-ready-card').waitFor({ timeout: 10_000 });
  await page.getByTestId('folder-quick-series').click();
  await dialog.waitFor({ timeout: 10_000 });
  const plannedC1 = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(plannedC1.includes('roomA/sample.par'), `C1: Expected roomA/sample.par in planned creates, got: ${plannedC1}`);
  assert.ok(!plannedC1.includes('roomB/sample_2.par'), `C1: roomB/sample.esr must NOT be pushed to roomB/sample_2.par: ${plannedC1}`);
  const previewC1 = await page.getByTestId('nam-builder-preview').innerText();
  assert.ok(
    /'roomA\/sample\.par'.*'roomA\/sample\.esr'/.test(previewC1)
    && /'roomB\/sample\.par'.*'roomB\/sample\.esr'/.test(previewC1),
    `C1: Preview must bind roomA->roomA and roomB->roomB, got:\n${previewC1}`,
  );
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });
  await fs.access(path.join(partialDir, 'roomA', 'sample.par'));
  assert.equal(Buffer.compare(await fs.readFile(roomBParPath), roomBParBefore), 0, 'C1: Existing roomB/sample.par must stay untouched');
  const savedNamC1 = await fs.readFile(path.join(partialDir, 'namODFR.nam'), 'utf8');
  assert.ok(
    /'roomA\/sample\.par'.*'roomA\/sample\.esr'/.test(savedNamC1)
    && /'roomB\/sample\.par'.*'roomB\/sample\.esr'/.test(savedNamC1),
    `C1: Saved NAM has wrong PAR/ESR pairing:\n${savedNamC1}`,
  );

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 16 (Box zoom & parameter labels, py40): 2D rectangular box-zoom fills full spectrum (X+Y), survives Calc, G<->g switch and reload, resets on double-click, and clarified parameter names render cleanly', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-box-zoom-'));
  await prepareFastFitPy40(workDir);
  await openFolder(workDir);

  const inspectXY = async () => page.locator('.spectrum-panel .chart').evaluate(async (element) => {
    const moduleUrl = performance.getEntriesByType('resource').find(({ name }) => name.includes('/echarts_core.js?'))?.name;
    const { getInstanceByDom } = await import(moduleUrl);
    const chart = getInstanceByDom(element);
    const opt = chart.getOption();
    const dzX = opt.dataZoom?.[0] ?? {};
    const dzY = opt.dataZoom?.[1] ?? {};
    const rect = element.getBoundingClientRect();
    const xLeft = chart.convertFromPixel({ xAxisIndex: 0 }, 80);
    const xRight = chart.convertFromPixel({ xAxisIndex: 0 }, Math.max(120, rect.width - 26));
    const yTop = chart.convertFromPixel({ yAxisIndex: 0 }, 30);
    const yBottom = chart.convertFromPixel({ yAxisIndex: 0 }, Math.max(80, rect.height - 56));
    return {
      xStart: dzX.start ?? 0,
      xEnd: dzX.end ?? 100,
      yStart: dzY.start ?? 0,
      yEnd: dzY.end ?? 100,
      minX: Math.min(xLeft, xRight),
      maxX: Math.max(xLeft, xRight),
      minY: Math.min(yTop, yBottom),
      maxY: Math.max(yTop, yBottom),
    };
  });

  // Verify clarified parameter titles and sub-labels in Russian UI
  const paramText = await page.locator('.parameter-panel').innerText();
  for (const expected of ['Основные параметры', 'Gauss', 'Lorentz', 'g-фактор', 'gₓₓ', 'Wₓₓ', 'Сдвиг (Shift)', 'GibX (⊥)', 'Lbl (свёртка)']) {
    assert.ok(paramText.includes(expected), `Expected parameter panel to show "${expected}"`);
  }
  await assertNoHorizontalOverflow();

  const initial = await inspectXY();
  assert.ok(initial.xEnd - initial.xStart > 99 && initial.yEnd - initial.yStart > 99, `Expected full initial range, got ${JSON.stringify(initial)}`);

  // Activate Box Zoom button and verify axisPointer / vertical cursor line is disabled in box-zoom mode
  const boxBtn = page.getByTestId('box-zoom-toggle');
  await boxBtn.click();
  assert.equal(await boxBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.chart[data-box-zoom]').count(), 1);
  const pointerDisabled = await page.locator('.spectrum-panel .chart').evaluate(async (element) => {
    const moduleUrl = performance.getEntriesByType('resource').find(({ name }) => name.includes('/echarts_core.js?'))?.name;
    const { getInstanceByDom } = await import(moduleUrl);
    const opt = getInstanceByDom(element).getOption();
    return {
      tooltipShow: opt.tooltip?.[0]?.show,
      axisPointerShow: opt.axisPointer?.[0]?.show,
      xAxisPointerShow: opt.xAxis?.[0]?.axisPointer?.show,
    };
  });
  assert.deepEqual(pointerDisabled, { tooltipShow: false, axisPointerShow: false, xAxisPointerShow: false },
    `Expected axisPointer & tooltip disabled in box-zoom mode, got ${JSON.stringify(pointerDisabled)}`);

  const plotBox = await page.locator('.spectrum-panel .chart').boundingBox();
  assert.ok(plotBox && plotBox.width > 250 && plotBox.height > 200);
  const startX = plotBox.x + 74 + (plotBox.width - 94) * 0.28;
  const endX = plotBox.x + 74 + (plotBox.width - 94) * 0.64;
  const startY = plotBox.y + 24 + (plotBox.height - 74) * 0.25;
  const endY = plotBox.y + 24 + (plotBox.height - 74) * 0.68;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 6 });
  await page.getByTestId('box-zoom-rect').waitFor({ timeout: 5_000 });
  const badgeText = await page.getByTestId('box-zoom-rect').innerText();
  assert.ok(badgeText.includes('Гс'), `Expected field range badge while dragging zoom box, got: "${badgeText}"`);
  await page.screenshot({ path: path.join(artifacts, 'box-zoom-selecting-1360.png') });
  await page.mouse.up();
  await page.waitForTimeout(250);

  const zoomed = await inspectXY();
  assert.ok(zoomed.xEnd - zoomed.xStart < 55, `Expected X axis zoomed tightly by box, got [${zoomed.xStart}, ${zoomed.xEnd}]`);
  assert.ok(zoomed.yEnd - zoomed.yStart < 65, `Expected Y axis zoomed tightly by box, got [${zoomed.yStart}, ${zoomed.yEnd}]`);
  await page.screenshot({ path: path.join(artifacts, 'box-zoom-zoomed-1360.png') });

  // Run real Calc -> BOTH X and Y box-zoom bounds MUST survive!
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);
  const afterCalc = await inspectXY();
  assert.ok(Math.abs(afterCalc.minX - zoomed.minX) < 1.5 && Math.abs(afterCalc.maxX - zoomed.maxX) < 1.5,
    `X box-zoom must survive Calc: before=${JSON.stringify(zoomed)} after=${JSON.stringify(afterCalc)}`);
  assert.ok(afterCalc.yEnd - afterCalc.yStart < 65,
    `Y box-zoom must survive Calc: before=${JSON.stringify(zoomed)} after=${JSON.stringify(afterCalc)}`);

  // Switch G -> mT -> G -> BOTH X and Y box-zoom bounds MUST survive!
  const axisGroup = page.locator('.field-axis-control .segmented');
  await axisGroup.getByRole('button', { name: 'мТл', exact: true }).click();
  await page.waitForTimeout(200);
  await axisGroup.getByRole('button', { name: 'Гс', exact: true }).click();
  await page.waitForTimeout(200);
  const afterAxis = await inspectXY();
  assert.ok(Math.abs(afterAxis.minX - zoomed.minX) < 2.0 && Math.abs(afterAxis.maxX - zoomed.maxX) < 2.0,
    `X box-zoom must survive G -> mT -> G: before=${JSON.stringify(zoomed)} after=${JSON.stringify(afterAxis)}`);
  assert.ok(afterAxis.yEnd - afterAxis.yStart < 65,
    `Y box-zoom must survive G -> mT -> G: after=${JSON.stringify(afterAxis)}`);

  // Reload page -> BOTH X and Y box-zoom bounds MUST restore from viewStore!
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  await ensureRu(page);
  await openFolder(workDir);
  await page.waitForTimeout(300);
  const afterReload = await inspectXY();
  assert.ok(Math.abs(afterReload.minX - zoomed.minX) < 2.0 && Math.abs(afterReload.maxX - zoomed.maxX) < 2.0,
    `X box-zoom must survive reload: before=${JSON.stringify(zoomed)} after=${JSON.stringify(afterReload)}`);
  assert.ok(afterReload.yEnd - afterReload.yStart < 65,
    `Y box-zoom must survive reload: after=${JSON.stringify(afterReload)}`);

  // Double-click inside plot resets BOTH X and Y back to 100%!
  await page.mouse.dblclick((startX + endX) / 2, (startY + endY) / 2);
  await page.waitForTimeout(250);
  const afterDblClick = await inspectXY();
  assert.ok(afterDblClick.xEnd - afterDblClick.xStart > 99 && afterDblClick.yEnd - afterDblClick.yStart > 99,
    `Double-click must reset both X and Y zoom, got ${JSON.stringify(afterDblClick)}`);

  // Shift+drag works even when box-zoom button is OFF!
  assert.equal(await page.getByTestId('box-zoom-toggle').getAttribute('aria-pressed'), 'false');
  await page.keyboard.down('Shift');
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.waitForTimeout(250);
  const afterShiftDrag = await inspectXY();
  assert.ok(afterShiftDrag.xEnd - afterShiftDrag.xStart < 55 && afterShiftDrag.yEnd - afterShiftDrag.yStart < 65,
    `Shift+drag must apply 2D box-zoom even when button is off, got ${JSON.stringify(afterShiftDrag)}`);

  // Reset Zoom button resets both X and Y cleanly
  await page.getByTestId('reset-zoom-btn').click();
  await page.waitForTimeout(250);
  const afterResetBtn = await inspectXY();
  assert.ok(afterResetBtn.xEnd - afterResetBtn.xStart > 99 && afterResetBtn.yEnd - afterResetBtn.yStart > 99,
    `Reset zoom button must restore both X and Y to full range, got ${JSON.stringify(afterResetBtn)}`);

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 17 (NAM Builder N1/N2 model preservation): Subfolder switch keeps distinct Task A & B models, duplicating Task B preserves B regardless of order, and unrelated task3/start.par on disk is never hijacked', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-nam-n1n2-'));
  await prepareFastFitPy40(workDir);

  const baseParText = await fs.readFile(path.join(workDir, 'start.par'), 'utf8');
  await fs.rm(path.join(workDir, 'start.par'));

  // Helper to customize Shift, Psi, ShiftExp, and KeySpExp in a real py40 PAR file via Go Parse/Preview or direct line edit
  const makeVariantPar = async (relPath, shiftVal, psiVal, shiftExpVal, keySpExpVal) => {
    const abs = path.join(workDir, relPath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    // Read through Go OpenWorkspace/PreviewParText later OR mutate exact numeric tokens via regex on PAR text:
    // First line: "N  B0  FieldI  FieldF  KeyIparm  ShiftExp  KeySpExp"
    // Site block contains "Shift ..." and "Angles ..." — even cleaner: use Go PreviewParText from page!
    await fs.writeFile(abs, baseParText, 'utf8');
    return { abs, shiftVal, psiVal, shiftExpVal, keySpExpVal };
  };

  // Start with a minimal 2-task flat NAM pointing to a.par and b.par (plus unrelated task3/start.par on disk)
  await makeVariantPar('a.par', 11, 15, 1.25, 1);
  await makeVariantPar('b.par', 22, 42, -2.5, 0);
  await makeVariantPar('task3/start.par', 33, 77, 0.5, -1);

  const flatNam = [
    '1',
    "'ODF.par', 'ODFres_t1.par', 1",
    "'a.par', 'a_res.par', 'hgo-040.esr', 'a_res.dat', 0",
    '2',
    "'ODF.par', 'ODFres_t2.par', 1",
    "'b.par', 'b_res.par', 'hgo-040.esr', 'b_res.dat', 0",
    'end',
    '',
  ].join('\n');
  await fs.writeFile(path.join(workDir, 'namODFR.nam'), flatNam, 'utf8');

  // Open workspace once so we can use Go's exact PreviewParText to write valid a.par (Shift=11), b.par (Shift=22), task3/start.par (Shift=33)
  await openFolder(workDir, false);
  const variants = await page.evaluate(async ({ dir }) => {
    const snap = await window.go.main.App.OpenWorkspace(dir, 'namODFR.nam');
    const base = structuredClone(snap.tasks[0].pars[0]);
    const render = async (shiftVal, psiVal, shiftExpVal, keySpExpVal) => {
      const p = structuredClone(base);
      p.shiftExp = shiftExpVal;
      p.keySpExp = keySpExpVal;
      p.sites[0].shift.value = shiftVal;
      p.sites[0].angles[1].value = psiVal;
      return window.go.main.App.PreviewParText(p);
    };
    return {
      a: await render(11, 15, 1.25, 1),
      b: await render(22, 42, -2.5, 0),
      foreign: await render(33, 77, 0.5, -1),
    };
  }, { dir: workDir });

  await fs.writeFile(path.join(workDir, 'a.par'), variants.a, 'utf8');
  await fs.writeFile(path.join(workDir, 'b.par'), variants.b, 'utf8');
  await fs.writeFile(path.join(workDir, 'task3', 'start.par'), variants.foreign, 'utf8');
  const origA = await fs.readFile(path.join(workDir, 'a.par'));
  const origB = await fs.readFile(path.join(workDir, 'b.par'));
  const origForeign = await fs.readFile(path.join(workDir, 'task3', 'start.par'));

  // Also prepare a subfolder-output NAM whose inputs still point directly to a.par & b.par
  const subExistingNam = [
    '1',
    "'ODF.par', 'task1/ODFres.par', 1",
    "'a.par', 'task1/result.par', 'hgo-040.esr', 'task1/result.dat', 0",
    '2',
    "'ODF.par', 'task2/ODFres.par', 1",
    "'b.par', 'task2/result.par', 'hgo-040.esr', 'task2/result.dat', 0",
    'end',
    '',
  ].join('\n');
  await fs.writeFile(path.join(workDir, 'nam_sub_existing.nam'), subExistingNam, 'utf8');

  const readParSummary = async (namFile) => page.evaluate(async ({ dir, nam }) => {
    const snap = await window.go.main.App.OpenWorkspace(dir, nam);
    return snap.tasks.map((tk, idx) => ({
      task: idx + 1,
      parIn: snap.nam.tasks[idx].spectra[0].parIn,
      shift: tk.pars[0].sites[0].shift.value,
      psi: tk.pars[0].sites[0].angles[1].value,
      shiftExp: tk.pars[0].shiftExp,
      keySpExp: tk.pars[0].keySpExp,
    }));
  }, { dir: workDir, nam: namFile });

  // --- Scenario 1 (N1 layout switch): flat a.par(11) + b.par(22) -> click "По подпапкам" -> Save as nam_subfolders.nam ---
  await openFolder(workDir, false);
  await page.getByTestId('workspace-nam-builder').click();
  const dialog = page.getByTestId('nam-builder-dialog');
  await dialog.waitFor({ timeout: 10_000 });

  await page.getByTestId('nam-layout-subfolders').click();
  const plannedSub = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(plannedSub.includes('task1/start.par') && plannedSub.includes('a.par'), `Expected task1/start.par <- a.par in planned creates, got: ${plannedSub}`);
  assert.ok(plannedSub.includes('task2/start.par') && plannedSub.includes('b.par'), `Expected task2/start.par <- b.par in planned creates, got: ${plannedSub}`);
  assert.equal(await page.getByTestId('nam-builder-submit').isDisabled(), false, 'Subfolder switch with per-task sources must be ready to save');

  await page.getByTestId('nam-target-new').click();
  await page.getByTestId('nam-filename-input').fill('nam_subfolders.nam');
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });

  const subModels = await readParSummary('nam_subfolders.nam');
  assert.equal(subModels.length, 2);
  assert.deepEqual(subModels[0], { task: 1, parIn: 'task1/start.par', shift: 11, psi: 15, shiftExp: 1.25, keySpExp: 1 });
  assert.deepEqual(subModels[1], { task: 2, parIn: 'task2/start.par', shift: 22, psi: 42, shiftExp: -2.5, keySpExp: 0 });

  // --- Scenario 2 & 3 (N1 duplicate B + N2 foreign task3/start.par Shift=33 on disk) ---
  await page.getByTestId('workspace-nam-select').selectOption({ label: 'nam_sub_existing.nam' });
  await page.waitForFunction(() => document.querySelector('[data-testid="workspace-nam-select"]')?.value?.endsWith('nam_sub_existing.nam'), { timeout: 10_000 });
  await page.getByTestId('workspace-nam-builder').click();
  await dialog.waitFor({ timeout: 10_000 });

  // Select Task 2 (b.par, Shift=22) and click Duplicate Task!
  await page.getByTestId('nam-task-tab-1').click();
  await page.getByTestId('nam-dup-task').click();
  await page.getByTestId('nam-task-tab-2').waitFor();

  // Task 3 MUST NOT hijack foreign task3/start.par (Shift=33); it must choose task3/start_2.par with status "Создастся" and source b.par!
  const task3ParInput = dialog.locator('[data-testid="nam-spectrum-row-0"] input[aria-label*="PAR"]');
  assert.equal(await task3ParInput.inputValue(), 'task3/start_2.par', 'N2: Duplicate must skip unrelated existing task3/start.par on disk');
  const task3ParChip = dialog.locator('[data-testid="nam-spectrum-row-0"] .nam-status-chip').nth(1);
  assert.equal(await task3ParChip.getAttribute('data-state'), 'create', 'N2: Task 3 PAR must show "Создастся", never false "Найден"');
  const plannedDup = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(plannedDup.includes('task3/start_2.par') && plannedDup.includes('b.par'), `Expected task3/start_2.par <- b.par, got: ${plannedDup}`);

  await page.getByTestId('nam-target-new').click();
  await page.getByTestId('nam-filename-input').fill('nam_dup_b.nam');
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'nam-builder-n1-n2-preserved-1280.png') });

  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });

  const dupModels = await readParSummary('nam_dup_b.nam');
  assert.equal(dupModels.length, 3);
  assert.deepEqual(dupModels[0], { task: 1, parIn: 'a.par', shift: 11, psi: 15, shiftExp: 1.25, keySpExp: 1 });
  assert.deepEqual(dupModels[1], { task: 2, parIn: 'b.par', shift: 22, psi: 42, shiftExp: -2.5, keySpExp: 0 });
  assert.deepEqual(dupModels[2], { task: 3, parIn: 'task3/start_2.par', shift: 22, psi: 42, shiftExp: -2.5, keySpExp: 0 });

  // Originals a.par, b.par, AND unrelated foreign task3/start.par (Shift=33) must remain byte-for-byte untouched!
  assert.equal(Buffer.compare(await fs.readFile(path.join(workDir, 'a.par')), origA), 0, 'a.par must stay untouched');
  assert.equal(Buffer.compare(await fs.readFile(path.join(workDir, 'b.par')), origB), 0, 'b.par must stay untouched');
  assert.equal(Buffer.compare(await fs.readFile(path.join(workDir, 'task3', 'start.par')), origForeign), 0, 'Foreign task3/start.par must stay untouched');

  // --- Scenario 4 (N1b: clear PAR input via Ctrl+A + Backspace, then type custom new path) ---
  await page.getByTestId('workspace-nam-select').selectOption({ label: 'nam_sub_existing.nam' });
  await page.waitForFunction(() => document.querySelector('[data-testid="workspace-nam-select"]')?.value?.endsWith('nam_sub_existing.nam'), { timeout: 10_000 });
  await page.getByTestId('workspace-nam-builder').click();
  await dialog.waitFor({ timeout: 10_000 });

  await page.getByTestId('nam-task-tab-1').click();
  await page.getByTestId('nam-dup-task').click();
  await page.getByTestId('nam-task-tab-2').waitFor();

  const customParInput = dialog.locator('[data-testid="nam-spectrum-row-0"] input[aria-label*="PAR"]');
  await customParInput.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  assert.equal(await customParInput.inputValue(), '');
  await page.keyboard.type('task3/custom_b.par');

  const plannedN1b = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(plannedN1b.includes('task3/custom_b.par') && plannedN1b.includes('b.par'), `N1b: Expected task3/custom_b.par <- b.par after clear+retype, got: ${plannedN1b}`);

  await page.getByTestId('nam-target-new').click();
  await page.getByTestId('nam-filename-input').fill('nam_n1b.nam');
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });

  const n1bModels = await readParSummary('nam_n1b.nam');
  assert.deepEqual(n1bModels[2], { task: 3, parIn: 'task3/custom_b.par', shift: 22, psi: 42, shiftExp: -2.5, keySpExp: 0 });

  // --- Scenario 5 (N2b: foreign task3/start.par appears on disk mid-dialog -> Rescan flags Conflict instead of hijacking -> rename preserves b.par!) ---
  await fs.rm(path.join(workDir, 'task3'), { recursive: true, force: true });
  await openFolder(workDir, false);
  await page.getByTestId('workspace-nam-select').selectOption({ label: 'nam_sub_existing.nam' });
  await page.waitForFunction(() => document.querySelector('[data-testid="workspace-nam-select"]')?.value?.endsWith('nam_sub_existing.nam'), { timeout: 10_000 });
  await page.getByTestId('workspace-nam-builder').click();
  await dialog.waitFor({ timeout: 10_000 });

  await page.getByTestId('nam-task-tab-1').click();
  await page.getByTestId('nam-dup-task').click();
  await page.getByTestId('nam-task-tab-2').waitFor();
  assert.equal(await dialog.locator('[data-testid="nam-spectrum-row-0"] input[aria-label*="PAR"]').inputValue(), 'task3/start.par');

  // Drop foreign task3/start.par (Shift=33) on disk AFTER planning, then click "Обновить файлы"
  await fs.mkdir(path.join(workDir, 'task3'), { recursive: true });
  await fs.writeFile(path.join(workDir, 'task3', 'start.par'), origForeign);
  await dialog.getByRole('button', { name: 'Обновить файлы' }).click();

  // Must flag Conflict (NOT green "Найден"!) and block Submit!
  const conflictChip = dialog.locator('[data-testid="nam-spectrum-row-0"] .nam-status-chip').nth(1);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="nam-spectrum-row-0"] .nam-status-chip')[1]?.getAttribute('data-state') === 'conflict', { timeout: 10_000 });
  assert.equal(await conflictChip.getAttribute('data-state'), 'conflict');
  assert.equal(await page.getByTestId('nam-builder-submit').isDisabled(), true, 'N2b: Submit must be blocked when planned PAR appears on disk after Rescan');
  const conflictErrors = await page.getByTestId('nam-builder-errors').innerText();
  assert.ok(conflictErrors.includes('task3/start.par'), `N2b: Expected disk conflict error mentioning task3/start.par, got: ${conflictErrors}`);
  await page.screenshot({ path: path.join(artifacts, 'nam-builder-n2b-conflict-1280.png') });

  // Rename task3/start.par -> task3/safe_b.par via Ctrl+A + Backspace + type -> resolves conflict AND keeps b.par (Shift=22)!
  const conflictInput = dialog.locator('[data-testid="nam-spectrum-row-0"] input[aria-label*="PAR"]');
  await conflictInput.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('task3/safe_b.par');

  await page.waitForFunction(() => document.querySelector('[data-testid="nam-builder-submit"]')?.disabled === false, { timeout: 10_000 });
  const plannedN2b = await page.getByTestId('nam-planned-creates').innerText();
  assert.ok(plannedN2b.includes('task3/safe_b.par') && plannedN2b.includes('b.par'), `N2b: Expected task3/safe_b.par <- b.par after conflict rename, got: ${plannedN2b}`);

  await page.getByTestId('nam-target-new').click();
  await page.getByTestId('nam-filename-input').fill('nam_n2b.nam');
  await page.getByTestId('nam-builder-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="nam-builder-dialog"][open]'), { timeout: 15_000 });

  const n2bModels = await readParSummary('nam_n2b.nam');
  assert.deepEqual(n2bModels[2], { task: 3, parIn: 'task3/safe_b.par', shift: 22, psi: 42, shiftExp: -2.5, keySpExp: 0 });
  assert.equal(Buffer.compare(await fs.readFile(path.join(workDir, 'task3', 'start.par')), origForeign), 0, 'N2b: Foreign task3/start.par must stay untouched');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 21 (Wave A: fieldWindow outer-wings, manual log & convergence toggle in legend right, ruler without Δg and without floating tooltip)', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-wave-a-'));
  await prepareFastFitPy40(workDir);
  // Narrow the model window inside py40's 180 G ESR range [3270, 3450] -> [3285.5, 3430.5] G.
  const parPath = path.join(workDir, 'start.par');
  const parRaw = await fs.readFile(parPath, 'utf8');
  const narrowedPar = parRaw.replace(/^\s*3355\.5\s+-85(?:\.0*)?\s+94(?:\.0*)?/m, '  3355.5  -70.0   75.0');
  assert.notEqual(narrowedPar, parRaw, 'Expected B0/Fieldi/Fieldf line in py40/start.par');
  await fs.writeFile(parPath, narrowedPar, 'utf8');

  await openFolder(workDir);

  const inspectOverlaysAndTooltip = async () => page.locator('.spectrum-panel .chart').evaluate(async (element) => {
    const moduleUrl = performance.getEntriesByType('resource').find(({ name }) => name.includes('/echarts_core.js?'))?.name;
    const { getInstanceByDom } = await import(moduleUrl);
    const chart = getInstanceByDom(element);
    const opt = chart.getOption();
    const s0 = opt.series?.[0] ?? {};
    const markAreas = (s0.markArea?.data ?? []).map((pair) => [pair[0]?.xAxis, pair[1]?.xAxis]);
    const markAreaColor = s0.markArea?.itemStyle?.color ?? '';
    const markLines = (s0.markLine?.data ?? []).map((item) => ({
      name: item?.name ?? '',
      xAxis: item?.xAxis,
      labelShow: item?.label?.show,
    }));
    const tooltipDivs = Array.from(element.querySelectorAll('div')).filter((div) => {
      const style = getComputedStyle(div);
      return style.position === 'absolute' && style.pointerEvents === 'none'
        && style.display !== 'none' && Number(style.opacity) > 0.05
        && (div.textContent ?? '').trim().length > 0;
    });
    return {
      markAreas,
      markAreaColor,
      markLines,
      tooltipShow: opt.tooltip?.[0]?.show,
      tooltipShowContent: opt.tooltip?.[0]?.showContent,
      axisPointerShow: opt.axisPointer?.[0]?.show,
      visibleTooltipCount: tooltipDivs.length,
    };
  });

  // --- 1. Inverted fieldWindow highlight: outer excluded margins only, neutral tint, active center untouched ---
  const winState = await inspectOverlaysAndTooltip();
  assert.equal(winState.markAreas.length, 2, `Expected 2 excluded outer margins (left & right), got ${JSON.stringify(winState.markAreas)}`);
  assert.ok(winState.markAreas[0][0] < 3272 && Math.abs(winState.markAreas[0][1] - 3285.5) < 0.2,
    `Expected left excluded wing [3270, 3285.5], got ${JSON.stringify(winState.markAreas[0])}`);
  assert.ok(Math.abs(winState.markAreas[1][0] - 3430.5) < 0.2 && winState.markAreas[1][1] > 3448,
    `Expected right excluded wing [3430.5, 3450], got ${JSON.stringify(winState.markAreas[1])}`);
  assert.ok(!/118,\s*221,\s*186|31,\s*111,\s*95/.test(winState.markAreaColor),
    `Excluded wing tint must NOT be legacy green, got ${winState.markAreaColor}`);
  assert.equal(winState.markLines.length, 2, `Expected 2 dashed window boundary lines, got ${JSON.stringify(winState.markLines)}`);
  assert.equal(await page.locator('.legend .field-key').count(), 1, 'Expected .field-key badge when window trims plot');
  const fieldKeyTitle = await page.locator('.legend .field-key').getAttribute('title');
  assert.ok(fieldKeyTitle?.includes('Гс'), `Expected unit in .field-key tooltip, got "${fieldKeyTitle}"`);

  // Check mT-axis preserves 2 excluded wings + 2 boundary lines
  await page.locator('.field-axis-control button', { hasText: /^мТл$/ }).click();
  await page.waitForFunction(() => document.querySelector('.field-axis-control button[aria-pressed="true"]')?.textContent?.trim() === 'мТл');
  await page.waitForTimeout(200);
  const mtWinState = await inspectOverlaysAndTooltip();
  assert.equal(mtWinState.markAreas.length, 2, `Expected 2 excluded wings on mT-axis, got ${JSON.stringify(mtWinState.markAreas)}`);
  assert.equal(mtWinState.markLines.length, 2, `Expected 2 boundary lines on mT-axis, got ${JSON.stringify(mtWinState.markLines)}`);
  await page.locator('.field-axis-control button', { hasText: /^Гс$/ }).click();
  await page.waitForTimeout(200);

  // Opening Weights hides fieldWindow mask & legend key; closing restores them
  await page.getByRole('button', { name: 'Веса', exact: true }).click();
  await page.locator('.weight-editor').waitFor({ timeout: 5_000 });
  assert.equal(await page.locator('.legend .field-key').count(), 0, 'Weights mode must hide .field-key');
  const weightsWinState = await inspectOverlaysAndTooltip();
  assert.equal(weightsWinState.markAreas.length, 0, 'Weights mode must hide fieldWindow markArea');
  await page.getByRole('button', { name: 'Веса', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.weight-editor'));
  assert.equal(await page.locator('.legend .field-key').count(), 1, 'Closing weights must restore .field-key');

  // --- 2. Convergence button in legend right + manual-only solver log & convergence ---
  const topActionText = await page.locator('.spectrum-actions').innerText();
  assert.ok(!/Сходимость|График сходимости/i.test(topActionText),
    `Top .spectrum-actions must NOT contain convergence button, got "${topActionText}"`);

  const resetViewBtn = page.getByTestId('reset-view-btn');
  const convToggle = page.locator('.legend .legend-actions [data-testid="convergence-toggle"]');
  const compBtn = page.locator('.legend .legend-actions button', { hasText: 'Компоненты сайтов' });
  await convToggle.waitFor({ timeout: 5_000 });
  assert.equal((await convToggle.innerText()).trim(), 'График сходимости');
  const compBox = await compBtn.boundingBox();
  const resetBox = await resetViewBtn.boundingBox();
  const convBox = await convToggle.boundingBox();
  assert.ok(compBox && resetBox && convBox
    && Math.abs(compBox.y - resetBox.y) < 4
    && Math.abs(resetBox.y - convBox.y) < 4
    && convBox.x > resetBox.x + resetBox.width + 12,
    `Expected Компоненты сайтов, Сбросить вид and График сходимости on the same row with График сходимости separated on the right: comp=${JSON.stringify(compBox)}, reset=${JSON.stringify(resetBox)}, conv=${JSON.stringify(convBox)}`);

  // Open empty convergence panel and close via its native close button
  await convToggle.click();
  await page.locator('.convergence-chart.convergence-empty').waitFor({ timeout: 5_000 });
  await page.getByTestId('convergence-close').click();
  await page.waitForFunction(() => !document.querySelector('.convergence-chart'));

  // Run a REAL Fit: BOTH log-drawer AND convergence-chart MUST stay closed during and after Fit!
  const logDrawer = page.locator('.log-drawer');
  assert.equal(await logDrawer.evaluate((el) => el.open), false, 'Solver log must start closed');
  const runLabel = 'wave-a-fit';
  await page.locator('#run-label').fill(runLabel);
  await page.locator('#run-label').press('Enter');
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Подогнать', exact: true }).click();
  await confirmModifyCurrent(page);
  await page.waitForTimeout(300);
  assert.equal(await logDrawer.evaluate((el) => el.open), false, 'Solver log must NOT auto-open while Fit is running');
  await waitFinished(1);
  assert.equal(await logDrawer.evaluate((el) => el.open), false, 'Solver log must NEVER auto-open after Fit completes');
  assert.equal(await page.locator('.convergence-chart').count(), 0, 'Convergence chart must NOT auto-open after Fit');

  // Manually open Convergence chart -> real points + native close button works
  await convToggle.click();
  await page.locator('.convergence-chart .convergence-plot').waitFor({ timeout: 5_000 });
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave-a-convergence-open-1360.png') });
  await page.getByTestId('convergence-close').click();
  await page.waitForFunction(() => !document.querySelector('.convergence-chart'));

  // Manually open solver log -> works
  await logDrawer.locator('summary').click();
  assert.equal(await logDrawer.evaluate((el) => el.open), true, 'Solver log must open when clicked manually');
  await logDrawer.locator('summary').click();
  assert.equal(await logDrawer.evaluate((el) => el.open), false);

  // --- 3. Ruler ΔH: no floating tooltip near cursor while placing markers, and no Δg ---
  const chartBox = await page.locator('.spectrum-panel .chart').boundingBox();
  assert.ok(chartBox && chartBox.width > 250 && chartBox.height > 180);
  const hoverX = chartBox.x + 74 + (chartBox.width - 94) * 0.45;
  const hoverY = chartBox.y + 24 + (chartBox.height - 74) * 0.45;

  // Before ruler: hovering shows the floating tooltip card
  await page.mouse.move(hoverX, hoverY);
  await page.waitForTimeout(200);
  const beforeRuler = await inspectOverlaysAndTooltip();
  assert.equal(beforeRuler.tooltipShowContent, true);
  assert.ok(beforeRuler.visibleTooltipCount >= 1, 'Expected floating tooltip visible before entering ruler mode');

  // Activate ΔH ruler (while tooltip was already open!) -> tooltip must vanish and stay hidden while moving mouse
  const toggleRuler = async () => {
    await page.locator('.spectrum-tools-popup > button').click();
    await page.locator('.spectrum-tools-list button', { hasText: 'ΔH' }).click();
  };
  await toggleRuler();
  await page.waitForTimeout(150);
  for (const frac of [0.35, 0.5, 0.65]) {
    await page.mouse.move(chartBox.x + 74 + (chartBox.width - 94) * frac, hoverY);
    await page.waitForTimeout(100);
  }
  const inRuler = await inspectOverlaysAndTooltip();
  assert.equal(inRuler.tooltipShowContent, false, `Expected tooltip.showContent=false in ruler mode, got ${JSON.stringify(inRuler)}`);
  assert.equal(inRuler.axisPointerShow, true, 'Expected hairline axisPointer to stay enabled in ruler mode');
  assert.equal(inRuler.visibleTooltipCount, 0, `Floating tooltip MUST stay hidden while placing ΔH markers, got ${inRuler.visibleTooltipCount}`);

  // Also test with residual enabled & g-axis in ruler mode
  await page.getByRole('button', { name: 'Невязка', exact: true }).click();
  await page.waitForTimeout(150);
  await page.mouse.move(chartBox.x + 74 + (chartBox.width - 94) * 0.42, chartBox.y + 80);
  await page.waitForTimeout(120);
  assert.equal((await inspectOverlaysAndTooltip()).visibleTooltipCount, 0, 'Tooltip must stay hidden in ruler mode with residual enabled');
  await page.getByRole('button', { name: 'Невязка', exact: true }).click();
  await page.waitForTimeout(150);

  // Click two points to set markers A and B
  const clickAX = chartBox.x + 74 + (chartBox.width - 94) * 0.35;
  const clickBX = chartBox.x + 74 + (chartBox.width - 94) * 0.62;
  await page.mouse.click(clickAX, hoverY);
  await page.waitForTimeout(150);
  await page.mouse.click(clickBX, hoverY);
  await page.waitForTimeout(200);

  const rulerStripText = await page.locator('.ruler-strip').innerText();
  assert.ok(rulerStripText.includes('A') && rulerStripText.includes('B') && rulerStripText.includes('ΔH'),
    `Expected A, B, ΔH in ruler strip, got "${rulerStripText}"`);
  assert.ok(!rulerStripText.includes('Δν') && !rulerStripText.includes('МГц'), `Ruler strip MUST NOT show Δν/МГц (frequency removed), got "${rulerStripText}"`);
  assert.ok(!rulerStripText.includes('Δg'), `Ruler strip MUST NOT show Δg, got "${rulerStripText}"`);

  const withMarkers = await inspectOverlaysAndTooltip();
  assert.equal(withMarkers.markLines.length, 4,
    `Expected 2 window boundaries + 2 ruler markers (A, B) in markLine, got ${JSON.stringify(withMarkers.markLines)}`);
  assert.equal(withMarkers.visibleTooltipCount, 0, 'Tooltip must remain hidden after placing markers while ruler is active');
  await page.screenshot({ path: path.join(artifacts, 'wave-a-ruler-no-tooltip-1360.png') });

  // Exit ruler mode -> hovering restores normal floating tooltip
  await toggleRuler();
  await page.waitForTimeout(150);
  await page.mouse.move(hoverX + 10, hoverY);
  await page.waitForTimeout(200);
  const afterRuler = await inspectOverlaysAndTooltip();
  assert.equal(afterRuler.tooltipShowContent, true);
  assert.ok(afterRuler.visibleTooltipCount >= 1, 'Expected floating tooltip restored after exiting ruler mode');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 22 (Wave B: compact parameter formatting, 6*10^x diffusion, lossless untouched blur/save, exact fine-step & clipboard)', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-wave-b-'));
  await prepareFastFitPy40(workDir);

  // Inject known high-precision 12-decimal Axx and diffusion rate into Site 1 so we verify exact lossless persistence.
  const parPath = path.join(workDir, 'start.par');
  const parRaw = await fs.readFile(parPath, 'utf8');
  const patchedPar = parRaw
    .replace(/^(\s*)[+-]?\d+(?:\.\d+)?([ \t]+\d+[ \t]+[+-]?\d+(?:\.\d+)?[ \t]+\d+[ \t]+[+-]?\d+(?:\.\d+)?[ \t]+\d+[ \t]+A-values)/m, '$18.270886228481$2')
    .replace(/^(\s*)[+-]?\d+(?:\.\d+)?(?:[eEdD][+-]?\d+)?([ \t]+\d+[ \t]+[+-]?\d+(?:\.\d+)?(?:[eEdD][+-]?\d+)?[ \t]+\d+[ \t]+[+-]?\d+(?:\.\d+)?(?:[eEdD][+-]?\d+)?[ \t]+\d+[ \t]+diffusion tensor)/m, '$11.556600E+06$2');
  assert.ok(patchedPar.includes('8.270886228481') && patchedPar.includes('1.556600E+06'), 'Expected patched Axx and Dx lines in start.par');
  await fs.writeFile(parPath, patchedPar, 'utf8');

  await openFolder(workDir);

  const axxInput = page.locator('[data-parameter-path="pars.0.sites.0.a.0.value"] input');
  const gxxInput = page.locator('[data-parameter-path="pars.0.sites.0.g.0.value"] input');
  const dxInput = page.locator('[data-parameter-path="pars.0.sites.0.d.0.value"] input');
  const dyInput = page.locator('[data-parameter-path="pars.0.sites.0.d.1.value"] input');
  const dzInput = page.locator('[data-parameter-path="pars.0.sites.0.d.2.value"] input');
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const saveBtn = page.getByTestId('save-btn');

  // 1. Compact display values & exact raw values in title / data-raw-value
  assert.equal(await axxInput.inputValue(), '8.271', 'Axx must display rounded to <= 3 decimals');
  assert.equal(await axxInput.getAttribute('data-raw-value'), '8.270886228481');
  assert.ok((await axxInput.getAttribute('title'))?.includes('8.270886228481'), 'Axx title must expose exact raw float');

  assert.equal(await dxInput.inputValue(), '1.557*10^6', 'Dx must display in 4-sig-fig *10^ notation');
  assert.equal(await dxInput.getAttribute('data-raw-value'), '1556600');
  assert.ok((await dxInput.getAttribute('title'))?.includes('1556600'), 'Dx title must expose exact raw float');

  const gxxDisplay = await gxxInput.inputValue();
  const gxxDecimals = gxxDisplay.includes('.') ? gxxDisplay.split('.')[1].length : 0;
  assert.ok(gxxDecimals <= 6, `gxx must display <= 6 decimals, got "${gxxDisplay}"`);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave-b-formatted-params-1360.png') });

  // 2. Focus + blur without edits (even with Auto-Calc enabled) MUST NOT mark dirty or trigger calc!
  const autoBox = page.locator('.auto-calc input[type="checkbox"]');
  await autoBox.click();
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => document.querySelector('.auto-calc input[type="checkbox"]')?.checked === true);
  const callsBeforeTouch = await page.evaluate(() => window.uxInv.calcCalls);
  for (const input of [axxInput, gxxInput, dxInput]) {
    await input.focus();
    await page.waitForTimeout(80);
    await input.blur();
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(600);
  assert.equal(await saveBtn.isDisabled(), true, 'Focus+blur on untouched formatted fields must NOT mark workspace dirty');
  assert.equal(await page.evaluate(() => window.uxInv.calcCalls), callsBeforeTouch, 'Focus+blur without edits must NOT trigger Auto-Calc');
  assert.equal(await axxInput.getAttribute('data-raw-value'), '8.270886228481');

  // Type and revert to identical displayed text -> blur MUST STILL preserve exact raw float!
  await axxInput.focus();
  await axxInput.fill('8.27');
  await axxInput.fill('8.271');
  await axxInput.blur();
  await page.waitForTimeout(600);
  assert.equal(await saveBtn.isDisabled(), true, 'Reverting text back to displayed value must NOT mark dirty');
  assert.equal(await axxInput.getAttribute('data-raw-value'), '8.270886228481');
  assert.equal(await page.evaluate(() => window.uxInv.calcCalls), callsBeforeTouch);
  await autoBox.uncheck();

  // 3. Alt+ArrowUp (fine step +0.1) on untouched Axx MUST step from exact 8.270886228481 -> 8.370886228481 (NOT 8.371!)
  await axxInput.focus();
  await axxInput.press('Alt+ArrowUp');
  await page.waitForTimeout(150);
  const steppedRaw = Number(await axxInput.getAttribute('data-raw-value'));
  assert.ok(Math.abs(steppedRaw - 8.370886228481) < 1e-9,
    `Fine step on untouched Axx must start from exact raw value 8.270886228481, got ${steppedRaw}`);
  assert.equal(await axxInput.inputValue(), '8.371');
  await page.locator('.panel-title h2').first().click();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelector('[data-parameter-path="pars.0.sites.0.a.0.value"] input')?.getAttribute('data-raw-value') === '8.270886228481');
  assert.equal(await saveBtn.isDisabled(), true, 'Undo of fine step must restore clean saved state');

  // 4. Edit Shift (a different field) + Save -> read start.par from disk -> untouched Axx MUST retain all 12 decimals!
  const origShift = Number(await shiftInput.getAttribute('data-raw-value'));
  await shiftInput.fill(String(Number((origShift + 0.5).toFixed(3))));
  await shiftInput.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled === false);
  await saveBtn.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled === true);
  const diskParAfterShiftSave = await fs.readFile(parPath, 'utf8');
  assert.ok(diskParAfterShiftSave.includes('8.270886228481'),
    `Saving another field must preserve untouched Axx 12-decimal value in start.par:\n${diskParAfterShiftSave}`);

  // 5. Type power-of-10 notation into Dx (with Auto-Calc ON -> fires exactly once!) and test row paste with *10^
  await autoBox.check();
  const callsBeforeDxEdit = await page.evaluate(() => window.uxInv.calcCalls);
  await dxInput.fill('6 * 10^7');
  await dxInput.press('Enter');
  await waitFinished(1);
  assert.equal(await page.evaluate(() => window.uxInv.calcCalls), callsBeforeDxEdit + 1, 'Real Dx edit must trigger Auto-Calc once');
  assert.equal(await dxInput.inputValue(), '6*10^7');
  assert.equal(await dxInput.getAttribute('data-raw-value'), '60000000');
  await autoBox.uncheck();

  // Paste full row with *10^ notation directly into Dx via synthetic ClipboardEvent -> updates Dx, Dy, Dz (NOT Fortran repeat!)
  await dxInput.evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '4.5*10^7  1  2.5 * 10^7  0  8×10^7  1');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => document.querySelector('[data-parameter-path="pars.0.sites.0.d.0.value"] input')?.getAttribute('data-raw-value') === '45000000');
  assert.equal(await dxInput.inputValue(), '4.5*10^7');
  assert.equal(await dyInput.inputValue(), '2.5*10^7');
  assert.equal(await dzInput.inputValue(), '8*10^7');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 23 (Wave C, py40): Non-destructive modelings (runs/<name>/), overwrite guard on Auto-Calc/Fit, switching in Расчёты, comparison, read-only weights, and byte-for-byte root immutability', { timeout: 240_000 }, async (t) => {
  const { page, errors, assertNoHorizontalOverflow, openFolder, waitFinished, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-wave-c-'));
  await prepareFastFitPy40(workDir);
  // Remove pre-existing fixture outputs so base Calc creates a fresh manifest for Conditions=match comparison.
  await fs.rm(path.join(workDir, 'res.dat'), { force: true });
  await fs.rm(path.join(workDir, 'res.par'), { force: true });
  await openFolder(workDir);

  // Run clean base Calc first (no overwrite prompt on clean Calc!) so base has a manifest & start curve.
  await page.getByTestId('calc-btn').click();
  assert.equal(await page.locator('[data-testid="modeling-target-dialog"]').count(), 0, 'Clean Calc must not show overwrite dialog');
  await waitFinished(1);

  async function hashRootFiles() {
    const entries = await fs.readdir(workDir, { withFileTypes: true });
    const out = {};
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const buf = await fs.readFile(path.join(workDir, entry.name));
      out[entry.name] = crypto.createHash('sha256').update(buf).digest('hex');
    }
    return out;
  }
  const rootBefore = await hashRootFiles();

  // 1. Edit Shift (dirty draft) and toggle Auto-Calc -> overwrite guard dialog MUST appear!
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.getAttribute('data-raw-value'));
  const hypShift = Number((origShift + 2.5).toFixed(3));
  await shiftInput.fill(String(hypShift));
  await shiftInput.press('Enter');
  await page.waitForTimeout(200);

  // Also verify "Сохранить и подобрать" is enabled on valid dirty draft!
  const fitBtn = page.getByTestId('fit-btn');
  assert.equal(await fitBtn.isDisabled(), false, 'Save & Fit must be enabled on valid dirty draft');
  assert.equal((await fitBtn.innerText()).trim(), 'Сохранить и подобрать');

  const autoBox = page.locator('.auto-calc input[type="checkbox"]');
  await autoBox.click();
  const guardDialog = page.getByTestId('modeling-target-dialog');
  await guardDialog.waitFor();
  assert.match(await guardDialog.innerText(), /Изменить текущее моделирование\?/);

  // Click "Создать новое", screenshot dialog, enter "hyp2", submit!
  await page.getByTestId('modeling-choose-new').click();
  const nameInput = page.getByTestId('modeling-name-input');
  await nameInput.waitFor();
  await nameInput.fill('hyp2');
  await page.screenshot({ path: path.join(artifacts, 'wave-c-guard-dialog-1360.png') });
  await page.getByTestId('modeling-create-submit').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="modeling-target-dialog"]'));

  // Active modeling badge MUST show runs/hyp2, Auto-Calc enabled, and initial calc on hyp2 finishes cleanly!
  await page.getByTestId('active-modeling-badge').waitFor();
  assert.match(await page.getByTestId('active-modeling-badge').innerText(), /runs\/hyp2/);
  assert.equal(await autoBox.isChecked(), true, 'Auto-Calc must be enabled after creating hyp2');
  await waitFinished(2);

  // Verify runs/hyp2 files exist on disk AND root files are 100% byte-for-byte untouched!
  await fs.access(path.join(workDir, 'runs', 'hyp2', 'odfr-modeling.json'));
  await fs.access(path.join(workDir, 'runs', 'hyp2', 'start.par'));
  await fs.access(path.join(workDir, 'runs', 'hyp2', 'res_start.dat'));
  assert.deepEqual(await hashRootFiles(), rootBefore, 'Root files MUST remain byte-for-byte untouched after creating & calculating hyp2');

  // 2. Subsequent Fit on newly created hyp2 MUST NOT nag (hyp2 is unlocked in this session!)
  await autoBox.uncheck();
  await fitBtn.click();
  assert.equal(await page.locator('[data-testid="modeling-target-dialog"]').count(), 0, 'Newly created hyp2 must not re-prompt on Fit');
  await waitFinished(3);
  await fs.access(path.join(workDir, 'runs', 'hyp2', 'res.dat'));
  await fs.access(path.join(workDir, 'runs', 'hyp2', 'res.par'));
  assert.deepEqual(await hashRootFiles(), rootBefore, 'Root files MUST remain byte-for-byte untouched after Fit on hyp2');

  // 3. Weights editor MUST be read-only inside managed branch hyp2 with clear notice!
  await page.getByRole('button', { name: 'Веса', exact: true }).click();
  await page.getByTestId('weight-readonly-notice').waitFor();
  assert.equal(await page.locator('.weight-save').isDisabled(), true, 'Weight save button must be disabled in managed modeling');
  await page.getByRole('button', { name: 'Веса', exact: true }).click();

  // 4. Open "Расчёты" tab -> verify Основной & hyp2 listed, compare Основной vs hyp2, and switch back to Основной!
  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  await page.locator('.run-table').waitFor();
  await page.getByTestId('run-compare-default').click();
  await page.getByTestId('run-compare-card').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="run-compare-conditions"]')?.getAttribute('data-status') === 'match');
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'wave-c-managed-runs-compare-1360.png') });

  // Switch back to Основной by clicking its row in Расчёты -> badge disappears and original Shift is restored!
  await page.locator('.run-table tr[data-run-label="default"] button.fit-row-target').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="active-modeling-badge"]'));
  await page.locator('.parameter-panel').getByRole('button', { name: '.par', exact: true }).click();
  await page.waitForFunction(
    (expected) => Math.abs(Number(document.querySelector('[data-parameter-path="pars.0.sites.0.shift.value"] input')?.getAttribute('data-raw-value')) - expected) < 1e-4,
    origShift,
  );
  assert.deepEqual(await hashRootFiles(), rootBefore, 'Root files MUST stay 100% untouched throughout entire Wave C workflow');

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

test('Invariant 24 (Spectrum tooltip stability, filename curve labels without extensions, compact 1 2 3 4 site components, single Settings button, light default, raised site bar, and typography)', { timeout: 120_000 }, async (t) => {
  const { page, errors, setTheme, assertNoHorizontalOverflow, openFolder, done } = await setupBrowser(t, 1360, 860);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-tooltip-labels-'));
  await prepareFastFitPy40(workDir);

  // 0. Header MUST have ONLY 1 Settings button in .header-actions (no RU/EN or theme toggle), and default theme MUST be light
  const headerBtns = await page.locator('.app-header .header-actions button').count();
  assert.equal(headerBtns, 1, `Expected single Settings button in top-right header, got ${headerBtns}`);
  assert.equal(await page.locator('.app-header .header-actions [data-testid="open-settings-btn"]').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'App must default to light theme');

  // Open folder on Workspace tab first & capture Workspace + Settings screenshots
  await openFolder(workDir, false);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'workspace-light-1360.png') });

  // Open Settings modal, verify theme/language controls live inside, capture screenshot, flip dark -> light
  await page.getByTestId('open-settings-btn').click();
  await page.locator('.settings-dialog').waitFor();
  assert.equal(await page.getByTestId('settings-theme-light').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByTestId('settings-lang-ru').getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: path.join(artifacts, 'settings-light-1360.png') });
  await page.getByTestId('settings-theme-dark').click();
  await page.locator('.settings-dialog footer button.primary').click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await setTheme('light');

  await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
  await page.locator('.spectrum-panel').waitFor();

  // 0b. Site selector (.site-bar) MUST be pinned at the top of ParameterPanel ABOVE .count-strip and .field-summary, with larger clean typography
  const siteBarBox = await page.locator('.parameter-panel [data-testid="site-bar"]').boundingBox();
  const countStripBox = await page.locator('.parameter-panel .count-strip').boundingBox();
  const fieldSummaryBox = await page.locator('.parameter-panel .field-summary').boundingBox();
  assert.ok(siteBarBox && countStripBox && fieldSummaryBox);
  assert.ok(siteBarBox.y < countStripBox.y && siteBarBox.y < fieldSummaryBox.y,
    `Expected .site-bar above .count-strip and .field-summary: ${JSON.stringify({ siteBarBox, countStripBox, fieldSummaryBox })}`);
  const typo = await page.evaluate(() => {
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const numInput = document.querySelector('.parameter-panel input.number');
    const numFont = numInput ? getComputedStyle(numInput).fontFamily : '';
    const numSize = numInput ? parseFloat(getComputedStyle(numInput).fontSize) : 0;
    return { rootFontSize, numFont, numSize };
  });
  assert.ok(typo.rootFontSize >= 14, `Expected larger base font >= 14px, got ${JSON.stringify(typo)}`);
  assert.ok(!typo.numFont.includes('Cascadia'), `Numeric inputs must not use Cascadia Mono slashed-zero font: ${JSON.stringify(typo)}`);
  assert.ok(typo.numSize >= 13, `Expected numeric input font >= 13px, got ${JSON.stringify(typo)}`);

  // 1. Curve legend labels MUST show filenames without extensions (hgo-040, start, res) instead of Эксперимент/Начало/Финал
  const expText = (await page.locator('.curve-options label[data-curve-id="experiment"] > span:nth-of-type(2)').innerText()).trim();
  const startText = (await page.locator('.curve-options label[data-curve-id="start"] > span:nth-of-type(2)').innerText()).trim();
  const finishText = (await page.locator('.curve-options label[data-curve-id="finish"] > span:nth-of-type(2)').innerText()).trim();
  assert.equal(expText, 'hgo-040', `Expected experiment label "hgo-040", got "${expText}"`);
  assert.equal(startText, 'start', `Expected start label "start", got "${startText}"`);
  assert.equal(finishText, 'res', `Expected finish label "res", got "${finishText}"`);

  // 2. Site components row MUST show group header (start / res) once and ONLY "1", "2", "3", "4" (NO "Начало", "Финал", or "Сайт" on each toggle!)
  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  await page.locator('.component-options').waitFor();
  const finishRow = page.locator('.component-options [data-component-group="finish"]');
  const finishHeader = (await finishRow.locator('> strong').innerText()).trim();
  assert.equal(finishHeader, 'res');
  const siteLabels = await finishRow.locator('label.curve-toggle > span:nth-of-type(2)').allInnerTexts();
  assert.deepEqual(siteLabels.map((s) => s.trim()), ['1', '2', '3', '4'], `Expected compact site labels [1,2,3,4], got ${JSON.stringify(siteLabels)}`);
  const rowText = await finishRow.innerText();
  assert.ok(!rowText.includes('Сайт') && !rowText.includes('Финал') && !rowText.includes('Начало'),
    `Component row must not repeat Сайт/Финал/Начало: "${rowText}"`);

  // 3. Sweep mouse across the spectrum inside the model field window -> tooltip MUST NEVER flicker, hide, or drop curves between pixels!
  const chartBox = await page.locator('.spectrum-plot .chart').boundingBox();
  assert.ok(chartBox && chartBox.width > 300 && chartBox.height > 200);
  const y = chartBox.y + chartBox.height * 0.45;
  const rowCounts = [];
  let tooltipPointerEvents = '';
  for (let i = 0; i < 16; i += 1) {
    const x = chartBox.x + chartBox.width * (0.25 + (i / 15) * 0.5);
    await page.mouse.move(x, y);
    await page.waitForTimeout(35);
    const snap = await page.evaluate(() => {
      const tip = document.querySelector('.spectrum-tooltip');
      if (!tip) return null;
      const wrapper = tip.closest('.chart > div');
      const style = wrapper ? getComputedStyle(wrapper) : null;
      const visible = style ? style.display !== 'none' && Number(style.opacity) > 0.5 : false;
      const rows = Array.from(tip.querySelectorAll('.spectrum-tooltip-row')).map((r) => r.textContent?.trim() ?? '');
      return { visible, rows, pointerEvents: style?.pointerEvents ?? '' };
    });
    assert.ok(snap && snap.visible, `Tooltip disappeared/flickered at hover step ${i} (x=${x.toFixed(1)})`);
    rowCounts.push(snap.rows.length);
    tooltipPointerEvents = snap.pointerEvents;
    assert.ok(snap.rows.some((r) => r.includes('hgo-040')), `Tooltip dropped experiment curve at step ${i}: ${JSON.stringify(snap.rows)}`);
    assert.ok(snap.rows.some((r) => r.includes('res')), `Tooltip dropped finish curve at step ${i}: ${JSON.stringify(snap.rows)}`);
  }
  assert.equal(tooltipPointerEvents, 'none', `Tooltip wrapper must have pointer-events: none, got "${tooltipPointerEvents}"`);
  assert.equal(new Set(rowCounts).size, 1, `Tooltip row count jumped across hover steps (flicker!): ${JSON.stringify(rowCounts)}`);

  // 4. Full spectrum curves AND residual curves MUST render as solid continuous lines (lineStyle.type === 'solid')!
  await page.getByRole('button', { name: 'Невязка', exact: true }).click();
  await page.waitForTimeout(250);
  const renderedWithResidual = await inspectRenderedChart(page);
  const fullSeries = renderedWithResidual.series.filter((s) => /^0\.(experiment|start|finish|live|archived|compare)$/.test(String(s.id)));
  assert.ok(fullSeries.length >= 2, `Expected full spectrum series on grid 0, got ${JSON.stringify(renderedWithResidual.series)}`);
  for (const s of fullSeries) {
    assert.equal(s.lineType, 'solid', `Full spectrum curve ${s.id} must be solid, got ${JSON.stringify(s.lineType)}`);
  }
  const residualSeries = renderedWithResidual.series.filter((s) => String(s.id).startsWith('1.'));
  assert.ok(residualSeries.length >= 1, `Expected residual series on grid 1, got ${JSON.stringify(renderedWithResidual.series)}`);
  for (const s of residualSeries) {
    assert.equal(s.lineType, 'solid', `Residual curve ${s.id} must be solid, got ${JSON.stringify(s.lineType)}`);
  }

  // 5. Right-hand ParameterPanel source toggle MUST display extensionless parameter filenames (start / res)
  const parInputBtn = page.locator('.parameter-panel [data-testid="par-source-input"]');
  const parResultBtn = page.locator('.parameter-panel [data-testid="par-source-result"]');
  assert.equal((await parInputBtn.innerText()).trim(), 'start');
  assert.equal((await parResultBtn.innerText()).trim(), 'res');
  await parResultBtn.click();
  assert.equal(await parResultBtn.getAttribute('aria-pressed'), 'true');
  await parInputBtn.click();
  assert.equal(await parInputBtn.getAttribute('aria-pressed'), 'true');

  // 6. Export button MUST be anchored on the right side of the spectrum toolbar
  const toolsBox = await page.locator('.panel-title.spectrum-tools').boundingBox();
  const exportBox = await page.locator('.panel-title.spectrum-tools .spectrum-export').boundingBox();
  const resetZoomBox = await page.locator('.panel-title.spectrum-tools [data-testid="reset-zoom-btn"]').boundingBox();
  assert.ok(toolsBox && exportBox && resetZoomBox);
  assert.ok(exportBox.x >= resetZoomBox.x + resetZoomBox.width - 1, `Export button should be to the right of reset-zoom: ${JSON.stringify({ exportBox, resetZoomBox })}`);
  assert.ok((toolsBox.x + toolsBox.width) - (exportBox.x + exportBox.width) <= 24, `Export button should anchor to right edge of toolbar: ${JSON.stringify({ toolsBox, exportBox })}`);

  // 7. Output name field uses clear wording ("Имя результата" / "по умолчанию"), and neither "Сохранённый кадр" nor "Вычесть дрейф эксперимента" appears
  const runLabelText = (await page.locator('label[for="run-label"]').innerText()).trim();
  const runPlaceholder = await page.locator('#run-label').getAttribute('placeholder');
  assert.equal(runLabelText, 'Имя результата');
  assert.equal(runPlaceholder, 'по умолчанию');
  const legendText = await page.locator('.legend').innerText();
  assert.ok(!legendText.includes('Сохранённый кадр'), `Saved live frame must be removed from legend: "${legendText}"`);
  await page.locator('.spectrum-tools').getByRole('button', { name: 'Инструменты', exact: true }).click();
  await page.getByRole('button', { name: 'Поглощение', exact: true }).click();
  assert.equal(await page.locator('.epr-strip').count(), 0, 'Absorption mode must NOT show experimental drift removal bar');
  await page.locator('.spectrum-tools').getByRole('button', { name: 'Инструменты', exact: true }).click();
  await page.getByRole('button', { name: 'Поглощение', exact: true }).click();
  // 8. ZERO frequency UI anywhere in Modeling (only Гс / мТл axis, no ГГц badge, no Δν MHz) + right-click deletes ΔH markers AND weight borders!
  const axisBtns = (await page.locator('.field-axis-control button').allInnerTexts()).map((s) => s.trim());
  assert.deepEqual(axisBtns, ['Гс', 'мТл'], `Field axis must ONLY offer Гс and мТл (no g/frequency): ${JSON.stringify(axisBtns)}`);
  assert.equal(await page.locator('.calibration-source').count(), 0, 'No frequency calibration badge may appear');

  // Test ΔH markers: place A and B, verify NO Δν MHz, then right-click marker B to remove it, then right-click A to remove it!
  await page.locator('.spectrum-tools').getByRole('button', { name: 'Инструменты', exact: true }).click();
  await page.getByRole('button', { name: 'ΔH', exact: true }).click();
  await page.locator('.ruler-strip').waitFor();
  await page.waitForTimeout(200);
  const plotBox = await page.locator('.spectrum-plot .chart').boundingBox();
  assert.ok(plotBox);
  const markY = plotBox.y + 70;
  const markAX = plotBox.x + 74 + (plotBox.width - 94) * 0.35;
  const markBX = plotBox.x + 74 + (plotBox.width - 94) * 0.65;
  await page.mouse.click(markAX, markY);
  await page.waitForTimeout(120);
  await page.mouse.click(markBX, markY);
  await page.waitForTimeout(150);
  const rulerText = await page.locator('.ruler-strip').innerText();
  assert.ok(rulerText.includes('ΔH') && !rulerText.includes('Δν') && !rulerText.includes('МГц'), `Ruler must show ΔH without Δν/МГц: "${rulerText}"`);
  // Right-click on marker B -> removes B, leaves A
  await page.mouse.click(markBX, markY, { button: 'right' });
  await page.waitForTimeout(120);
  const rulerAfterB = await page.locator('.ruler-strip').innerText();
  assert.ok(rulerAfterB.includes('A') && !rulerAfterB.includes('ΔH'), `Right-clicking marker B must remove B: "${rulerAfterB}"`);
  // Right-click on marker A -> removes A
  await page.mouse.click(markAX, markY, { button: 'right' });
  await page.waitForTimeout(120);
  const rulerAfterA = await page.locator('.ruler-strip').innerText();
  assert.ok(!rulerAfterA.includes('A '), `Right-clicking marker A must remove A: "${rulerAfterA}"`);
  // Turn off ΔH ruler
  await page.locator('.spectrum-tools').getByRole('button', { name: 'Инструменты', exact: true }).click();
  await page.getByRole('button', { name: 'ΔH', exact: true }).click();
  await page.waitForTimeout(150);

  // Test weight border right-click removal: open Weights, Shift+click to add a border, then right-click on it to delete!
  await page.locator('.spectrum-modes').getByRole('button', { name: 'Веса', exact: true }).click();
  await page.locator('.weight-editor').waitFor();
  await page.waitForTimeout(200);
  const weightPlotBox = await page.locator('.spectrum-plot .chart').boundingBox();
  assert.ok(weightPlotBox);
  const weightY = weightPlotBox.y + 70;
  const borderX = weightPlotBox.x + 74 + (weightPlotBox.width - 94) * 0.5;
  const borderOptions = page.locator('.weight-editor select[aria-label="Граница"] option');
  const bordersBefore = await borderOptions.count();
  await page.keyboard.down('Shift');
  await page.mouse.click(borderX, weightY);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(150);
  assert.equal(await borderOptions.count(), bordersBefore + 1, 'Shift+click must add a weight border');
  await page.mouse.click(borderX, weightY, { button: 'right' });
  await page.waitForTimeout(150);
  assert.equal(await borderOptions.count(), bordersBefore, 'Right-clicking weight border must remove it');
  await page.locator('.spectrum-modes').getByRole('button', { name: 'Веса', exact: true }).click();

  // Enable sites 1 and 4 so the screenshot displays the brighter, thicker site contribution curves
  await finishRow.locator('label[data-curve-id="finish:0"] input').check();
  await finishRow.locator('label[data-curve-id="finish:3"] input').check();
  await page.waitForTimeout(150);

  await page.mouse.move(chartBox.x + chartBox.width * 0.45, y);
  await page.waitForTimeout(100);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, 'spectrum-hover-labels-components-1360.png') });
  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  done();
});

// Regressions for state and file ownership across modeling boundaries.
async function modelingFixture(t, prepare) {
  const ctx = await setupBrowser(t, 1500, 930);
  const { page, openFolder } = ctx;
  const dir = await fs.mkdtemp(path.join(artifacts, 'inv-ownership-'));
  await prepareFastFitPy40(dir);
  const file = (name) => path.join(dir, name);
  const par = file('start.par');
  if (prepare) await prepare({ page, dir, file, par });
  await openFolder(dir);
  const id = (key) => page.getByTestId(key);
  const shift = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const workspace = () => page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
  const runs = () => page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  const changeShift = async () => {
    await shift.fill('11.125');
    await shift.press('Enter');
    assert.equal(await shift.getAttribute('data-raw-value'), '11.125');
  };
  const submitName = async (name) => {
    await id('modeling-name-input').fill(name);
    await id('modeling-create-submit').click();
    await id('modeling-target-dialog').waitFor({ state: 'hidden' });
    await id('active-modeling-badge').waitFor();
  };
  const finish = async (name) => {
    await page.screenshot({ path: path.join(artifacts, name + '.png') });
    assert.deepEqual(ctx.errors, []);
    ctx.done();
  };
  return { ...ctx, dir, file, par, id, shift, workspace, runs, changeShift, submitName, finish };
}

test('Invariant 25 (py40): workspace Ctrl+S guards the root PAR and explicit zero replaces a small phase', async (t) => {
  const { page, id, par, changeShift, workspace, finish } = await modelingFixture(t, async ({ par }) => {
    const source = await fs.readFile(par, 'utf8');
    await fs.writeFile(par, source.replace(/0\.000000000000(?=\s+\d+\s+\S+\s+\d+\s+Shift, phase)/, '0.003000000000'));
  });
  const before = await fs.readFile(par, 'utf8');
  const phase = page.locator('[data-parameter-path="pars.0.sites.0.phase.value"] input');
  assert.equal(await phase.getAttribute('data-raw-value'), '0.003');
  assert.notEqual(await phase.inputValue(), '0');
  await phase.fill('0');
  await phase.press('Enter');
  assert.equal(await phase.getAttribute('data-raw-value'), '0');
  await changeShift();
  await workspace();
  await page.keyboard.press('Control+s');
  await id('modeling-target-dialog').waitFor();
  await id('modeling-cancel').click();
  assert.equal(await fs.readFile(par, 'utf8'), before);
  await page.keyboard.press('Control+s');
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-btn"] .activity-dot'));
  const line = (await fs.readFile(par, 'utf8')).split(/\r?\n/).find((s) => s.includes('Shift, phase'));
  const fields = line.trim().split(/\s+/);
  assert.equal(Number(fields[0]), 11.125);
  assert.equal(Number(fields[2]), 0);
  await finish('workspace-save');
});

test('Invariant 26 (py40): New protects a pending recovery and managed models keep shared NAM read-only', async (t) => {
  const { page, id, dir, file, par, changeShift, openFolder, submitName, workspace, finish } = await modelingFixture(t);
  await changeShift();
  const cachedShift = () => page.evaluate(async (dir) => {
    const draft = await window.go.main.App.LoadDraftCache(dir, 'namODFR.nam');
    return draft?.tasks?.[0]?.pars?.[0]?.sites?.[0]?.shift?.value;
  }, dir);
  for (let i = 0; i < 50 && await cachedShift() !== 11.125; i++) await page.waitForTimeout(100);
  assert.equal(await cachedShift(), 11.125);
  await page.reload({ waitUntil: 'networkidle' });
  await openFolder(dir);
  await id('draft-recovery-banner').waitFor();
  await id('new-modeling-btn').click();
  await submitName('trial');
  assert.equal(await fs.readFile(file('runs/trial/start.par'), 'utf8'), await fs.readFile(par, 'utf8'));
  await workspace();
  assert.ok(await page.locator('.odf-type-select').first().isDisabled());
  assert.equal(await page.locator('.workspace-table input.inline-path:enabled').count(), 0);
  await page.locator('.nav-tabs').getByRole('button', { name: 'Моделирование', exact: true }).click();
  await id('modeling-return-base').click();
  await id('draft-recovery-banner').waitFor();
  assert.equal(await cachedShift(), 11.125);
  await finish('pending-draft-protected');
});

test('Invariant 27 (py40): switching with PAR and weight edits needs explicit consent and cancellation keeps both', async (t) => {
  const { page, id, file, shift, runs, changeShift, submitName, finish } = await modelingFixture(t);
  const originalWeights = await fs.readFile(file('weight'));
  await id('new-modeling-btn').click();
  await submitName('target');
  await id('modeling-return-base').click();
  await id('active-modeling-badge').waitFor({ state: 'hidden' });
  await changeShift();
  await page.getByRole('button', { name: 'Веса', exact: true }).click();
  const weight = page.locator('.weight-editor input[aria-label="Вес"]');
  await weight.fill('0.37');
  await weight.press('Enter');
  await runs();
  const target = page.locator('.run-table tr[data-run-label="target"] button.fit-row-target');
  await target.click();
  await id('confirm-dialog-cancel').click();
  assert.equal(await weight.inputValue(), '0.37');
  await target.click();
  await id('confirm-dialog-ok').click();
  await id('modeling-cancel').click();
  assert.equal(await weight.inputValue(), '0.37');
  await page.locator('.parameter-panel').getByRole('button', { name: '.par', exact: true }).click();
  assert.equal(await shift.getAttribute('data-raw-value'), '11.125');
  await runs();
  await target.click();
  await id('confirm-dialog-ok').click();
  await id('modeling-switch-fork').click();
  await submitName('fork');
  assert.match(await fs.readFile(file('runs/fork/start.par'), 'utf8'), /11\.125\s+\d+.*Shift, phase/);
  assert.deepEqual(await fs.readFile(file('weight')), originalWeights);
  await finish('weight-fork');
});

test('Invariant 28 (py40): selecting a view-only result cannot publish over its DAT with Kcontrol=2', async (t) => {
  let output;
  const { page, id, runs, waitFinished, finish } = await modelingFixture(t, async ({ page, dir, file, par }) => {
    const nam = await page.evaluate((dir) => window.go.main.App.ApplyRunLabel(dir, 'namODFR.nam', 'old'), dir);
    const sp = nam.tasks[0].spectra[0];
    output = file(sp.specOut);
    await fs.writeFile(par, (await fs.readFile(par, 'utf8')).replace(/^\s*3/, ' 2'));
    await fs.copyFile(file('res.dat'), output);
    await fs.copyFile(file('res.par'), file(sp.parOut));
  });
  const before = await fs.readFile(output);
  await runs();
  const row = page.locator('.run-table tr[data-run-label="old"]');
  await row.getByTestId('run-legacy-badge').waitFor();
  await row.locator('button.fit-row-target').click();
  assert.ok(await id('calc-btn').isDisabled());
  assert.ok(await id('fit-btn').isDisabled());
  await page.keyboard.press('F5');
  await page.keyboard.press('Shift+F5');
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.uxInv.calcCalls + window.uxInv.fitCalls), 0);
  await page.locator('#run-label').fill('fresh');
  await page.locator('#run-label').press('Enter');
  await id('calc-btn').click();
  await waitFinished(1);
  assert.deepEqual(await fs.readFile(output), before);
  await finish('legacy-protected');
});

test('Invariant 29 (py40): the latest saved Calc supersedes older Fit inputs for the stale badge', async (t) => {
  const { page, id, par, runs, changeShift, waitFinished, finish } = await modelingFixture(t);
  await id('fit-btn').click();
  await confirmModifyCurrent(page);
  await waitFinished(1);
  await changeShift();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-btn"] .activity-dot'));
  const saved = await fs.readFile(par);
  assert.match(saved.toString(), /11\.125\s+\d+.*Shift, phase/);
  await id('calc-btn').click();
  await waitFinished(2);
  await runs();
  await page.locator('.run-table tr[data-run-label="default"]').waitFor();
  assert.deepEqual(await fs.readFile(par), saved);
  assert.equal(await id('run-stale-badge').count(), 0);
  await finish('fresh-start');
});

test('Invariant 30 (py40): right-click undoes Shift-drag zoom on both charts without enabling the zoom tool', async (t) => {
  const { page, id, finish } = await modelingFixture(t);
  async function checkZoom(chart, name) {
    await chart.waitFor();
    const before = await inspectRenderedChart(page, chart);
    const { x, y, width, height } = await chart.boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.move(x + width * 0.3, y + height * 0.33);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.7, y + height * 0.68, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(300);
    const zoomed = await inspectRenderedChart(page, chart);
    assert.ok(zoomed.zoomEnd - zoomed.zoomStart < 75, name + ' did not zoom');
    await page.mouse.click(x + width * 0.5, y + height * 0.5, { button: 'right' });
    await page.waitForTimeout(300);
    const restored = await inspectRenderedChart(page, chart);
    assert.ok(Math.abs(restored.zoomStart - before.zoomStart) < 0.01
      && Math.abs(restored.zoomEnd - before.zoomEnd) < 0.01, name + ' did not restore zoom');
  }
  await checkZoom(page.locator('.spectrum-panel .chart'), 'modeling');
  await page.locator('.nav-tabs').getByRole('button', { name: 'Численный эксперимент', exact: true }).click();
  await id('synth-calc').click();
  await id('synth-chart').waitFor();
  await page.waitForTimeout(300);
  await checkZoom(id('synth-chart'), 'synthesis');
  await finish('zoom-restored');
});

// DOM scrollWidth alone misses clipped input text and overflow inside split panes.
async function assertTextFits(page) {
  const clipped = await page.evaluate(async () => {
    await document.fonts.ready;
    const issues = [];
    const canvas = document.createElement('canvas').getContext('2d');
    for (const el of document.querySelectorAll([
      '.app-header', '.nav-tabs button', '.action-bar', '.run-controls', '.edit-tools', '.panel-title',
      '.status-bar', '.site-bar', '.field-summary', '.param-cell-head', '.param-cell-label',
      '.panel-scroll', '.spectrum-panel', '.workspace-scroll', '.settings-body', '.odf-plot-panel',
      '.synth-distortions-bar', '.site-bar button', '.fit-table-scroll', '.fit-table tbody td',
      '.nam-builder-body', '.nam-builder-side', '.nam-builder-main', '.nam-field small', '.nam-preview',
    ].join(','))) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) issues.push(el.className + ' overflows');
    }
    for (const el of document.querySelectorAll('.parameter-panel input.number')) {
      if (!el.clientWidth || !el.value) continue;
      const style = getComputedStyle(el);
      canvas.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
      const width = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (canvas.measureText(el.value).width > width + 1 || el.scrollWidth > el.clientWidth + 1) {
        issues.push(el.getAttribute('aria-label') + ' clips ' + el.value);
      }
    }
    return issues;
  });
  assert.deepEqual(clipped, [], 'Cropped text at ' + page.viewportSize().width + 'px');
}

test('Invariant 31 (typography): headings, values, labels and hints stay distinct and fit narrow panels', { timeout: 90_000 }, async (t) => {
  const { page, openFolder, errors, setTheme, done } = await setupBrowser(t, 834, 540);
  const dir = await fs.mkdtemp(path.join(artifacts, 'inv-type-'));
  await fs.cp(path.join(fixtures, 'py40'), dir, { recursive: true });
  await openFolder(dir, false);
  await setTheme('light');
  await assertTextFits(page);
  await page.setViewportSize({ width: 980, height: 720 });
  await page.getByTestId('workspace-nam-builder').click();
  await page.locator('#nam-par-auto').waitFor();
  await assertTextFits(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('nam-builder-dialog').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 834, height: 540 });
  const tab = (name) => page.locator('.nav-tabs').getByRole('button', { name }).click();
  await tab('Моделирование');
  await page.locator('.param-cell input.number').first().waitFor();
  await assertTextFits(page);
  for (const theme of ['dark', 'light']) {
    await setTheme(theme);
    const levels = await page.evaluate(() => {
      const ink = document.createElement('canvas').getContext('2d');
      return ['.parameter-panel h2', '.param-cell input.number', '.param-cell-label', '.section-hint'].map(selector => {
        const style = getComputedStyle(document.querySelector(selector));
        ink.clearRect(0, 0, 1, 1);
        ink.fillStyle = style.color;
        ink.fillRect(0, 0, 1, 1);
        return { alpha: ink.getImageData(0, 0, 1, 1).data[3], weight: Number(style.fontWeight), size: parseFloat(style.fontSize) };
      });
    });
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i - 1].alpha > levels[i].alpha, JSON.stringify(levels));
    assert.ok(levels[1].alpha - levels[2].alpha >= 50 && levels[3].alpha <= 155, JSON.stringify(levels));
    assert.equal(await page.locator('.parameter-section > summary').first().evaluate(el => getComputedStyle(el).fontWeight), '700');
    assert.ok(levels[0].weight > levels[1].weight && levels[1].weight > levels[2].weight);
    assert.ok(levels[1].size >= 14 && levels[2].size >= 13);
    if (theme === 'dark') {
      const palette = await page.evaluate(() => {
        const colors = getComputedStyle(document.documentElement);
        const canvas = document.createElement('canvas').getContext('2d');
        return ['--app', '--panel', '--control', '--accent', '--primary'].map(name => {
          canvas.fillStyle = colors.getPropertyValue(name).trim();
          canvas.fillRect(0, 0, 1, 1);
          return Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3));
        });
      });
      for (const [r, g, b] of palette.slice(0, 3)) {
        assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 12 && b >= g, 'Neutral charcoal surfaces');
      }
      for (const [r, g, b] of palette.slice(3)) assert.ok(r < g && g < b && b < 245, 'Soft blue accents');
    }
    await assertTextFits(page);
  }
  await page.setViewportSize({ width: 1152, height: 720 });
  const split = page.locator('.workbench-pane > .splitter');
  const initial = Number(await split.getAttribute('aria-valuenow'));
  for (let i = 0; i < 6; i++) await split.press('ArrowRight');
  await assertTextFits(page);
  for (let i = 0; i < 6; i++) await split.press('ArrowLeft');
  assert.equal(Number(await split.getAttribute('aria-valuenow')), initial);
  await page.setViewportSize({ width: 834, height: 540 });
  for (const [name, table] of [['Варьируемые', '.variables-table'], ['Расчёты', '.run-table']]) {
    await page.locator('.parameter-panel .panel-title').getByRole('button', { name, exact: true }).click();
    const body = page.locator(table + ' tbody');
    await body.waitFor();
    assert.ok(await body.locator('td.numeric-col').count() >= 3);
    assert.ok(await body.locator('td.numeric-col').evaluateAll(cells => cells.every(cell =>
      cell.dataset.label && getComputedStyle(cell, '::before').content !== 'none')));
    await assertTextFits(page);
  }
  await page.locator('.parameter-panel .panel-title').getByRole('button', { name: '.par', exact: true }).click();
  await tab('Численный эксперимент');
  await page.getByTestId('synthesis-tab').waitFor();
  await assertTextFits(page);
  await tab(/^ODF/);
  await page.locator('.odf-plot-panel').waitFor();
  await assertTextFits(page);
  const series = await fs.mkdtemp(path.join(artifacts, 'inv-type-series-'));
  await fs.cp(path.join(fixtures, 'lc-fl'), series, { recursive: true });
  await openFolder(series);
  await page.locator('.spectrum-picker').waitFor();
  await assertTextFits(page);
  assert.deepEqual(errors, []);
  done();
});

test('Invariant 32 (site legend): start and res line up, percentages stay separate and toggles are independent', { timeout: 90_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, setTheme, done } = await setupBrowser(t);
  const dir = await fs.mkdtemp(path.join(artifacts, 'inv-legend-'));
  await fs.cp(path.join(fixtures, 'py40'), dir, { recursive: true });
  await openFolder(dir);
  await page.getByTestId('calc-btn').click();
  await waitFinished(1);
  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const legend = page.locator('.component-options');
  const start = legend.locator('[data-curve-id="start:0"] input');
  const finish = legend.locator('[data-curve-id="finish:0"] input');
  await finish.check();
  await start.uncheck();
  await page.mouse.move(1, 1);
  for (const [width, theme] of [[1360, 'light'], [834, 'light'], [1152, 'dark'], [1360, 'dark']]) {
    await page.setViewportSize({ width, height: 860 });
    await setTheme(theme);
    await legend.scrollIntoViewIfNeeded();
    const tag = 'legend-' + width + '-' + theme;
    await legend.screenshot({ path: path.join(artifacts, tag + '.png') });
    if (width === 1360) await page.screenshot({ path: path.join(artifacts, tag + '-window.png') });
    // Reserve room for the widest valid fraction, including when selected and bold.
    const swatchGap = await legend.locator('[data-curve-id="finish:0"]').evaluate(label => {
      const pct = label.querySelector('.spin-fraction');
      const original = pct.textContent;
      try {
        pct.textContent = '100,0\u202f%';
        return pct.getBoundingClientRect().left - label.querySelector('.line-key').getBoundingClientRect().right;
      } finally {
        pct.textContent = original;
      }
    });
    assert.ok(swatchGap >= 3, `${tag}: only ${swatchGap}px before 100%`);
    const rows = await legend.evaluate(el => [...el.querySelectorAll('[data-component-group]')].map(row =>
      [...row.querySelectorAll('label')].map(label => {
        const key = label.querySelector('.curve-name');
        const pct = label.querySelector('.spin-fraction');
        return {
          left: label.querySelector('input').getBoundingClientRect().left,
          top: label.getBoundingClientRect().top,
          right: pct.getBoundingClientRect().right,
          gap: pct.getBoundingClientRect().left - key.getBoundingClientRect().right,
          clipped: label.scrollWidth > label.clientWidth + 1 || row.scrollWidth > row.clientWidth + 1,
          weight: Number(getComputedStyle(key).fontWeight),
          font: getComputedStyle(pct).fontFamily,
        };
      })));
    assert.deepEqual(rows.map(row => row.length), [4, 4]);
    assert.equal(new Set(rows[0].map(cell => cell.top)).size, width < 1000 ? 2 : 1);
    for (const [i, cell] of rows[0].entries()) {
      const other = rows[1][i];
      assert.ok(Math.abs(cell.left - other.left) < 1 && Math.abs(cell.right - other.right) < 1, JSON.stringify(rows));
      for (const entry of [cell, other]) {
        assert.ok(!entry.clipped && entry.gap >= 8 && entry.weight >= 600, JSON.stringify(entry));
        assert.doesNotMatch(entry.font, /mono|consolas/i);
      }
    }
  }
  await legend.locator('[data-curve-id="start:0"] .spin-fraction').click();
  assert.ok(await start.isChecked() && await finish.isChecked());
  await finish.press('Space');
  assert.ok(await start.isChecked() && !await finish.isChecked());
  await setTheme('light');
  await page.locator('.nav-tabs').getByRole('button', { name: 'Численный эксперимент', exact: true }).click();
  await page.getByTestId('synth-import').click();
  await page.getByTestId('synth-import-input').click();
  await page.getByTestId('synth-calc').click();
  await page.locator('.synth-plot-panel').getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const synth = page.locator('[data-component-group="synth-sites"]');
  await synth.waitFor();
  assert.equal(await synth.locator('.spin-fraction').count(), 4);
  const firstSite = page.getByTestId('synth-curve-site-1');
  const wasChecked = await firstSite.isChecked();
  await synth.locator('.spin-fraction').first().click();
  assert.equal(await firstSite.isChecked(), !wasChecked);
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(artifacts, 'legend-synth-window.png') });
  await legend.screenshot({ path: path.join(artifacts, 'legend-synth.png') });
  assert.ok(await synth.locator('label').evaluateAll(cells => cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1)));
  assert.deepEqual(errors, []);
  done();
});

test('Invariant 33 (parameter panel): views left, counts right, magnetic field matches the other sections', { timeout: 90_000 }, async (t) => {
  const { page, openFolder, errors, setTheme, done } = await setupBrowser(t);
  const dir = await fs.mkdtemp(path.join(artifacts, 'inv-panel-'));
  await fs.cp(path.join(fixtures, 'py40'), dir, { recursive: true });
  await openFolder(dir);
  const panel = page.locator('.parameter-panel');
  const field = panel.locator('.field-summary-grid');
  const counts = panel.locator('.count-strip');
  const views = panel.getByRole('button', { name: '.par', exact: true });
  await field.waitFor();
  for (const [width, theme] of [[1360, 'light'], [834, 'light'], [1152, 'dark'], [1360, 'dark']]) {
    await page.setViewportSize({ width, height: 860 });
    await setTheme(theme);
    await page.mouse.move(1, 1);
    await panel.screenshot({ path: path.join(artifacts, 'panel-' + width + '-' + theme + '.png') });
    if (width === 1360) await page.screenshot({ path: path.join(artifacts, 'window-' + theme + '.png') });
    await assertTextFits(page);
    const box = await panel.boundingBox();
    const tab = await views.boundingBox();
    assert.ok(tab.x - box.x < 20, 'View selector should start at the left of the panel');
    const last = await counts.locator(':scope > span').last().boundingBox();
    assert.ok(box.x + box.width - last.x - last.width < 35, 'Counts should end at the right edge');
    const sections = panel.locator('.parameter-section');
    const heading = sections.first().locator(':scope > summary');
    assert.equal((await heading.textContent()).trim(), 'Режим и магнитное поле');
    const top = await sections.first().boundingBox();
    const next = await sections.nth(1).boundingBox();
    assert.ok(Math.abs(top.x - next.x) < 1 && Math.abs(top.width - next.width) < 1);
    assert.equal(await field.locator('input').count(), 6);
  }
  await setTheme('light');
  const heading = panel.locator('.parameter-section > summary').first();
  await panel.locator('.more-fields > summary').click();
  assert.equal(await panel.locator('.more-fields input:visible').count(), 7);
  await heading.click();
  assert.ok(!await field.isVisible());
  await panel.getByRole('button', { name: 'Сайт 2', exact: true }).click();
  assert.ok(!await field.isVisible(), 'Switching sites should not reopen global fields');
  await heading.click();
  await field.waitFor();
  const siteBar = panel.getByTestId('site-bar');
  const pinned = await siteBar.boundingBox();
  await panel.locator('.panel-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.equal((await siteBar.boundingBox()).y, pinned.y);
  await page.getByTestId('par-source-result').click();
  assert.ok(!await counts.isVisible());
  assert.ok(await field.locator('input').first().isDisabled());
  await page.getByTestId('par-source-input').click();
  assert.ok(await counts.isVisible());
  assert.ok(await field.locator('input').first().isEnabled());
  const series = await fs.mkdtemp(path.join(artifacts, 'inv-panel-series-'));
  await fs.cp(path.join(fixtures, 'lc-fl'), series, { recursive: true });
  await page.setViewportSize({ width: 834, height: 720 });
  await openFolder(series);
  await page.locator('.spectrum-picker').waitFor();
  assert.equal(await counts.locator(':scope > span').count(), 3);
  const source = await page.getByTestId('par-source-input').boundingBox();
  const slider = await page.getByTestId('par-slider-toggle').boundingBox();
  assert.ok(Math.abs(source.y + source.height / 2 - slider.y - slider.height / 2) < 2);
  await assertTextFits(page);
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.locator('.nav-tabs').getByRole('button', { name: /^ODF/ }).click();
  const odf = await page.locator('.odf-workspace').boundingBox();
  const odfSource = await page.getByTestId('odf-source-result').boundingBox();
  assert.ok(odf.x + odf.width - odfSource.x - odfSource.width < 24, 'ODF source stays right-aligned');
  assert.deepEqual(errors, []);
  done();
});

test('Invariant 34 (synthesis): primary parameters precede basis and calculations respect folded panels', { timeout: 90_000 }, async (t) => {
  const { page, openFolder, errors, setTheme, done } = await setupBrowser(t);
  const dir = await fs.mkdtemp(path.join(artifacts, 'inv-synth-fold-'));
  await fs.cp(path.join(fixtures, 'py40'), dir, { recursive: true });
  await openFolder(dir);
  await setTheme('light');
  const control = id => page.getByTestId('synth-' + id);
  const headings = () => page.locator('.parameter-panel .parameter-groups > .parameter-section > summary')
    .evaluateAll(rows => rows.slice(0, 3).map(row => row.firstChild.textContent.trim()));
  const expected = ['Режим и магнитное поле', 'Основные параметры', 'Базис и решатель'];
  const modelHeadings = await headings();
  await page.locator('.parameter-panel').screenshot({ path: path.join(artifacts, 'model-parameters.png') });
  const primary = page.locator('.parameter-panel .parameter-groups > .parameter-section > summary').filter({ hasText: expected[1] });
  await primary.click();
  await page.mouse.move(1, 1);
  await page.locator('.parameter-panel').screenshot({ path: path.join(artifacts, 'section-order.png') });
  await primary.click();
  await page.locator('.nav-tabs').getByRole('button', { name: 'Численный эксперимент', exact: true }).click();
  await control('import').click();
  await control('import-input').click();
  const noise = control('distortions-toggle');
  const sites = page.locator('.synth-plot-panel .legend-actions [aria-expanded]');
  const initialNoise = await noise.getAttribute('aria-pressed');
  await page.evaluate(() => {
    const api = window.go.main.App;
    const run = api.SynthesizeSpectrum;
    window.synthCompleted = 0;
    api.SynthesizeSpectrum = async request => {
      const result = await run(request);
      window.synthCompleted++;
      return result;
    };
  });
  const waitForCalc = async n => {
    await page.waitForFunction(count => window.synthCompleted === count &&
      document.querySelector('[data-testid=synth-export]')?.disabled === false, n);
    await control('chart').waitFor();
  };
  async function checkPanels(expanded) {
    assert.equal(await sites.getAttribute('aria-expanded'), String(expanded));
    assert.equal(await noise.getAttribute('aria-expanded'), String(expanded));
    assert.equal(await noise.getAttribute('aria-pressed'), String(expanded));
    assert.equal(await control('distortions-bar').isVisible(), expanded);
    assert.equal(await page.locator('[data-component-group="synth-sites"]').isVisible(), expanded);
  }
  await control('calc').click();
  await waitForCalc(1);
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(artifacts, 'synthesis-first-calc.png') });
  assert.deepEqual({ initialNoise, modelHeadings, synthesisHeadings: await headings(), sites: await sites.getAttribute('aria-expanded') },
    { initialNoise: 'false', modelHeadings: expected, synthesisHeadings: expected, sites: 'false' });
  await checkPanels(false);
  await control('reset-view-btn').click();
  await checkPanels(false);
  await sites.click();
  await noise.click();
  await checkPanels(true);
  await control('curve-site-1').uncheck();
  await control('snr-50').click();
  await control('calc').click();
  await waitForCalc(2);
  await checkPanels(true);
  assert.ok(!await control('curve-site-1').isChecked());
  await page.screenshot({ path: path.join(artifacts, 'synthesis-open.png') });
  await sites.click();
  await noise.click();
  await control('auto').check();
  const b0 = control('b0');
  await b0.fill(String(Number(await b0.inputValue()) + 1));
  await b0.press('Enter');
  await waitForCalc(3);
  await checkPanels(false);
  assert.equal(Number(await control('metric-snr').getAttribute('data-value')), 50);
  await control('auto').uncheck();
  await page.setViewportSize({ width: 834, height: 540 });
  await setTheme('dark');
  await assertTextFits(page);
  await page.screenshot({ path: path.join(artifacts, 'synthesis-compact-dark.png') });
  await setTheme('light');
  await page.setViewportSize({ width: 1360, height: 860 });
  await sites.click();
  await noise.click();
  await checkPanels(true);
  await control('reset').click();
  assert.equal(await noise.getAttribute('aria-expanded'), 'false');
  await page.locator('.synth-plot-panel .chart-empty strong').waitFor();
  await control('import').click();
  await control('import-input').click();
  await control('calc').click();
  await waitForCalc(4);
  await control('chart').locator('canvas').first().waitFor();
  await checkPanels(false);
  await setTheme('dark');
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(artifacts, 'synthesis-after-reset-dark.png') });
  await setTheme('light');
  assert.deepEqual(errors, []);
  done();
});

test('Invariant 35 (saved results): Manual NAM file reselection rescans disk status before Save, and Calc with Kcontrol=2 preserves existing res.dat', { timeout: 240_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-rescan-calc-k2-'));
  await prepareFastFitPy40(workDir);

  // Create a distinct Kcontrol=2 input PAR ("replay.par", shifted by +2.5 G so its curve differs from res.dat)
  // plus existing reference res.par and res.dat, while initial namODFR.nam points to res.par -> replay.par -> replay.dat.
  const origStart = await fs.readFile(path.join(workDir, 'start.par'), 'utf8');
  const k2Lines = origStart.split(/\r?\n/);
  k2Lines[0] = k2Lines[0].replace(/^\s*\d+/, ' 2');
  let shiftedOnce = false;
  for (let i = 0; i < k2Lines.length; i++) {
    if (!shiftedOnce && /Shift,\s*phase,\s*content/i.test(k2Lines[i])) {
      shiftedOnce = true;
      k2Lines[i] = k2Lines[i].replace(/^(\s*)([+-]?\d+(?:\.\d+)?)/, (_, sp, v) => `${sp}${(Number(v) + 2.5).toFixed(6)}`);
    }
  }
  assert.ok(shiftedOnce, 'py40 must have an editable Shift row');
  await fs.writeFile(path.join(workDir, 'replay.par'), k2Lines.join('\n'), 'utf8');
  await fs.writeFile(path.join(workDir, 'res.par'), origStart, 'utf8');
  const existingDat = await fs.readFile(path.join(workDir, 'res.dat'), 'utf8');
  const resDatHashBefore = crypto.createHash('sha256').update(existingDat).digest('hex');
  const resParHashBefore = crypto.createHash('sha256').update(origStart).digest('hex');
  await fs.writeFile(path.join(workDir, 'replay.dat'), existingDat, 'utf8');

  const initialNam = '1\nODF.par,ODFres.par, 1\nres.par,replay.par,hgo-040.esr,replay.dat, 0\nend\n';
  await fs.writeFile(path.join(workDir, 'namODFR.nam'), initialNam, 'utf8');

  // Step 1: Open workspace tab (stay on Workspace tab, do NOT go to Modeling yet)
  await openFolder(workDir, false);
  await page.locator('.workspace-table').waitFor();

  // Step 2: Manually reselect existing files in the folder WITHOUT clicking "Сохранить" yet
  const fillRow = async (roleLabel, value) => {
    const row = page.locator('.workspace-table tr').filter({ has: page.locator('th', { hasText: roleLabel }) }).first();
    const input = row.locator('input.inline-path');
    await input.fill(value);
    return row;
  };
  const parInRow = await fillRow('Исходный PAR', 'replay.par');
  const parOutRow = await fillRow('Результат PAR', 'res.par');
  const specOutRow = await fillRow('Результат DAT', 'res.dat');
  await page.waitForFunction(() => !document.querySelector('.workspace-table [data-status="checking"]'));
  assert.equal(await fs.readFile(path.join(workDir, 'namODFR.nam'), 'utf8'), initialNam);
  assert.ok(await page.getByTestId('save-btn').isEnabled(), 'Disk checks must keep the draft dirty');

  // Every reselected file already exists on disk — must immediately show "found" ("Найден"), not "missing"/"pending"!
  assert.equal(await parInRow.locator('.file-status').getAttribute('data-status'), 'found',
    'Manual reselection of existing replay.par must show status=found before Save');
  assert.equal(await parOutRow.locator('.file-status').getAttribute('data-status'), 'found',
    'Manual reselection of existing res.par must show status=found before Save');
  assert.equal(await specOutRow.locator('.file-status').getAttribute('data-status'), 'found',
    'Manual reselection of existing res.dat must show status=found before Save');

  // Step 3: Save NAM and switch to Modeling
  await page.screenshot({ path: path.join(artifacts, '35-before-save.png') });
  await page.getByTestId('save-btn').click();
  await confirmModifyCurrent(page);
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-btn"] .activity-dot'));
  const savedNam = await fs.readFile(path.join(workDir, 'namODFR.nam'), 'utf8');
  assert.match(savedNam.replaceAll("'", ''), /replay\.par,\s*res\.par,\s*hgo-040\.esr,\s*res\.dat/);
  assert.equal(await fs.readFile(path.join(workDir, 'replay.par'), 'utf8'), k2Lines.join('\n'));
  await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
  await page.locator('.spectrum-panel').waitFor();

  await page.waitForFunction(() => document.querySelector('.metric-strip strong')?.textContent?.match(/[0-9]/));
  const metricsBefore = await readMetricStrip(page);
  const lossBefore = parseDisplayNumber(metricsBefore['Loss']);
  assert.ok(Number.isFinite(lossBefore), `Expected finite Loss from existing res.dat before Calc, got ${JSON.stringify(metricsBefore)}`);

  // Step 4: Click "Рассчитать" with Kcontrol=2 in replay.par
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  const guardDialog = page.getByTestId('modeling-target-dialog');
  if (await guardDialog.isVisible({ timeout: 1_500 }).catch(() => false)) {
    await page.getByTestId('modeling-modify-current').click();
  }
  await waitFinished(1);

  // Existing res.dat and res.par must NOT be overwritten by single-point "Рассчитать"
  const resDatHashAfter = crypto.createHash('sha256').update(await fs.readFile(path.join(workDir, 'res.dat'), 'utf8')).digest('hex');
  const resParHashAfter = crypto.createHash('sha256').update(await fs.readFile(path.join(workDir, 'res.par'), 'utf8')).digest('hex');
  assert.equal(resDatHashAfter, resDatHashBefore,
    'Calc ("Рассчитать") with Kcontrol=2 must NOT overwrite existing res.dat');
  assert.equal(resParHashAfter, resParHashBefore,
    'Calc ("Рассчитать") with Kcontrol=2 must NOT overwrite existing res.par');

  // Start spectrum ("replay") must exist and differ from preserved "res" (not two identical curves with ΔLoss=0)
  const startDatFile = await resolveStartDatPath(workDir, 'res.dat', '');
  const startMetrics = await parseRawDatMetrics(startDatFile);
  const finishMetrics = await parseRawDatMetrics(path.join(workDir, 'res.dat'));
  assert.notEqual(
    startMetrics.sseUnw.toFixed(4),
    finishMetrics.sseUnw.toFixed(4),
    `Calc must leave start (replay=${startMetrics.sseUnw}) distinct from preserved finish (res=${finishMetrics.sseUnw})`,
  );

  // The solver can finish before the refreshed start spectrum reaches the chart.
  await page.locator('.metric-strip > div').filter({ hasText: 'ΔLoss weighted' })
    .locator('strong').filter({ hasText: /\d/ }).waitFor();
  const strip = await readMetricStrip(page);
  assertCloseRel(lossBefore, finishMetrics.sseUnw, 1e-3, 'Saved Loss before Calc');
  assertCloseRel(parseDisplayNumber(strip['Loss']), finishMetrics.sseUnw, 1e-3, 'Saved Loss after Calc');
  await page.screenshot({ path: path.join(artifacts, '35-after-calc.png') });
  assertCloseRel(parseDisplayNumber(strip['ΔLoss weighted']), finishMetrics.sseW - startMetrics.sseW, 1e-3, 'ΔLoss weighted');
  const chart = await inspectRenderedChart(page);
  for (const id of ['0.start', '0.finish']) {
    assert.ok(chart.series.some((s) => s.id === id && s.points > 0), JSON.stringify(chart.series));
  }

  // Invert PAR roles but keep the DAT. Names follow the displayed samples,
  // while the editor must follow the newly assigned parameter files.
  const snapshot = await fs.readFile(startDatFile);
  await page.locator('.nav-tabs').getByRole('button', { name: 'Рабочая папка', exact: true }).click();
  await fillRow('Исходный PAR', 'res.par');
  await fillRow('Результат PAR', 'replay.par');
  // Modification of this workspace was already confirmed on the first save.
  await page.getByTestId('save-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-btn"] .activity-dot'));
  const reassigned = await fs.readFile(path.join(workDir, 'namODFR.nam'), 'utf8');
  assert.match(reassigned.replaceAll("'", ''), /res\.par,\s*replay\.par,\s*hgo-040\.esr,\s*res\.dat/);
  await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
  const previous = page.getByTestId('previous-start');
  await previous.waitFor();
  assert.equal(await page.getByTestId('par-source-input').textContent(), 'res');
  assert.equal(await page.getByTestId('par-source-result').textContent(), 'replay');
  const fractions = page.locator('.parameter-panel .spin-fraction');
  assert.equal(await fractions.count(), 0, 'Previous start fractions cannot describe the new input PAR');
  await page.getByTestId('par-source-result').click();
  assert.equal(await fractions.count(), 0, 'The output PAR does not correspond to this DAT');
  await page.getByTestId('par-source-input').click();
  const toggle = id => page.locator('.spectrum-panel [data-curve-id="' + id + '"] input');
  const group = id => page.locator('.spectrum-panel [data-component-group="' + id + '"] strong');
  if (!await toggle('finish:1').isVisible()) await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  assert.equal(await group('start').innerText(), 'replay');
  assert.equal(await group('finish').innerText(), 'res');
  await toggle('finish').uncheck();
  await toggle('start').check();
  await toggle('finish:1').check();
  const swapped = (await inspectRenderedChart(page)).series;
  assert.equal(swapped.find(s => s.id === '0.start')?.name, 'replay');
  assert.equal(swapped.find(s => s.id === '0.finish:1')?.name, 'res · 2');
  assert.ok(!swapped.some(s => s.id === '0.finish'));
  assert.deepEqual(await fs.readFile(startDatFile), snapshot);
  await page.screenshot({ path: path.join(artifacts, '35-swapped.png') });
  await page.getByTestId('calc-btn').click();
  await waitFinished(2);
  await previous.waitFor({ state: 'detached' });
  assert.equal(await fractions.count(), 4);
  assert.notEqual(await group('start').innerText(), await group('finish').innerText());
  assert.equal(await fs.readFile(path.join(workDir, 'res.dat'), 'utf8'), existingDat);
  assert.equal(await fs.readFile(path.join(workDir, 'res.par'), 'utf8'), origStart);
  assert.equal(await fs.readFile(path.join(workDir, 'replay.par'), 'utf8'), k2Lines.join('\n'));
  assert.notDeepEqual(await fs.readFile(startDatFile), snapshot);
  await page.screenshot({ path: path.join(artifacts, '35-swapped-calc.png') });
  assert.deepEqual(errors, []);
  done();
});

test('Invariant 36 (file status): draft paths, ESR picker, missing outputs, undo and stale disk checks', async (t) => {
  const { page, errors, openFolder, done } = await setupBrowser(t);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'inv-draft-paths-'));
  await prepareFastFitPy40(workDir);
  const nam = path.join(workDir, 'namODFR.nam');
  const before = await fs.readFile(nam);
  const parentFile = workDir + '-outside.esr';
  await fs.copyFile(path.join(workDir, 'hgo-040.esr'), parentFile);
  await openFolder(workDir, false);

  const row = (label) => page.locator('.workspace-table tr').filter({ has: page.locator('th', { hasText: label }) });
  const setPath = async (label, name) => row(label).locator('input.inline-path').fill(name);
  const expectStatus = (label, status) => row(label).locator('.file-status[data-status="' + status + '"]').waitFor();
  const esr = 'Спектр ESR';
  const prep = page.getByTestId('workspace-prep-esr-0-0');
  await setPath('Исходный PAR', 'missing.par');
  await setPath('Результат PAR', 'future.par');
  await setPath('Результат DAT', 'future.dat');
  await setPath(esr, 'missing.esr');
  await expectStatus('Исходный PAR', 'missing');
  await expectStatus('Результат PAR', 'pending');
  await expectStatus('Результат DAT', 'pending');
  await expectStatus(esr, 'missing');
  assert.equal(await prep.count(), 0);

  // The chosen name has not changed but a file has just appeared.
  const newlyCreated = path.join(workDir, 'future.dat');
  await fs.copyFile(path.join(workDir, 'res.dat'), newlyCreated);
  await page.evaluate((file) => { window.go.main.App.PickFile = async () => file; }, newlyCreated);
  await row('Результат DAT').locator('button.icon-btn').click();
  await expectStatus('Результат DAT', 'found');
  assert.deepEqual(await fs.readFile(nam), before);

  // Substitute only the OS file dialog. Disk checks, edits and Undo run in the real app.
  await page.evaluate((file) => { window.go.main.App.PickFile = async () => file; }, parentFile);
  await row(esr).locator('button.icon-btn').click();
  await expectStatus(esr, 'found');
  await prep.waitFor();
  const relative = '../' + path.basename(parentFile);
  await setPath(esr, process.platform === 'win32' ? relative.replaceAll('/', '\\').toUpperCase() : relative);
  await expectStatus(esr, 'found');
  await prep.waitFor();
  await setPath('Исходный ODF', 'ODFres.par');
  await setPath('Результат ODF', 'ODF.par');
  await expectStatus('Исходный ODF', 'found');
  await expectStatus('Результат ODF', 'found');

  // A slow result for the previous name must not hide a new file.
  await page.evaluate(() => {
    const api = window.go.main.App;
    const check = api.CheckWorkspaceFiles;
    api.CheckWorkspaceFiles = async (dir, draft) => {
      const result = await check(dir, draft);
      if (!window.releaseCheck && draft.tasks[0].spectra[0].specOut === 'late.dat') {
        await new Promise((resolve) => { window.releaseCheck = resolve; });
      }
      return result;
    };
  });
  await setPath('Результат DAT', 'late.dat');
  await page.waitForFunction(() => !!window.releaseCheck);
  await fs.copyFile(path.join(workDir, 'res.dat'), path.join(workDir, 'fresh.dat'));
  await setPath('Результат DAT', 'fresh.dat');
  await expectStatus('Результат DAT', 'found');
  await page.evaluate(() => window.releaseCheck());
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await row('Результат DAT').locator('.file-status').getAttribute('data-status'), 'found');
  await page.locator('.workspace-title').click();
  await page.keyboard.press('Control+z');
  await expectStatus('Результат DAT', 'pending');
  assert.ok(await page.getByTestId('save-btn').isEnabled());
  assert.deepEqual(await fs.readFile(nam), before);
  assert.deepEqual(errors, []);
  done();
});

// This scenario uses the actual public distribution, never a private workspace.
test('Invariant 37 (Studies): all 42 shipped results survive two calculations including a parameter change', { timeout: 300_000 }, async (t) => {
  const { page, errors, openFolder, waitFinished, done } = await setupBrowser(t, 1520, 980);
  const examples = process.env.ODFR_UI_EXAMPLES ?? fileURLToPath(new URL('../../../../examples/', import.meta.url));
  let count = 0;
  for (const sample of ['LC-FL', 'LC-PR', 'ISO-FL']) {
    const dir = await fs.mkdtemp(path.join(artifacts, 'study-' + sample + '-'));
    await fs.cp(path.join(examples, 'Studies', 'GO-Membranes-Orientational-Order', sample), dir, { recursive: true });
    const output = path.join(dir, 'results');
    const names = (await fs.readdir(output)).sort();
    assert.equal(names.length, 29);
    const digest = async (name) => crypto.createHash('sha256').update(await fs.readFile(path.join(output, name))).digest('hex');
    const saved = () => Promise.all(names.map(digest));
    const original = await saved();
    await openFolder(dir);
    await page.locator('.spectrum-panel [data-curve-id="finish"] input').check();
    await page.waitForFunction(() => document.querySelector('.solver-note')?.textContent.includes('без подгонки'));
    const chart = await inspectRenderedChart(page);
    assert.ok(chart.series.some(s => s.id === '0.finish' && s.points === 1024));
    await page.getByTestId('calc-btn').click();
    await waitFinished(++count);
    assert.deepEqual(await saved(), original);
    const starts = names.filter(n => n.endsWith('.dat')).map(n => n.replace('.dat', '_start.dat'));
    assert.equal(starts.length, 14);
    const before = await Promise.all(starts.map(digest));
    const shift = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
    await shift.fill(String(Number(await shift.inputValue()) + 0.4));
    await shift.press('Enter');
    await page.getByTestId('save-btn').click();
    await confirmModifyCurrent(page);
    await page.waitForFunction(() => document.querySelector('[data-testid="save-btn"]')?.disabled);
    await page.getByTestId('calc-btn').click();
    await waitFinished(++count);
    assert.notEqual(await digest(starts[0]), before[0]);
    assert.deepEqual(await saved(), original);
  }
  assert.deepEqual(errors, []);
  done();
});
