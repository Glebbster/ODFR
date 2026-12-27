import { ensureRu } from './helpers/language.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');
const url = process.env.ODFR_UI_TEST_URL ?? 'http://127.0.0.1:34125';

async function setup(t, multiple = false) {
  const fixtures = process.env.ODFR_UI_FIXTURES;
  const output = process.env.ODFR_UI_TEST_SCREENSHOTS;
  assert.ok(fixtures && output, 'Set ODFR_UI_FIXTURES and ODFR_UI_TEST_SCREENSHOTS');
  await fs.mkdir(output, { recursive: true });
  const dir = await fs.mkdtemp(path.join(output, 'unsaved-weights-'));
  const first = path.join(dir, 'first');
  const second = path.join(dir, 'second');
  await Promise.all([first, second].map((folder) => fs.cp(path.join(fixtures, 'py40'), folder, { recursive: true })));
  if (multiple) await fs.writeFile(path.join(first, 'namODFR.nam'), [
    '1', 'ODF.par,ODFres.par, 2',
    'start.par,res.par,hgo-040.esr,res.dat, 0',
    'start.par,res2.par,hgo-040.esr,res2.dat, 0',
    '2', 'ODF.par,ODFres2.par, 1',
    'start.par,res3.par,hgo-040.esr,res3.dat, 0', 'end', '',
  ].join('\n'));
  await fs.copyFile(path.join(first, 'namODFR.nam'), path.join(first, 'alternate.nam'));
  const executablePath = process.env.ODFR_UI_TEST_BROWSER;
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(5000);
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const editor = page.locator('.weight-editor');
  const navigate = (name) => page.locator('.nav-tabs').getByRole('button', { name, exact: true }).click();
  const folder = () => page.locator('.status-file').first().getAttribute('title');
  async function open(location) {
    await navigate('Рабочая папка');
    const input = page.locator('.path-input');
    await input.fill(location);
    await input.press('Enter');
  }
  const waitForFolder = (location) => page.waitForFunction((expected) =>
    document.querySelector('.status-file')?.title.toLowerCase().replaceAll('\\', '/') === expected, location.replaceAll('\\', '/').toLowerCase());
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.go?.main?.App && window.runtime);
  await ensureRu(page);
  await page.evaluate(() => {
    window.weightTest = { confirmations: [], dirtyCalls: [], saveCalls: 0, calcCalls: 0 };
    new MutationObserver(records => {
      for (const { target } of records) {
        if (target.matches('[data-testid="confirm-dialog"][open]')) {
          window.weightTest.confirmations.push(target.querySelector('.confirm-message').textContent);
        }
      }
    }).observe(document.body, { subtree: true, attributeFilter: ['open'] });
    const backend = window.go.main.App;
    const setDirty = backend.SetDirty;
    backend.SetDirty = async (value) => { await setDirty(value); window.weightTest.dirtyCalls.push(value); };
    const saveWorkspace = backend.SaveWorkspace;
    backend.SaveWorkspace = (value) => { window.weightTest.saveCalls++; return saveWorkspace(value); };
    const calculate = backend.RunSingleCalc;
    backend.RunSingleCalc = request => { window.weightTest.calcCalls++; return calculate(request); };
    window.runtime.EventsOnMultiple('run:finished', event => { window.weightTest.finished = event; }, -1);
  });
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
  await open(first);
  await waitForFolder(first);
  const openWeights = async () => {
    const toggle = button('Веса');
    if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
    await editor.getByRole('combobox', { name: 'Область', exact: true }).waitFor();
  };
  await navigate('Моделирование');
  await openWeights();
  const weightFile = path.join(first, 'weight');
  const bytes = await fs.readFile(weightFile);
  async function editWeight() {
    await button('Сбросить всё в 1', editor).click();
    await button('5', editor).click();
    await editor.locator('.weight-dirty').waitFor();
  }
  const state = () => page.evaluate(() => window.weightTest);
  async function confirm(accept) {
    const dialog = page.getByTestId('confirm-dialog');
    await page.getByTestId(accept ? 'confirm-dialog-ok' : 'confirm-dialog-cancel').click();
    await dialog.waitFor({ state: 'hidden' });
  }
  async function waitDirty(dirty) {
    await page.waitForFunction((value) => window.weightTest.dirtyCalls.at(-1) === value, dirty)
      .catch(async (error) => { throw new Error(`Expected backend dirty=${dirty}. ${JSON.stringify(await state())}`, { cause: error }); });
  }
  const shift = page.locator('.parameter-panel [data-parameter-path$=".sites.0.shift.value"] input').first();
  return { page, first, second, weightFile, bytes, button, editor, editWeight, navigate, open, openWeights, folder, waitForFolder, state, confirm, waitDirty, shift };
}

