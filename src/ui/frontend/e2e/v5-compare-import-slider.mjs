import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');

const url = process.env.ODFR_UI_TEST_URL;
const artifacts = process.env.ODFR_UI_TEST_SCREENSHOTS;
const fixtures = process.env.ODFR_UI_TEST_FIXTURES;
const browserPath = process.env.ODFR_UI_TEST_BROWSER;

async function writeSyntheticBES3T(dir, stem = 'powder') {
  const n = 256;
  const xminMt = 330.0;
  const xwidMt = 10.0;
  const dsc = [
    '#DESC 1.2 * DESCRIPTOR INFORMATION ***********************',
    'DSRC EXP',
    'BSEQ BIG',
    'IKKF REAL',
    'XTYP IDX',
    'YTYP NODATA',
    'ZTYP NODATA',
    'IRFMT D',
    `XPTS ${n}`,
    `XMIN ${xminMt.toFixed(6)}`,
    `XWID ${xwidMt.toFixed(6)}`,
    "XUNI 'mT'",
    'MWFQ 9.422531e+09',
    '*',
  ].join('\n');
  const buf = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) {
    const hG = (xminMt + (xwidMt * i) / (n - 1)) * 10;
    const t = (2 * i) / (n - 1) - 1;
    // Nitroxide-like 3-line derivative + quadratic baseline + slight ripple, inverted sign.
    const d1 = -((hG - 3334) / 3.8) * Math.exp(-0.5 * ((hG - 3334) / 3.8) ** 2);
    const d2 = -((hG - 3350) / 3.2) * Math.exp(-0.5 * ((hG - 3350) / 3.2) ** 2);
    const d3 = -0.75 * ((hG - 3366) / 4.2) * Math.exp(-0.5 * ((hG - 3366) / 4.2) ** 2);
    const baseline = 0.22 + 0.11 * t + 0.06 * t * t;
    const ripple = 0.015 * Math.sin(i * 1.9);
    const y = -(0.85 * (d1 + d2 + d3)) + baseline + ripple;
    buf.writeDoubleBE(y, i * 8);
  }
  const dtaPath = path.join(dir, `${stem}.DTA`);
  const dscPath = path.join(dir, `${stem}.DSC`);
  await fs.writeFile(dscPath, dsc, 'utf8');
  await fs.writeFile(dtaPath, buf);
  return { dtaPath, dscPath };
}

