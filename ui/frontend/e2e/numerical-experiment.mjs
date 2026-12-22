import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');
const url = process.env.ODFR_UI_TEST_URL;
const artifacts = process.env.ODFR_UI_TEST_SCREENSHOTS;

test('a blank numerical experiment recovers singlet width and field shift from a noisy ESR', { timeout: 240_000 }, async t => {
  assert.ok(url && artifacts, 'Set the isolated Wails URL and QA output directory');
  await fs.mkdir(artifacts, { recursive: true });
  const dir = await fs.mkdtemp(path.join(artifacts, 'singlet-'));
  const browser = await chromium.launch({ executablePath: process.env.ODFR_UI_TEST_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  let completed = false;
  t.after(async () => {
    try {
      if (!completed) {
        await page.screenshot({path: path.join(dir,'failure.png')});
        await fs.writeFile(path.join(dir,'failure.txt'), await page.locator('body').innerText());
      }
    } finally { await browser.close(); }
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const button = name => page.getByRole('button', { name, exact: true });
  const nam = 'namODFR.nam';
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
  await page.evaluate(() => {
    window.experimentEvents = [];
    window.runtime.EventsOnMultiple('run:finished', event => window.experimentEvents.push(event), -1);
  });
  async function finished(count, mode) {
    await page.waitForFunction(count => window.experimentEvents.length >= count, count, { timeout: 120_000 });
    const event = await page.evaluate(() => window.experimentEvents.at(-1));
    assert.equal(event.mode, mode);
    assert.equal(event.status, 'complete', JSON.stringify(event));
    assert.equal(event.exitCode, 0);
    await page.waitForFunction(() => !document.querySelector('.status-dot[data-state="running"], .status-dot[data-state="stopping"]'));
  }
  async function field(key, value) {
    const input = page.locator('[data-parameter-path="pars.0.sites.0.' + key + '.value"] input');
    await input.fill(String(value));
    await input.press('Enter');
  }
  async function isotropicTensor(key, value) {
    for (const axis of [0, 1, 2]) await field(key + '.' + axis, value);
  }
  const apiView = () => page.evaluate(async ({ dir, nam }) => window.go.main.App.LoadSpectrumView(
    { dir, namPath: nam, task: 0, spectrum: 0, label: '' }), { dir, nam });
  function rmsDifference(left, right) {
    assert.equal(left.length, 1024);
    assert.equal(right.length, left.length);
    return Math.sqrt(left.reduce((total, x, i) => total + (x - right[i]) ** 2, 0) / left.length);
  }
  async function save() {
    const saveButton = page.locator('.action-bar button[title^="Сохранить (Ctrl+S)"]');
    await saveButton.click();
    await page.waitForFunction(() => document.querySelector('.action-bar button[title^="Сохранить (Ctrl+S)"]')?.disabled);
  }
  await page.locator('.path-input').fill(dir);
  await page.locator('.path-input').press('Enter');
  await button('Открыть численный эксперимент →').waitFor();
  await page.screenshot({ path: path.join(dir, 'blank.png') });
  const hub = page.getByTestId('empty-workspace-hub');
  assert.equal(await hub.getByRole('combobox', { name: 'Модель', exact: true }).inputValue(), 'singlet');
  await hub.getByTestId('empty-create-starter').click();
  await finished(1, 'calc');
  await page.locator('.spectrum-plot canvas').waitFor();
  assert.equal(await page.locator('.spectrum-picker, .workbench-left-tabs').count(), 0);
  // Match all axes in single-point calculation as well as in the fitted spectrum.
  await isotropicTensor('g', 2.007); await isotropicTensor('w', 2.0);
  await field('shift', 1.25); await save();
  await button('Рассчитать').click(); await finished(2, 'calc');
  const reference = (await apiView()).start.sModTotal;
  await page.locator('nav').getByRole('button', { name: 'Численный эксперимент', exact: true }).click();
  await page.getByTestId('synth-import').click();
  await page.getByTestId('synth-import-input').click();
  await page.getByTestId('synth-calc').click();
  await page.getByTestId('synth-distortions-toggle').click();
  await page.getByTestId('synth-noise-mode').selectOption('snr');
  await page.getByTestId('synth-snr-50').click();
  await page.getByTestId('synth-seed').fill('9007199254740993');
  await page.getByTestId('synth-export').click();
  await page.getByTestId('synth-target').selectOption('new');
  await page.getByTestId('synth-filename').fill('noisy.esr');
  await page.screenshot({path: path.join(dir,'export-synthesis.png')});
  await page.getByTestId('synth-save').click();
  await page.locator('nav [aria-current="page"]').filter({hasText:'Моделирование'}).waitFor();
  const content = await fs.readFile(path.join(dir, 'noisy.esr'), 'utf8');
  assert.match(content, /seed=9007199254740993\b/i);
  assert.match(await fs.readFile(path.join(dir, nam), 'utf8'), /noisy\.esr/);
  assert.ok((await fs.stat(path.join(dir, 'synth_truth.par'))).size > 0);
  await isotropicTensor('g', 2.0066); await isotropicTensor('w', 2.5);
  await field('shift', 0.25); await save();
  await button('Рассчитать').click(); await finished(3, 'calc');
  const before = await apiView();
  assert.ok(before.start.sModTotal.some(value => value !== 0 && Number.isFinite(value)));
  await button('Подогнать').click(); await finished(4, 'fit');
  const fit = await page.evaluate(async ({dir, nam}) => window.go.main.App.LoadRunResult(dir, nam, '', 0), {dir, nam});
  assert.ok(fit.summary.finishSSEW < fit.summary.startSSEW, JSON.stringify(fit.summary));
  const result = fit.resultPars[0].sites[0];
  // At fixed B0 an isotropic singlet cannot distinguish a common offset of all g values.
  assert.ok(result.g.every(axis => axis.value === 2.0066));
  assert.ok(result.w.every(axis => Math.abs(axis.value - 2) < 0.06), JSON.stringify(result.w));
  assert.ok(Math.abs(result.shift.value - 1.25) < 0.03, JSON.stringify(result.shift));
  const finalCurve = (await apiView()).finish;
  const noiseRms = rmsDifference(finalCurve.sExp, reference);
  const residualRms = rmsDifference(finalCurve.sExp, finalCurve.sModTotal);
  assert.ok(noiseRms > 0 && residualRms / noiseRms > 0.9 && residualRms / noiseRms < 1.1);
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'res.dat'), 'utf8'), /Singular convergence/i);
  await page.locator('.parameter-panel [data-testid="par-source-result"]').click();
  await page.screenshot({ path: path.join(dir, 'fit-finish.png') });
  assert.deepEqual(errors, []);
  const events = await page.evaluate(() => window.experimentEvents);
  await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify({ dir, events, summary: fit.summary,
    truth: { g: 2.007, w: 2, shift: 1.25 }, fitted: { fixedG: result.g[0].value, w: result.w[0].value, shift: result.shift.value },
    noiseRms, residualRms, errors }, null, 2));
  completed = true;
});

