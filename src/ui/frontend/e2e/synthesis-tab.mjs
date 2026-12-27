import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');
const url = process.env.ODFR_UI_TEST_URL;
const artifacts = process.env.ODFR_UI_TEST_SCREENSHOTS;
const fixtureRoot = process.env.ODFR_UI_TEST_FIXTURES;
const namPath = 'namODFR.nam';
const seed = '9007199254740993';

async function openBrowser(t, prefix) {
  assert.ok(url && artifacts, 'Set the isolated Wails URL and QA artifact directory');
  await fs.mkdir(artifacts, { recursive: true });
  const dir = await fs.mkdtemp(path.join(artifacts, prefix));
  const workspace = path.join(dir, 'workspace');
  await fs.mkdir(workspace);
  const executablePath = process.env.ODFR_UI_TEST_BROWSER;
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  let complete = false;
  t.after(async () => {
    try {
      if (!complete) {
        await page.screenshot({ path: path.join(dir, 'failure.png') });
        await fs.writeFile(path.join(dir, 'failure.txt'), await page.locator('body').innerText());
      }
    } finally { await browser.close(); }
  });
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15_000);
  const button = name => page.getByRole('button', { name, exact: true });
  const control = id => page.getByTestId('synth-' + id);
  const nav = name => page.locator('.nav-tabs').getByRole('button', { name, exact: true });
  const folder = name => page.waitForFunction(expected => document.querySelector('.status-bar .status-file')?.title === expected, name);

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.go?.main?.App?.SynthesizeSpectrum && window.runtime);
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
  await page.evaluate(() => {
    const api = window.go.main.App;
    const run = api.SynthesizeSpectrum;
    const save = api.ExportSyntheticEsr;
    const qa = { solveRequests: [], exportRequests: [], events: [] };
    window.synthesisQA = qa;
    api.SynthesizeSpectrum = request => {
      qa.solveRequests.push(request);
      return run(request);
    };
    api.ExportSyntheticEsr = request => {
      qa.exportRequests.push(request);
      return save(request);
    };
    window.runtime.EventsOnMultiple('run:finished', event => qa.events.push(event), -1);
  });

  async function openFolder() {
    await nav('Рабочая папка').click();
    const input = page.locator('.path-input');
    await input.fill(workspace);
    await input.press('Enter');
    await folder(workspace);
  }
  async function modeling(target) {
    await folder(target);
    await page.locator('.nav-tabs [aria-current="page"]').getByText('Моделирование', { exact: true }).waitFor();
    await page.locator('.run-controls').waitFor();
  }
  async function finished(count, mode) {
    await page.waitForFunction(count => window.synthesisQA.events.length >= count, count, { timeout: 120_000 });
    const event = await page.evaluate(i => window.synthesisQA.events[i], count - 1);
    assert.equal(event.mode, mode, JSON.stringify(event));
    assert.equal(event.status, 'complete', JSON.stringify(event));
    assert.equal(event.exitCode, 0, JSON.stringify(event));
    await page.waitForFunction(() => !document.querySelector('.status-dot[data-state="running"], .status-dot[data-state="stopping"]'));
    return event;
  }
  const state = () => page.evaluate(() => window.synthesisQA);
  const screenshot = name => page.screenshot({ path: path.join(dir, name + '.png') });
  const done = () => { complete = true; };
  return { page, dir, workspace, errors, done, button, control, nav, openFolder, modeling, finished, state, screenshot };
}

async function curves(control) {
  return control('chart').evaluate(async element => {
    const moduleUrl = performance.getEntriesByType('resource').find(({ name }) => name.includes('/echarts_core.js?'))?.name;
    if (!moduleUrl) throw new Error('The dev server must serve the ECharts module');
    const { getInstanceByDom } = await import(moduleUrl);
    const chart = getInstanceByDom(element);
    if (!chart) throw new Error('The chart has no ECharts instance');
    return Object.fromEntries(chart.getOption().series.filter(Boolean).map(({ id, data }) => [id, data]));
  });
}

async function inspectExport(page, dir) {
  return page.evaluate(async ({ dir, namPath }) => {
    const api = window.go.main.App;
    const truth = await api.LoadSynthesisState(dir);
    const workspace = await api.OpenWorkspace(dir, namPath);
    return { truth, start: workspace.tasks[0].pars[0], specIn: workspace.nam.tasks[0].spectra[0].specIn };
  }, { dir, namPath });
}

function assertSinglet(start, truth) {
  assert.equal(start.kcontrol, 3);
  assert.equal(start.sites.length, 1);
  const [site] = start.sites;
  assert.equal(site.in2, 0);
  assert.deepEqual(site.w.map(p => p.flag), [1, 5, 5]);
  assert.deepEqual([site.shift.flag, site.content.flag, site.gib0.flag], [1, 1, 1]);
  assert.deepEqual([start.b0, start.fieldI, start.fieldF, start.nfld], [truth.b0, truth.fieldI, truth.fieldF, truth.nfld]);
}