async function createTwoSpectrumWorkspace(root) {
  const dir = await fs.mkdtemp(path.join(root, 'compare-'));
  const makeEsr = (center, width) => {
    const lines = ['# Synthetic two-spectrum fixture', 'Freq. = 9.4', 'Spectr:'];
    const n = 256;
    for (let i = 0; i < n; i++) {
      const h = 3300 + (90.5 * i) / (n - 1);
      const d = (h - center) / width;
      const y = -0.9 * d * Math.exp(-0.5 * d * d);
      lines.push(`  ${h.toFixed(6)}  ${y.toExponential(8)}`);
    }
    return lines.join('\n') + '\n';
  };
  await fs.writeFile(path.join(dir, 'spectrum-1.esr'), makeEsr(3345.2, 2.4), 'utf8');
  await fs.writeFile(path.join(dir, 'spectrum-2.esr'), makeEsr(3345.6, 3.2), 'utf8');

  const makePar = (keyIparm, nprm, shift, w, shiftFlag, contentFlag, wFlag) => [
    ` 3     ${keyIparm}     3   Kcontrol, keyiparm, keyCov`,
    ` ${nprm}     1   number of var, number of sites`,
    ' 256   1   number of points, NumAve',
    ' 1     1   key for exp.spectr,key for calc.spectr',
    ' 0.0   1.00000 0   Shift for exp.spectr, exp.noise, weighted/unweighted',
    ' 3345.0 -45.0 45.5   B0, fieldi, fieldf',
    ' 1.0E-04 1.0E-04 1.0E-05   (XTOL),(FTOL),gradient(GTOL)',
    ' 0     0.000000   twice the nuclear spin [in2], gamman',
    ' 0     number of additinal nuclea',
    ' 1     0   NORT, keyLib',
    ' 0     0   diffusion model,number of potential terms',
    ' 1     0   Lorentz frame,number of sites for jumps',
    ' 1.0E-04   0   error tolerance [cgtol],number of Lanczos/CG steps',
    ' 20 11 10 4 0',
    ' 0 0 0   non-Brownian flags ml,mxy,mzz',
    ' flag',
    ` ${shift}  ${shiftFlag}   0.0  0   2.0  ${contentFlag}  Shift, phase, content`,
    ' 0.5  0   0.0  0   0.0  0   0.0  0  gib0,gib2,gibX',
    ` ${w}  ${wFlag}   ${w}  5   ${w}  5   0.0  0  Lorentz width,rsv`,
    ' 2.006  0   2.006  0   2.006  0  g-values',
    ' 0.0  0   0.0  0   0.0  0  A-values',
    ' 0.0  0   0.0  0   0.0  0  magnetic tilt [alm,bem,gam]',
    ' 1.0E+07  0   1.0E+07  0   1.0E+07  0  diffusion tensor [dx,dy,dz]',
    ' 0.0  0   0.0  0   0.0  0  diffusion tilt [ald,bed,gad]',
    ' 0.0  0   0.0  0   0.0  0  [pml,pmxy,pmzz]',
    ' 0.0  0   0.0  0   0.0  0  jumps [djf]),(djfprp),(oss)',
    ' 0.0  0   0.0  0   0.0  0  potentials 1',
    ' 0.0  0   0.0  0   0.0  0  potentials 2',
    ' 0.0  0   0.0  0   0.0  0  angles',
    ' 0.0  0   0.0  0   0.0  0  librations 1',
    ' 0.0  0   0.0  0   0.0  0  librations 2',
  ].join('\n') + '\n';
  await fs.writeFile(path.join(dir, 'spectrum-1.par'), makePar(0, 2, 0.2, 1.8, 0, 1, 1), 'utf8');
  await fs.writeFile(path.join(dir, 'spectrum-2.par'), makePar(0, 0, 0.2, 1.8, 0, 0, 0), 'utf8');
  await fs.copyFile(path.join(fixtures, 'py40', 'ODF.par'), path.join(dir, 'ODF.par'));
  const nam = [
    '1',
    "'ODF.par', 'ODFres.par', 2",
    "'spectrum-1.par', 'res1.par', 'spectrum-1.esr', 'res1.dat', 0",
    "'spectrum-2.par', 'res2.par', 'spectrum-2.esr', 'res2.dat', 0",
    "'end'",
  ].join('\n') + '\n';
  await fs.writeFile(path.join(dir, 'namODFR.nam'), nam, 'utf8');
  return dir;
}