test('an ESR-only folder gets a starter PAR and keeps its original measurement in the replacement backup', { timeout: 120_000 }, async t => {
  const fixtures = process.env.ODFR_UI_TEST_FIXTURES;
  assert.ok(url && artifacts && fixtures);
  const dir = await fs.mkdtemp(path.join(artifacts, 'measured-'));
  const name = 'hgo-040.esr';
  const original = await fs.readFile(path.join(fixtures, 'py40', name));
  await fs.writeFile(path.join(dir, name), original);
  const browser = await chromium.launch({ executablePath: process.env.ODFR_UI_TEST_BROWSER, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
  await page.locator('.path-input').fill(dir);
  await page.locator('.path-input').press('Enter');
  const starter = button('Создать стартовый PAR (чистый синглет)');
  await starter.waitFor();
  assert.equal(await page.locator('.blank-project').isVisible(), false);
  assert.equal(await page.getByLabel('Спиновая система').count(), 0);
  await starter.click();
  await page.locator('.spectrum-plot canvas').first().waitFor();
  assert.deepEqual(await fs.readFile(path.join(dir, name)), original);
  assert.match(await fs.readFile(path.join(dir, 'start.par'), 'utf8'), /^0\s+0\s+in2/m);
  await page.evaluate(() => {
    window.starterResult = null;
    window.runtime.EventsOnMultiple('run:finished', event => { window.starterResult = event; }, -1);
  });
  await button('Рассчитать').click();
  await page.waitForFunction(() => window.starterResult, undefined, { timeout: 90_000 });
  const event = await page.evaluate(() => window.starterResult);
  assert.equal(event.exitCode, 0);
  assert.equal(event.status, 'complete');
  await button('Инструменты').click();
  assert.equal(await page.locator('.spectrum-tools-list button').count(), 2);
  await page.keyboard.press('Escape');
  await button('Численный эксперимент').click();
  await page.getByTestId('synth-import').click();
  await page.getByTestId('synth-import-input').click();
  await page.getByTestId('synth-calc').click();
  await page.getByTestId('synth-export').click();
  await page.getByTestId('synth-target').selectOption('replace');
  await page.getByTestId('synth-save').click();
  await page.locator('nav [aria-current="page"]').filter({hasText:'Моделирование'}).waitFor();
  assert.deepEqual(await fs.readFile(path.join(dir, name + '.bak')), original);
  assert.notDeepEqual(await fs.readFile(path.join(dir, name)), original);
  await page.getByText(/Резервная копия:.*hgo-040\.esr\.bak/).first().waitFor();
  await page.screenshot({path: path.join(dir, 'replace-backup.png')});
  assert.deepEqual(errors, []);
});
