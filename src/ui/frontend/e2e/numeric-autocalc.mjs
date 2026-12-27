import { ensureRu } from './helpers/language.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');
const url = process.env.ODFR_UI_TEST_URL ?? 'http://127.0.0.1:34125';
const shots = process.env.ODFR_UI_TEST_SCREENSHOTS;

async function editorState(page) {
  return page.evaluate(async () => {
    const storeUrl = performance.getEntriesByType('resource').find(({ name }) =>
      new URL(name).pathname === '/src/store/index.ts').name;
    const { useEditor } = await import(storeUrl);
    const { draft, saved } = useEditor.getState();
    const current = draft.tasks[0].pars[0].sites[0];
    const committed = saved.tasks[0].pars[0].sites[0];
    return { current: current.shift.value, saved: committed.shift.value, phaseFlag: current.phase.flag };
  });
}

for (const method of ['typing', 'paste']) {
  test(`auto calculation preserves ${method} and commits only on blur`, async (t) => {
    const fixtureRoot = process.env.ODFR_UI_FIXTURES;
    assert.ok(fixtureRoot, 'Set ODFR_UI_FIXTURES to the real fixture directory');
    if (shots) await fs.mkdir(shots, { recursive: true });
    const fixture = await fs.mkdtemp(path.join(shots ?? os.tmpdir(), 'numeric-autocalc-'));
    await fs.cp(path.join(fixtureRoot, 'py40'), fixture, { recursive: true });
    const par = path.join(fixture, 'start.par');
    const final = path.join(fixture, 'res.dat');
    const previousPar = await fs.readFile(par);
    const previousFinal = await fs.readFile(final);
    const executablePath = process.env.ODFR_UI_TEST_BROWSER;
    const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.setDefaultTimeout(10000);
    const button = (name) => page.getByRole('button', { name, exact: true });
    const runEvents = () => page.evaluate(() => window.numericRunEvents);

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.go?.main?.App && window.runtime);
    await ensureRu(page);
    await page.evaluate(() => {
      window.numericRunEvents = [];
      for (const name of ['run:started', 'run:finished']) {
        window.runtime.EventsOnMultiple(name, (info) => window.numericRunEvents.push({ name, info }), -1);
      }
    });
    await page.waitForFunction(() => document.documentElement.lang === 'ru');
    const inputPath = page.locator('.path-input');
    await inputPath.fill(fixture);
    await inputPath.press('Enter');
    await page.waitForFunction((dir) => document.querySelector('.status-file')?.title === dir, fixture);
    await button('Моделирование').click();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((button) =>
      button.textContent.trim() === 'Подогнать' && !button.disabled));
    await page.locator('.auto-calc input').click();
    await page.getByTestId('modeling-modify-current').click();
    await page.locator('.auto-calc input:checked').waitFor();
    const field = page.locator('[data-parameter-path="pars.0.sites.0.shift.value"] input');
    const flag = page.locator('[data-parameter-path="pars.0.sites.0.phase.value"] select');
    const original = await editorState(page);
    const originalFlag = await flag.inputValue();
    const expectedFlag = method === 'typing' ? (originalFlag === '0' ? '1' : '0') : originalFlag;
    if (method === 'typing') await flag.selectOption(expectedFlag);

    const paste = async () => {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.evaluate(() => navigator.clipboard.writeText('7.65'));
      await field.press('Control+v');
    };
    await field.press('Control+a');
    if (method === 'typing') await field.pressSequentially('7.65', { delay: 50 });
    else await paste();
    assert.equal(await field.inputValue(), '7.65');
    assert.equal(await field.evaluate((input) => input.selectionStart), 4);
    await page.waitForTimeout(1000);
    assert.deepEqual(await runEvents(), [], 'An uncommitted number must block a pending calculation');
    assert.deepEqual(await fs.readFile(par), previousPar);
    assert.deepEqual(await editorState(page), { ...original, phaseFlag: Number(expectedFlag) });

    if (method === 'typing') {
      await field.pressSequentially('e-');
      assert.equal(await field.inputValue(), '7.65e-');
      assert.equal(await field.getAttribute('aria-invalid'), 'true');
      await field.press('Tab');
      await flag.selectOption(originalFlag);
      await flag.selectOption(expectedFlag);
      await page.waitForTimeout(1000);
      assert.deepEqual(await runEvents(), [], 'An invalid number must block calculation after blur and fresh flag edits');
      assert.deepEqual(await fs.readFile(par), previousPar);
      await field.press('Control+a');
      await paste();
      assert.equal(await field.inputValue(), '7.65');
    }

    await field.press('Tab');
    await page.waitForFunction(() => window.numericRunEvents.some(({ name }) => name === 'run:finished'));
    const events = await runEvents();
    assert.deepEqual(events.map(({ name, info }) => [name, info.mode]), [['run:started', 'calc'], ['run:finished', 'calc']]);
    assert.equal(events.at(-1).info.status, 'complete');
    assert.equal(events.at(-1).info.exitCode, 0);
    assert.deepEqual(await editorState(page), { current: 7.65, saved: 7.65, phaseFlag: Number(expectedFlag) });
    assert.notDeepEqual(await fs.readFile(par), previousPar);
    assert.deepEqual(await fs.readFile(final), previousFinal);
    assert.deepEqual(errors, []);
    if (shots) await page.screenshot({ path: path.join(fixture, 'after.png') });
  });
}