async function setupBrowser(t, width = 1280, height = 800) {
  assert.ok(url && artifacts && fixtures, 'Set ODFR_UI_TEST_URL, ODFR_UI_TEST_SCREENSHOTS, ODFR_UI_TEST_FIXTURES');
  await fs.mkdir(artifacts, { recursive: true });
  const browser = await chromium.launch(browserPath ? { executablePath: browserPath, headless: true } : { channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  let complete = false;
  t.after(async () => {
    try {
      if (!complete) {
        await page.screenshot({ path: path.join(artifacts, `failure-${Date.now()}.png`) });
      }
    } finally {
      await browser.close();
    }
  });
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(20_000);

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.go?.main?.App?.OpenWorkspace && window.runtime));
  if (await page.evaluate(() => document.documentElement.lang || 'ru') !== 'ru') {
    await page.getByTestId('open-settings-btn').click();
    await page.locator('.settings-dialog').waitFor();
    await page.getByTestId('settings-lang-ru').click();
    await page.locator('.settings-dialog footer button.primary').click();
    await page.waitForFunction(() => document.documentElement.lang === 'ru');
  }
  await page.evaluate(() => {
    const api = window.go.main.App;
    const origCalc = api.RunSingleCalc;
    const origFit = api.RunFit;
    const origSynth = api.SynthesizeSpectrum;
    window.v5QA = { finished: [], calcCalls: 0, fitCalls: 0, synthCalls: 0 };
    api.RunSingleCalc = (req) => { window.v5QA.calcCalls++; return origCalc(req); };
    api.RunFit = (req) => { window.v5QA.fitCalls++; return origFit(req); };
    api.SynthesizeSpectrum = (req) => { window.v5QA.synthCalls++; return origSynth(req); };
    window.runtime.EventsOnMultiple('run:finished', (ev) => window.v5QA.finished.push(ev), -1);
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
    await page.waitForFunction((count) => window.v5QA.finished.length >= count, expectedCount, { timeout: 120_000 });
    const ev = await page.evaluate((idx) => window.v5QA.finished[idx], expectedCount - 1);
    assert.equal(ev.status, 'complete', JSON.stringify(ev));
    assert.equal(ev.exitCode, 0, JSON.stringify(ev));
    await page.waitForFunction(() => !document.querySelector('.status-dot[data-state="running"], .status-dot[data-state="stopping"]'));
    await page.waitForTimeout(350);
    return ev;
  }

  async function assertNoHorizontalOverflow() {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, `Horizontal overflow detected: ${overflow}px`);
  }

  return {
    page, errors, setTheme, openFolder, waitFinished, assertNoHorizontalOverflow,
    done: () => { complete = true; },
  };
}