async function compareESR(dir, plotted, expectedLength, expectedSeed) {
  const text = await fs.readFile(path.join(dir, 'synth.esr'), 'utf8');
  assert.match(text, /^# Synthetic EPR spectrum \(ODFR5-UI\)/);
  assert.match(text, new RegExp('\\bseed=' + expectedSeed + '\\b'));
  const lines = text.trimEnd().split(/\r?\n/);
  const header = lines.indexOf('Spectr:');
  assert.ok(header !== -1, 'ESR Spectr header is missing');
  const stored = lines.slice(header + 1).map(line => line.trim().split(/\s+/).map(Number));
  assert.equal(plotted.length, expectedLength);
  assert.equal(stored.length, plotted.length);
  const peak = Math.max(...plotted.map(([, signal]) => Math.abs(signal)));
  const tolerance = 1e-12 * Math.max(1, peak);
  let largestError = 0;
  for (const [i, [field, signal]] of plotted.entries()) {
    assert.equal(stored[i].length, 2);
    assert.equal(stored[i][0], field, 'ESR field at point ' + (i + 1));
    const error = Math.abs(stored[i][1] - signal);
    assert.ok(error <= tolerance, 'ESR signal at point ' + (i + 1) + ', abs difference ' + error);
    largestError = Math.max(largestError, error);
  }
  return { points: stored.length, peak, largestError, tolerance };
}

async function directoryHashes(dir, skip = '') {
  const files = {};
  async function walk(relative) {
    for (const entry of await fs.readdir(path.join(dir, relative), { withFileTypes: true })) {
      const file = path.join(relative, entry.name);
      if (file === skip) continue;
      if (entry.isDirectory()) await walk(file);
      if (entry.isFile()) files[file] = createHash('sha256').update(await fs.readFile(path.join(dir, file))).digest('hex');
    }
  }
  await walk('');
  return files;
}

test('two clean components, live distortions and 1024 ESR points reach Modeling with a singlet start', { timeout: 300_000 }, async t => {
  const qa = await openBrowser(t, 'synthesis-blank-');
  const { page, dir, workspace, errors, button, control, nav } = qa;
  await qa.openFolder();
  const work = page.locator('.workspace-scroll');
  const begin = work.getByRole('button', { name: 'Открыть численный эксперимент →', exact: true });
  await begin.waitFor();
  assert.equal(await nav('Численный эксперимент').isEnabled(), true);
  assert.equal(await nav('Моделирование').isDisabled(), true);
  assert.equal(await work.getByRole('combobox', { name: 'Спиновая система' }).count(), 0);
  const starter = work.getByTestId('empty-workspace-hub').getByRole('combobox', { name: 'Модель', exact: true });
  assert.equal(await starter.inputValue(), 'singlet');
  assert.deepEqual(await starter.locator('option').evaluateAll(options => options.map(o => o.value)),
    ['singlet', 'nitroxide', 'doublet']);
  assert.equal(await begin.locator('xpath=ancestor::section[1]').getByRole('combobox').count(), 0);

  const transient = [];
  const watcher = watch(workspace, { persistent: false }, (event, name) => transient.push([event, name]));
  t.after(() => watcher.close());
  await begin.click();
  await control('add').click();
  await control('add-nitroxide').click();
  assert.equal(await control('site-in2').inputValue(), '2');
  await control('calc').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=synth-export]')?.disabled === false);
  const clean = await curves(control);
  assert.equal(clean.output.length, 1024);
  assert.deepEqual(clean.output, clean.clean);
  assert.equal(clean['site-1'].length, 1024);
  assert.equal(clean['site-2'].length, 1024);
  assert.notDeepEqual(clean['site-1'], clean['site-2']);
  assert.equal(clean.baseline, undefined);

  await control('auto').check();
  await control('distortions-toggle').click();
  await control('snr-50').click();
  await control('seed').fill(seed);
  await control('c1').fill('5');
  await control('c2').fill('3');
  const preview = await curves(control);
  assert.notDeepEqual(preview.output, clean.output);
  assert.deepEqual(preview.clean, clean.clean);
  assert.ok(preview.baseline.some(([, value]) => value !== 0));
  assert.equal(Number(await control('metric-snr').getAttribute('data-value')), 50);
  await nav('Рабочая папка').click();
  await control('chart').waitFor({ state: 'detached' });
  await nav('Численный эксперимент').click();
  await control('chart').waitFor();
  assert.deepEqual((await curves(control)).output, preview.output);
  // Leave the debounce time before checking that only the clean-model request reached Wails.
  await page.waitForTimeout(600);
  const draft = await qa.state();
  assert.equal(draft.solveRequests.length, 1);
  assert.equal(draft.events.length, 0);
  assert.deepEqual(await fs.readdir(workspace), []);
  watcher.close();
  assert.deepEqual(transient, []);
  await qa.screenshot('mixture-preview');

  await control('export').click();
  assert.equal(await control('target').inputValue(), 'init');
  assert.equal(await control('starter-mode').inputValue(), 'singlet');
  await qa.screenshot('initialize-dialog');
  await control('save').click();
  await qa.modeling(workspace);
  assert.match(await page.locator('.status-notice').innerText(), new RegExp('synth\\.esr.*' + seed));
  const comparison = await compareESR(workspace, preview.output, 1024, seed);
  assert.deepEqual((await qa.state()).exportRequests[0].par, draft.solveRequests[0].par);
  const exported = await inspectExport(page, workspace);
  assert.equal(exported.specIn, 'synth.esr');
  assert.deepEqual(exported.truth.par.sites.map(site => site.in2), [0, 2]);
  assert.deepEqual(exported.truth.meta.distortions, {
    noiseMode: 'snr', noiseSNR: 50, noiseSigma: 0, seed, baselineC0: 0, baselineC1: 5, baselineC2: 3,
  });
  assertSinglet(exported.start, exported.truth.par);

  await button('Инструменты').click();
  assert.deepEqual(await page.locator('.spectrum-tools-list button').allTextContents(), ['Поглощение', 'ΔH']);
  await page.keyboard.press('Escape');
  await button('Рассчитать').click();
  const calc = await qa.finished(1, 'calc');
  await button('Подогнать').click();
  const fit = await qa.finished(2, 'fit');
  const result = await page.evaluate(({ dir, namPath }) => window.go.main.App.LoadRunResult(dir, namPath, '', 0), { dir: workspace, namPath });
  assert.ok(Number.isFinite(result.summary.finishSSEW), JSON.stringify(result.summary));
  assert.equal(result.resultPars[0].sites[0].in2, 0);
  assert.deepEqual(errors, []);
  await qa.screenshot('singlet-fit');
  await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify({ comparison, calc, fit, summary: result.summary }, null, 2));
  qa.done();
});