test('weight boundary shows the full coordinate and keeps its remove action alongside', async (t) => {
  const { page, editor, weightFile, bytes } = await setup(t);
  const input = editor.getByRole('textbox', { name: 'Граница, Гс', exact: true });
  const remove = editor.getByRole('button', { name: /Удалить границу/ });
  const coordinate = await input.inputValue();
  assert.ok(coordinate.length >= 15, 'Exercise a full-precision field coordinate');
  for (const width of [1400, 1152, 834]) {
    await page.setViewportSize({ width, height: 900 });
    await editor.scrollIntoViewIfNeeded();
    assert.equal(await input.inputValue(), coordinate);
    assert.ok(await input.evaluate(el => el.scrollWidth <= el.clientWidth), 'Clipped coordinate at ' + width);
    const field = await input.boundingBox(), action = await remove.boundingBox();
    assert.ok(Math.abs(field.y - action.y) < 3 && action.x >= field.x + field.width);
    assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  assert.deepEqual(await fs.readFile(weightFile), bytes);
});

test('opening a workspace confirms both drafts once and preserves them on cancel', async (t) => {
  const { page, first, second, weightFile, bytes, editor, editWeight, navigate, open, openWeights, folder, waitForFolder, state, confirm, waitDirty, shift } = await setup(t);
  await editWeight();
  await waitDirty(true);
  await shift.fill('6.54');
  await shift.press('Tab');
  await open(second);
  await confirm(false);
  assert.equal((await state()).confirmations.length, 1);
  assert.match((await state()).confirmations[0], /вес/i);
  assert.equal(await folder(), first);
  await navigate('Моделирование');
  assert.equal(await shift.inputValue(), '6.54');
  assert.equal(await editor.getByRole('textbox', { name: 'Вес', exact: true }).inputValue(), '5');
  await open(path.join(first, 'missing'));
  await confirm(true);
  await page.locator('.error-banner').waitFor();
  assert.equal(await folder(), first);
  await navigate('Моделирование');
  assert.equal(await shift.inputValue(), '6.54');
  assert.equal(await editor.getByRole('textbox', { name: 'Вес', exact: true }).inputValue(), '5');
  await open(second);
  await confirm(true);
  await waitForFolder(second);
  await waitDirty(false);
  assert.equal((await state()).confirmations.length, 3);
  await open(first);
  await waitForFolder(first);
  await navigate('Моделирование');
  await openWeights();
  assert.equal(await editor.locator('.weight-dirty').count(), 0);
  assert.deepEqual(await fs.readFile(weightFile), bytes);
});

test('changing NAM confirms unsaved weights and clears them only after accepting', async (t) => {
  const { page, editor, editWeight, navigate, openWeights, state, confirm, waitDirty } = await setup(t);
  const name = () => page.locator('.status-file').nth(1).innerText();
  const nam = page.getByRole('combobox', { name: 'Файл задания', exact: true });
  await editWeight();
  await waitDirty(true);
  await navigate('Рабочая папка');
  const alternate = await nam.getByRole('option', { name: 'alternate.nam' }).getAttribute('value');
  await nam.selectOption(alternate);
  await confirm(false);
  assert.equal((await state()).confirmations.length, 1);
  assert.equal(await name(), 'namODFR.nam');
  await nam.selectOption(alternate);
  await confirm(true);
  await page.locator('.status-file', { hasText: 'alternate.nam' }).waitFor();
  await waitDirty(false);
  await navigate('Моделирование');
  await openWeights();
  assert.equal(await editor.locator('.weight-dirty').count(), 0);
});

test('changing spectrum or job confirms weight discard and retains parameter edits', async (t) => {
  const { page, editor, editWeight, state, confirm, waitDirty, shift } = await setup(t, true);
  const [job, spectrum] = await page.locator('.spectrum-picker select').all();
  await shift.fill('6.54');
  await shift.press('Tab');
  for (const select of [spectrum, job]) {
    await editWeight();
    const previous = (await state()).confirmations.length;
    await select.selectOption('1');
    await confirm(false);
    assert.equal((await state()).confirmations.length, previous + 1);
    assert.equal(await select.inputValue(), '0');
    assert.equal(await editor.getByRole('textbox', { name: 'Вес', exact: true }).inputValue(), '5');
    await select.selectOption('1');
    await confirm(true);
    await editor.getByRole('combobox', { name: 'Область', exact: true }).waitFor();
    assert.equal(await select.inputValue(), '1');
    assert.equal(await editor.locator('.weight-dirty').count(), 0);
    await select.selectOption('0');
    assert.equal(await shift.inputValue(), '6.54');
    await waitDirty(true);
  }
});

test('saving parameters preserves weights on the same grid and confirms a grid replacement', async (t) => {
  const { page, first, weightFile, bytes, editor, editWeight, state, confirm, waitDirty, shift } = await setup(t);
  const parFile = path.join(first, 'start.par');
  await editWeight();
  await shift.fill('6.54');
  await shift.press('Tab');
  const save = page.locator('.edit-tools button[title*="Ctrl+S"]');
  await save.click();
  await page.getByTestId('modeling-modify-current').click();
  await save.and(page.locator(':disabled')).waitFor();
  assert.equal((await state()).confirmations.length, 0);
  assert.equal(await editor.getByRole('textbox', { name: 'Вес', exact: true }).inputValue(), '5');
  const priorPar = await fs.readFile(parFile);

  const b0 = page.getByRole('textbox', { name: 'B0', exact: true });
  const field = Number(await b0.inputValue()) + 0.1;
  await b0.fill(String(field));
  await b0.press('Tab');
  await save.click();
  await confirm(false);
  assert.equal((await state()).confirmations.length, 1);
  assert.deepEqual(await fs.readFile(parFile), priorPar);
  assert.equal(await editor.getByRole('textbox', { name: 'Вес', exact: true }).inputValue(), '5');
  await save.click();
  await confirm(true);
  await waitDirty(false);
  assert.equal((await state()).confirmations.length, 2);
  assert.notDeepEqual(await fs.readFile(parFile), priorPar);
  assert.deepEqual(await fs.readFile(weightFile), bytes);
});

test('unsaved weights alone disable Calculate and Fit', async (t) => {
  const { page, button, editor, editWeight } = await setup(t);
  const calc = button('Рассчитать');
  const fit = button('Подогнать');
  await fit.and(page.locator(':enabled')).waitFor();
  await editWeight();
  assert.equal(await calc.isEnabled(), false);
  assert.equal(await fit.isEnabled(), false);
  await button('Отменить правки весов', editor).click();
  await calc.and(page.locator(':enabled')).waitFor();
  assert.equal(await fit.isEnabled(), true);
});

test('unsaved weights pause auto calculation until saved', async (t) => {
  const { page, weightFile, bytes, button, editor, editWeight, state, shift } = await setup(t);
  await page.locator('.auto-calc input').click();
  await page.getByTestId('modeling-modify-current').click();
  await page.locator('.auto-calc input:checked').waitFor();
  await editWeight();
  await shift.fill('6.54');
  await shift.press('Tab');
  await page.waitForTimeout(1000);
  assert.equal((await state()).saveCalls, 0);
  assert.equal((await state()).calcCalls, 0);
  assert.deepEqual(await fs.readFile(weightFile), bytes);
  await button('Сохранить weight', editor).click();
  await page.waitForFunction(() => window.weightTest.finished, undefined, { timeout: 60_000 });
  assert.equal((await state()).finished.status, 'complete');
  assert.equal((await state()).calcCalls, 1);
  assert.equal((await state()).saveCalls, 1);
  assert.notDeepEqual(await fs.readFile(weightFile), bytes);
});