test('v5 Scenario 1: Run comparison (Run A vs Run B) with global + per-spectrum loss and slider hidden on Runs tab', { timeout: 180_000 }, async (t) => {
  const { page, errors, setTheme, openFolder, waitFinished, assertNoHorizontalOverflow, done } = await setupBrowser(t, 1280, 800);
  const workDir = await createTwoSpectrumWorkspace(artifacts);
  await setTheme('light');
  await openFolder(workDir, true);

  // Run model-A fit
  const labelInput = page.locator('#run-label');
  await labelInput.fill('model-A');
  await labelInput.press('Enter');
  await page.getByRole('button', { name: 'Подогнать', exact: true }).click();
  await page.getByTestId('modeling-modify-current').click();
  await waitFinished(1);

  // Tweak Shift & W so model-B differs clearly, then fit model-B
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  await shiftInput.fill('1.75');
  await shiftInput.press('Enter');
  const wInput = page.locator('[data-parameter-path="pars.0.sites.0.w.0.value"] input');
  await wInput.fill('5.5');
  await wInput.press('Enter');
  await page.locator('.edit-tools button', { hasText: 'Сохранить' }).click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.edit-tools button')).some((b) => b.textContent?.trim() === 'Сохранить' && b.disabled));

  await labelInput.fill('model-B');
  await labelInput.press('Enter');
  await page.getByRole('button', { name: 'Подогнать', exact: true }).click();
  await waitFinished(2);

  // Switch active back to model-A, open Расчёты
  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();
  await page.locator('.run-table').waitFor();

  // Verify slider toggle is HIDDEN on Расчёты and Варьируемые!
  assert.equal(await page.getByTestId('par-slider-toggle').count(), 0, 'Slider toggle must NOT appear on Расчёты tab');
  await page.locator('.parameter-panel').getByRole('button', { name: 'Варьируемые', exact: true }).click();
  assert.equal(await page.getByTestId('par-slider-toggle').count(), 0, 'Slider toggle must NOT appear on Варьируемые tab');
  await page.locator('.parameter-panel').getByRole('button', { name: 'Расчёты', exact: true }).click();

  await page.locator('.run-table button.fit-row-target', { hasText: 'model-A' }).click();
  await page.waitForFunction(() => document.querySelector('#run-label')?.value === 'model-A');

  // Enable Residual + compare model-B
  await page.getByRole('button', { name: 'Невязка', exact: true }).click();
  await page.getByTestId('run-compare-model-B').click();
  await page.locator('[data-testid="run-compare-card"] tbody tr').first().waitFor();
  await page.getByTestId('clear-compare-legend').waitFor();

  // Verify global Loss weighted in compare card matches table row for model-A (no silent sse_w_sp mismatch!)
  // AND verify distinct per-spectrum loss row exists for this 2-spectrum series!
  const metricsCheck = await page.evaluate(() => {
    const tableRowA = Array.from(document.querySelectorAll('.run-table tbody tr')).find((tr) => tr.textContent?.includes('model-A'));
    const tableFinishA = tableRowA?.querySelectorAll('td')[1]?.textContent?.trim();
    const cardRows = Array.from(document.querySelectorAll('[data-testid="run-compare-card"] tbody tr'));
    const cardGlobalA = cardRows[0]?.querySelectorAll('td')[0]?.textContent?.trim();
    const hasSpRow = Boolean(document.querySelector('[data-testid="compare-row-sse-w-sp"]'));
    return { tableFinishA, cardGlobalA, hasSpRow };
  });
  assert.equal(metricsCheck.cardGlobalA, metricsCheck.tableFinishA, `Compare card global Loss weighted (${metricsCheck.cardGlobalA}) must match table (${metricsCheck.tableFinishA})`);
  assert.ok(metricsCheck.hasSpRow, '2-spectrum series should display explicit Loss weighted (спектр) row');

  // Verify ZERO new toolbar buttons in .spectrum-tools
  const toolsText = await page.locator('.spectrum-tools').innerText();
  assert.ok(!toolsText.includes('Сравнить') && !toolsText.includes('Импорт'), `Unexpected toolbar text: ${toolsText}`);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '01-compare-light-1280.png') });

  // Dark 1400x900
  await page.setViewportSize({ width: 1400, height: 900 });
  await setTheme('dark');
  await page.waitForTimeout(200);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '02-compare-dark-1400.png') });

  // Switch spectrum 1 -> 2 and verify comparison persists
  await page.locator('.spectrum-picker select').last().selectOption('1');
  await page.getByTestId('run-compare-card').waitFor();
  await page.getByTestId('clear-compare-legend').waitFor();

  // Dismiss comparison right from legend X button
  await page.getByTestId('clear-compare-legend').click();
  assert.equal(await page.getByTestId('run-compare-card').count(), 0);

  assert.deepEqual(errors, []);
  done();
});