test('the real py40 final goes into a separate synthesis project and leaves every existing file byte-identical', { timeout: 240_000 }, async t => {
  assert.ok(fixtureRoot, 'Set the fixture root containing py40');
  const qa = await openBrowser(t, 'synthesis-py40-');
  const { page, dir, workspace, button, control, nav, errors } = qa;
  const source = path.join(fixtureRoot, 'py40');
  const subdir = 'synthetic-replay';
  const destination = path.join(workspace, subdir);
  const before = await directoryHashes(source);
  assert.ok(before['res.par'] && before['res.dat'] && before['start.par'] && before['hgo-040.esr']);
  await fs.cp(source, workspace, { recursive: true });
  assert.deepEqual(await directoryHashes(workspace), before);

  await qa.openFolder();
  await button('К моделированию').click();
  const result = await page.evaluate(({ dir, namPath }) => window.go.main.App.LoadSpectrumView(
    { dir, namPath, label: '', task: 0, spectrum: 0 },
  ), { dir: workspace, namPath });
  assert.ok(result.resultPar.sites.length >= 2, 'py40 fixture must have a multi-site final');
  await nav('Численный эксперимент').click();
  await control('import').click();
  await control('import-final').click();
  await control('calc').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=synth-export]')?.disabled === false, undefined, { timeout: 120_000 });
  await control('distortions-toggle').click();
  await control('snr-50').click();
  await control('seed').fill('42');
  await control('c0').fill('-2');
  await control('c1').fill('5');
  await control('c2').fill('3');
  const preview = await curves(control);
  const qaBefore = await qa.state();
  assert.equal(qaBefore.solveRequests.length, 1);
  const request = qaBefore.solveRequests[0];
  assert.deepEqual(request.par.sites, result.resultPar.sites);
  for (const key of ['b0', 'fieldI', 'fieldF', 'nfld']) assert.equal(request.par[key], result.resultPar[key], key);
  assert.deepEqual(await directoryHashes(workspace), before);
  await qa.screenshot('py40-final-preview');
  await control('export').click();
  await control('target').selectOption('subdir');
  await control('subdir').fill(subdir);
  assert.equal(await control('starter-mode').count(), 0);
  await qa.screenshot('py40-subfolder-dialog');
  await control('save').click();
  await qa.modeling(destination);
  assert.match(await page.locator('.status-notice').innerText(), /synth\.esr.*Seed 42/);
  const comparison = await compareESR(destination, preview.output, request.par.nfld, '42');
  const after = await directoryHashes(workspace, subdir);
  assert.deepEqual(after, before);
  assert.deepEqual(await directoryHashes(source), before);
  assert.equal((await qa.state()).solveRequests.length, 1);
  const exported = await inspectExport(page, destination);
  assertSinglet(exported.start, exported.truth.par);
  assert.deepEqual(exported.truth.par.sites, result.resultPar.sites);
  assert.deepEqual(errors, []);
  await qa.screenshot('py40-subfolder-model');
  await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify({ comparison, freqGHz: request.freqGHz, before, after }, null, 2));
  qa.done();
});