test('v5 Scenario 2: BES3T import & ESR preprocessing strictly in WorkspaceTab + .bak + real ODFR5_serial calc', { timeout: 180_000 }, async (t) => {
  const { page, errors, setTheme, openFolder, waitFinished, assertNoHorizontalOverflow, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'import-'));
  await fs.cp(path.join(fixtures, 'py40'), workDir, { recursive: true });
  const besDir = await fs.mkdtemp(path.join(artifacts, 'bes3t-'));
  const { dtaPath } = await writeSyntheticBES3T(besDir, 'powder');

  await setTheme('light');
  await openFolder(workDir, false);
  await page.getByTestId('workspace-import-esr').waitFor();
  await page.getByTestId('workspace-prep-esr-0-0').waitFor();
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '03-workspace-import-btn-light-1280.png') });

  // Stub PickFile for BES3T import
  await page.evaluate((picked) => {
    window.__origPickFile = window.go.main.App.PickFile;
    window.go.main.App.PickFile = async () => picked;
  }, dtaPath);

  await page.getByTestId('workspace-import-esr').click();
  await page.getByTestId('esr-prep-dialog').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="esr-prep-preview-meta"]')?.textContent?.includes('BES3T'));

  // Verify live preview metadata, auto mT unit, placeholders (and NO microwave frequency input!)
  const metaText = await page.getByTestId('esr-prep-preview-meta').innerText();
  assert.match(metaText, /BES3T.*256/);
  assert.equal(await page.getByTestId('esr-prep-unit-mT').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByTestId('esr-prep-freq').count(), 0, 'Frequency input must be removed from ESR prep dialog');
  assert.ok((await page.getByTestId('esr-prep-crop-min').getAttribute('placeholder'))?.length > 0, 'Hmin placeholder should show field bound');

  // Apply crop + sign invert + quadratic baseline (wings 18%) + SG 11 + attach to NAM
  await page.getByTestId('esr-prep-crop-min').fill('3304');
  await page.getByTestId('esr-prep-crop-min').press('Enter');
  await page.getByTestId('esr-prep-crop-max').fill('3396');
  await page.getByTestId('esr-prep-crop-max').press('Enter');
  await page.getByTestId('esr-prep-invert').check();
  await page.getByTestId('esr-prep-baseline-order').selectOption('2');
  await page.getByTestId('esr-prep-wings').fill('18');
  await page.getByTestId('esr-prep-wings').press('Enter');
  await page.getByTestId('esr-prep-smooth').selectOption('11');
  await page.getByTestId('esr-prep-update-nam').check();
  await page.waitForTimeout(250);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '04-esr-prep-dialog-light-1280.png') });

  await page.getByTestId('esr-prep-save').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="esr-prep-dialog"]'));

  const importedEsrPath = path.join(workDir, 'powder.esr');
  const beforeReplaceBytes = await fs.readFile(importedEsrPath);
  assert.ok(beforeReplaceBytes.length > 200, 'Imported powder.esr must exist');

  // Now preprocess existing powder.esr in-place (Dark 1400x900)
  await page.setViewportSize({ width: 1400, height: 900 });
  await setTheme('dark');
  await page.getByTestId('workspace-prep-esr-0-0').click();
  await page.getByTestId('esr-prep-dialog').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="esr-prep-preview-meta"]')?.textContent?.includes('ESR'));

  await page.getByTestId('esr-prep-invert').check();
  await page.getByTestId('esr-prep-baseline-order').selectOption('1');
  await page.getByTestId('esr-prep-smooth').selectOption('7');
  await page.getByTestId('esr-prep-mode-replace').check();

  // Verify attach-to-nam checkbox is HIDDEN in replace mode!
  assert.equal(await page.getByTestId('esr-prep-update-nam-wrap').count(), 0, 'Attach checkbox must be hidden in replace mode');

  await page.waitForTimeout(250);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '05-esr-prep-dialog-dark-1400.png') });

  await page.getByTestId('esr-prep-save').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="esr-prep-dialog"]'));

  // Verify .bak preserves exact original bytes
  const bakBytes = await fs.readFile(importedEsrPath + '.bak');
  assert.deepEqual(bakBytes, beforeReplaceBytes, 'Backup .bak must match pre-replace bytes exactly');

  // Switch to Modeling: verify ZERO import/prep controls exist there, run real ODFR5_serial calc!
  await page.getByRole('button', { name: 'К моделированию', exact: true }).click();
  await page.locator('.spectrum-panel').waitFor();
  assert.equal(await page.getByTestId('workspace-import-esr').count(), 0);
  assert.equal(await page.getByTestId('esr-prep-dialog').count(), 0);

  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(1);

  assert.deepEqual(errors, []);
  done();
});

test('v5 Scenario 3: Contextual .par slider (min/max bounds, log D, atomic Undo, Auto-Calc pause) + Curve/Site Visibility Persistence', { timeout: 180_000 }, async (t) => {
  const { page, errors, setTheme, openFolder, waitFinished, assertNoHorizontalOverflow, done } = await setupBrowser(t, 1280, 800);
  const workDir = await fs.mkdtemp(path.join(artifacts, 'slider-'));
  await fs.cp(path.join(fixtures, 'py40'), workDir, { recursive: true });

  await setTheme('light');
  await openFolder(workDir, true);

  // Default: slider bar is hidden
  assert.equal(await page.getByTestId('par-slider-bar').count(), 0, 'Slider bar must be hidden by default');
  await page.waitForTimeout(250);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '08-par-default-unchanged-light-1280.png') });

  // Run one calc so start + start site components exist
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(1);

  // USER BUG TEST: Expand site components, check "Начало · Сайт 1", uncheck "Финал"
  await page.getByRole('button', { name: 'Компоненты сайтов', exact: true }).click();
  const startSite1 = page.locator('.component-options label.curve-toggle[data-curve-id="start:0"] input[type="checkbox"]');
  const finishToggle = page.locator('.legend .curve-options label.curve-toggle[data-curve-id="finish"] input[type="checkbox"]');
  await startSite1.check();
  await finishToggle.uncheck();
  assert.equal(await startSite1.isChecked(), true);
  assert.equal(await finishToggle.isChecked(), false);

  // Open contextual slider & focus Dx (log scale)
  await page.getByTestId('par-slider-toggle').click();
  await page.getByTestId('par-slider-bar').waitFor();
  const dxInput = page.locator('[data-parameter-path="pars.0.sites.0.d.0.value"] input');
  const origDx = Number(await dxInput.getAttribute('data-raw-value'));
  await dxInput.focus();
  await page.getByTestId('par-slider-range').waitFor();

  // Verify visible min & max bounds flanking the slider!
  const minBound = (await page.getByTestId('par-slider-min').innerText()).trim();
  const maxBound = (await page.getByTestId('par-slider-max').innerText()).trim();
  assert.ok(minBound.length > 0 && maxBound.length > 0 && minBound !== maxBound, `Expected visible log bounds, got ${minBound} .. ${maxBound}`);

  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '06-par-slider-modeling-light-1280.png') });

  // Enable Auto-Calc and drag slider with real pointer events
  const autoBox = page.locator('.auto-calc input[type="checkbox"]');
  await autoBox.click();
  await page.getByTestId('modeling-target-dialog').waitFor({ timeout: 5_000 });
  await page.getByTestId('modeling-modify-current').click();
  await page.waitForFunction(() => document.querySelector('.auto-calc input[type="checkbox"]')?.checked === true);

  const range = page.getByTestId('par-slider-range');
  const box = await range.boundingBox();
  assert.ok(box && box.width > 80, 'Slider range must have usable width');
  const callsBeforeDrag = await page.evaluate(() => window.v5QA.calcCalls);

  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  for (const frac of [0.58, 0.65, 0.72, 0.78, 0.82]) {
    await page.mouse.move(box.x + box.width * frac, box.y + box.height / 2, { steps: 3 });
    await page.waitForTimeout(180);
  }
  // During drag hold (> 900ms > 450ms debounce!), Auto-Calc MUST NOT fire!
  const callsDuringDrag = await page.evaluate(() => window.v5QA.calcCalls);
  assert.equal(callsDuringDrag, callsBeforeDrag, `Auto-Calc must pause during drag (before=${callsBeforeDrag}, during=${callsDuringDrag})`);

  await page.mouse.up();
  await waitFinished(2);
  const callsAfterRelease = await page.evaluate(() => window.v5QA.calcCalls);
  assert.equal(callsAfterRelease, callsBeforeDrag + 1, 'Auto-Calc must fire exactly once after drag release');

  // CRITICAL ASSERTION: Curve & site component visibility MUST NOT RESET after Auto-Calc!
  assert.equal(await startSite1.isChecked(), true, 'Начало · Сайт 1 MUST remain checked after slider Auto-Calc!');
  assert.equal(await finishToggle.isChecked(), false, 'Финал MUST remain unchecked after slider Auto-Calc!');

  // Verify Dx changed, then 1 single Ctrl+Z restores EXACT original Dx!
  const movedDx = Number(await dxInput.getAttribute('data-raw-value'));
  assert.notEqual(movedDx, origDx, 'Dx should have changed after drag');
  await autoBox.uncheck();
  await page.locator('.panel-title h2').first().click();
  await page.keyboard.press('Control+z');
  await page.waitForFunction((expected) => Number(document.querySelector('[data-parameter-path="pars.0.sites.0.d.0.value"] input')?.getAttribute('data-raw-value')) === expected, origDx);

  // Also verify manual "Рассчитать" preserves curve visibility!
  await page.locator('.edit-tools button', { hasText: 'Сохранить' }).click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.edit-tools button')).some((b) => b.textContent?.trim() === 'Сохранить' && b.disabled));
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await waitFinished(3);
  assert.equal(await startSite1.isChecked(), true, 'Начало · Сайт 1 MUST remain checked after manual Рассчитать!');
  assert.equal(await finishToggle.isChecked(), false, 'Финал MUST remain unchecked after manual Рассчитать!');

  // Verify ArrowUp stepping in Shift input
  const shiftInput = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
  const origShift = Number(await shiftInput.inputValue());
  await shiftInput.focus();
  await shiftInput.press('ArrowUp');
  const steppedShift = Number(await shiftInput.inputValue());
  assert.ok(steppedShift > origShift, `ArrowUp must increment Shift (${origShift} -> ${steppedShift})`);

  // Switch to Numerical Experiment (Dark 1400x900) & verify same contextual slider + atomic Undo
  await page.setViewportSize({ width: 1400, height: 900 });
  await setTheme('dark');
  await page.locator('.nav-tabs').getByRole('button', { name: 'Численный эксперимент', exact: true }).click();
  await page.locator('.synth-editor').waitFor();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await page.waitForFunction(() => window.v5QA.synthCalls >= 1);
  await page.waitForTimeout(300);

  // Turn on Auto-Calc & slider on g_xx
  await page.getByTestId('synth-auto').check();
  await page.locator('.synth-editor [data-testid="par-slider-toggle"]').click();
  const gInput = page.locator('.synth-editor [data-parameter-path="pars.0.sites.0.g.0.value"] input');
  const origG = Number(await gInput.inputValue());
  await gInput.focus();
  const sRange = page.locator('.synth-editor [data-testid="par-slider-range"]');
  await sRange.waitFor();
  const sBox = await sRange.boundingBox();
  assert.ok(sBox && sBox.width > 80);

  const synthBefore = await page.evaluate(() => window.v5QA.synthCalls);
  await page.mouse.move(sBox.x + sBox.width * 0.5, sBox.y + sBox.height / 2);
  await page.mouse.down();
  for (const frac of [0.6, 0.72, 0.8]) {
    await page.mouse.move(sBox.x + sBox.width * frac, sBox.y + sBox.height / 2, { steps: 3 });
    await page.waitForTimeout(220);
  }
  assert.equal(await page.evaluate(() => window.v5QA.synthCalls), synthBefore, 'Numerical Experiment Auto-Calc must pause during drag');
  await page.mouse.up();
  await page.waitForFunction((expected) => window.v5QA.synthCalls >= expected, synthBefore + 1, { timeout: 30_000 });
  await page.waitForTimeout(300);

  const movedG = Number(await gInput.inputValue());
  assert.notEqual(movedG, origG);
  await assertNoHorizontalOverflow();
  await page.screenshot({ path: path.join(artifacts, '07-par-slider-numexp-dark-1400.png') });

  // Single Ctrl+Z restores exact pre-drag g_xx!
  await page.locator('.synth-editor .panel-title h2').click();
  await page.keyboard.press('Control+z');
  await page.waitForFunction((expected) => Number(document.querySelector('.synth-editor [data-parameter-path="pars.0.sites.0.g.0.value"] input')?.value) === expected, origG);

  assert.deepEqual(errors, []);
  done();
});
