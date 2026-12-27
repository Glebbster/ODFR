import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.ODFR_UI_PLAYWRIGHT ?? 'playwright-core');
const url = process.env.ODFR_UI_TEST_URL ?? 'http://127.0.0.1:34125';
const shots = process.env.ODFR_UI_TEST_SCREENSHOTS;
const resolution = { width: 1400, height: 900 };
let browser;

before(async () => {
  const executablePath = process.env.ODFR_UI_TEST_BROWSER;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' });
  if (shots) await mkdir(shots, { recursive: true });
});

after(() => browser?.close());

async function openModel(page) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^(Моделирование|Modeling)$/ }).click();
  await page.getByRole('button', { name: /^(Веса|Weights)$/ }).waitFor();
}

async function capture(page, name) {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

test('modeling starts cleanly and the Wails overlay recovers from a lost IPC connection', async () => {
  const page = await browser.newPage({ viewport: resolution });
  const errors = collectErrors(page);
  let releaseReconnect;
  try {
    let activeSocket;
    let reconnect;
    let holdReadResult;
    let readCallbackID;
    let readRequests = 0;
    await page.route('**/wails/ipcauth', async (route) => {
      await reconnect;
      await route.continue();
    });
    await page.routeWebSocket((address) => address.pathname === '/wails/ipc', (socket) => {
      const server = socket.connectToServer();
      activeSocket = socket;
      socket.onMessage((message) => {
        if (typeof message === 'string' && message.startsWith('C{')) {
          const request = JSON.parse(message.slice(1));
          if (request.name === 'main.App.GetInitialWorkdir') {
            readRequests++;
            if (holdReadResult) readCallbackID = request.callbackID;
          }
        }
        server.send(message);
      });
      server.onMessage((message) => {
        if (readCallbackID && typeof message === 'string' && message.startsWith('c{') &&
            JSON.parse(message.slice(1)).callbackid === readCallbackID) {
          holdReadResult();
          holdReadResult = undefined;
          return;
        }
        socket.send(message);
      });
    });
    await openModel(page);
    const dir = await page.evaluate(() => window.go.main.App.GetInitialWorkdir());
    assert.ok(dir, 'The fixture should be open');
    assert.deepEqual(errors, [], 'Browser errors during startup');
    assert.ok(activeSocket, 'The real Go IPC connection should be open');

    // Keep an actual Go reply from reaching the caller, then issue another
    // read while IPC authentication is paused and the socket is closed.
    const heldReply = new Promise((resolve) => { holdReadResult = resolve; });
    await page.evaluate(() => {
      const read = () => window.go.main.App.GetInitialWorkdir().then(
        () => 'resolved',
        (error) => error.message,
      );
      window.ipcRecoveryChecks = { read, pending: read() };
    });
    await Promise.race([
      heldReply,
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error('Expected the backend reply before disconnect')), 5000);
        timer.unref();
      }),
    ]);
    const requestsBeforeDisconnect = readRequests;
    reconnect = new Promise((resolve) => { releaseReconnect = resolve; });
    await activeSocket.close();
    const overlay = page.locator('.wails-reconnect-overlay');
    await overlay.waitFor({ state: 'visible', timeout: 5000 });
    const offline = await page.evaluate(async () => {
      const { pending, read } = window.ipcRecoveryChecks;
      let timer;
      try {
        return await Promise.race([
          Promise.all([pending, read()]),
          new Promise((resolve) => { timer = setTimeout(() => resolve('offline bindings did not settle'), 2000); }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    });
    assert.deepEqual(offline, ['Wails dev IPC is disconnected', 'Wails dev IPC is disconnected'],
      errors.join('\n') || 'Disconnected calls must reject promptly');
    assert.equal(await page.evaluate(() => Object.keys(window.wails.callbacks).some((key) =>
      key.startsWith('main.App.GetInitialWorkdir-'))), false, 'Disconnected callbacks must be released');

    releaseReconnect();
    await overlay.waitFor({ state: 'hidden', timeout: 5000 });
    await page.getByRole('button', { name: /^(Рабочая папка|Workspace)$/ }).first().click();
    await page.getByRole('button', { name: /^(Моделирование|Modeling)$/ }).click();
    await page.getByRole('button', { name: /^(Веса|Weights)$/ }).click();
    await page.getByRole('combobox', { name: /^(Область применения весов|Weight profile scope)$/ }).waitFor();
    assert.equal(readRequests, requestsBeforeDisconnect, 'Reconnect must not replay binding calls');
    const recovered = await page.evaluate(async () => {
      const { GetInitialWorkdir, LoadRunResult } = window.go.main.App;
      const dir = await GetInitialWorkdir();
      const result = await LoadRunResult(dir, 'namODFR.nam', '', 0);
      return { dir, hasFinish: result.summary.hasFinish, pars: result.resultPars?.length ?? 0 };
    });
    assert.equal(recovered.dir, dir);
    assert.ok(recovered.hasFinish && recovered.pars, 'The reopened workbench should be able to read a saved run');
    assert.equal(readRequests, requestsBeforeDisconnect + 1);
    assert.deepEqual(errors, [], 'Browser errors after reconnecting');
  } finally {
    releaseReconnect?.();
    await page.close();
  }
});

for (const viewport of [resolution, { width: 1280, height: 800 }]) {
  test(`spectrum and four-site toolbars fit in one row at ${viewport.width}×${viewport.height}`, async () => {
    const page = await browser.newPage({ viewport });
    const errors = collectErrors(page);
    try {
      await openModel(page);
      await page.locator('.site-bar .segmented button').nth(3).waitFor();
      await capture(page, `toolbars-${viewport.width}`);
      for (const selector of ['.spectrum-tools', '.site-bar']) {
        const row = await page.locator(selector).evaluate((toolbar) => {
          const box = toolbar.getBoundingClientRect();
          const controls = [...toolbar.querySelectorAll('button')].map((button) => {
            const { x, y, width, height } = button.getBoundingClientRect();
            return { left: x, right: x + width, center: y + height / 2 };
          });
          return { left: box.left, right: box.right, controls };
        });
        const centers = row.controls.map(({ center }) => center);
        assert.ok(Math.max(...centers) - Math.min(...centers) <= 3, `${selector} wraps: ${centers}`);
        assert.ok(row.controls.every(({ left, right }, i) =>
          left >= row.left && right <= row.right && (i === 0 || left >= row.controls[i - 1].right)),
        `${selector} has overflowing or overlapping controls`);
      }
      assert.deepEqual(errors, [], 'Browser errors during layout verification');
    } finally {
      await page.close();
    }
  });
}

async function fieldPixel(plot, field, axis) {
  return plot.evaluate(async (element, { field, axis }) => {
    const moduleUrl = performance.getEntriesByType('resource').find(({ name }) =>
      name.includes('/echarts_core.js?'))?.name;
    if (!moduleUrl) throw new Error('The dev server must serve the ECharts module');
    const { getInstanceByDom } = await import(moduleUrl);
    const chart = getInstanceByDom(element);
    const display = axis === 'mt' ? field / 10 : field;
    const x = chart.convertToPixel({ xAxisIndex: 0 }, display);
    const box = element.getBoundingClientRect();
    const bounds = chart.getModel().getComponent('xAxis').axis.scale.getExtent()
      .map(value => value * (axis === 'mt' ? 10 : 1));
    const dataZoom = chart.getOption().dataZoom[0];
    return { x: box.x + x, y: box.y + 31, visible: chart.containPixel({ gridIndex: 0 }, [x, 31]),
      bounds, zoom: dataZoom.end - dataZoom.start };
  }, { field, axis });
}

async function fields(select) {
  return (await select.locator('option').allTextContents()).map((option) => Number(option.split('·')[1]));
}

for (const [axis, label] of [['gauss', /^(Гс|G)$/], ['mt', /^(мТл|mT)$/], ['roundtrip', /^(Гс|G)$/]]) {
  test(`a weight handle crosses its neighbors on the zoomed ${axis} axis`, async () => {
    const page = await browser.newPage({ viewport: resolution });
    const errors = collectErrors(page);
    try {
      await openModel(page);
      await page.getByRole('button', { name: label }).click();
      await page.getByRole('button', { name: /^(Веса|Weights)$/ }).click();
      const borders = page.getByRole('combobox', { name: /^(Граница|Boundary)$/ });
      await borders.locator('option').nth(3).waitFor({ state: 'attached' });
      const initial = await fields(borders);
      const plot = page.locator('.chart');
      const center = await fieldPixel(plot, 3360, axis);
      await page.mouse.move(center.x, center.y + 48);
      await page.mouse.wheel(0, -112);
      await expectZoom(plot, axis);
      if (axis === 'roundtrip') {
        const controls = page.locator('.field-axis-control');
        assert.equal(await controls.locator('button').count(), 2);
        const zoomed = await fieldPixel(plot, 3360, 'gauss');
        for (const [unit, name] of [['mt', /^(мТл|mT)$/], ['gauss', /^(Гс|G)$/]]) {
          await controls.getByRole('button', { name }).click();
          await controls.getByRole('button', { name, pressed: true }).waitFor();
          let converted;
          for (let attempt = 0; attempt < 30; attempt++) {
            converted = await fieldPixel(plot, 3360, unit);
            if (converted.visible && converted.bounds.every((v, i) => Math.abs(v - zoomed.bounds[i]) < 0.01)) break;
            await page.waitForTimeout(50);
          }
          assert.ok(converted.visible && converted.bounds.every((v, i) => Math.abs(v - zoomed.bounds[i]) < 0.01),
            'Field interval (G) after switching to ' + unit + ': ' + JSON.stringify({ zoomed, converted }));
        }
      }
      const from = await fieldPixel(plot, initial[1], axis);
      const to = await fieldPixel(plot, 3419, axis);
      assert.ok(from.visible && to.visible, 'Both the handle and destination are visible after zoom');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 20 });
      await page.mouse.up();

      const moved = await fields(borders);
      assert.deepEqual(moved.slice(0, -1), initial.filter((_, i) => i !== 1));
      assert.ok(Math.abs(moved.at(-1) - 3419) < 0.6, `Boundary after drag: ${moved.at(-1)}`);
      assert.equal(Number(await borders.inputValue()), moved.length - 1);
      assert.ok(Math.abs((await fieldPixel(plot, 3360, axis)).zoom - from.zoom) < 0.01, 'Dragging preserves zoom');

      const insertion = await fieldPixel(plot, 3337, axis);
      assert.ok(insertion.visible, 'The insertion point is visible');
      await page.keyboard.down('Shift');
      await page.mouse.click(insertion.x, insertion.y + 70);
      await page.keyboard.up('Shift');
      const added = await fields(borders);
      assert.equal(added.length, moved.length + 1);
      const active = Number(await borders.inputValue());
      assert.ok(Math.abs(added[active] - 3337) < 0.6, `Boundary after Shift-click: ${added[active]}`);
      assert.deepEqual(added.filter((_, i) => i !== active), moved);
      await capture(page, `weights-${axis}`);
      assert.deepEqual(errors, [], 'Browser errors while updating weight boundaries');
    } finally {
      await page.close();
    }
  });
}

async function expectZoom(plot, axis) {
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await fieldPixel(plot, 3360, axis)).zoom < 99) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail('Mousewheel did not zoom the plot');
}

test('Both themes distinguish file, site and unit selections from parameter flags', async () => {
  const page = await browser.newPage({ viewport: resolution });
  const errors = collectErrors(page);
  async function setTheme(theme) {
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-theme-' + theme).click();
    await page.locator('.settings-dialog footer button.primary').click();
    await page.locator('.settings-dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(t => (document.documentElement.dataset.theme || 'light') === t, theme);
  }
  try {
    await openModel(page);
    const original = await page.evaluate(() => document.documentElement.dataset.theme || 'light');
    for (const theme of [original === 'light' ? 'dark' : 'light', original]) {
      await setTheme(theme);
      const dark = theme === 'dark';
      const tones = await page.evaluate(() => {
        const style = selector => getComputedStyle(document.querySelector(selector));
        const groups = ['.parameter-views', '.par-source-toggle', '.site-bar', '.field-axis-control'];
        return {
          tab: style('.nav-tabs [aria-current]').color,
          primary: style('.run-controls .primary').backgroundColor,
          checkbox: style('.legend .curve-toggle input').accentColor,
          selected: groups.map(group => {
            const css = style(group + ' button[aria-pressed=true]');
            return [css.backgroundColor, css.color, css.borderTopColor];
          }),
        };
      });
      assert.equal(tones.tab, dark ? 'rgb(255, 157, 112)' : 'rgb(163, 64, 25)');
      assert.equal(tones.primary, dark ? 'rgb(193, 204, 214)' : 'rgb(41, 54, 65)');
      assert.equal(tones.checkbox, dark ? 'rgb(197, 198, 200)' : 'rgb(83, 84, 86)');
      for (const [bg, text, border] of tones.selected) {
        assert.equal(bg, dark ? 'rgb(74, 59, 52)' : 'rgb(239, 227, 217)');
        assert.equal(text, dark ? 'rgb(231, 195, 169)' : 'rgb(121, 71, 40)');
        assert.equal(border, 'rgba(0, 0, 0, 0)');
      }
      await page.locator('.parameter-views button').nth(1).click();
      const variable = page.locator('.variables-table .fit-flag[data-tone="vary"]').first();
      await variable.waitFor();
      assert.equal(await variable.evaluate(el => getComputedStyle(el).color),
        dark ? 'rgb(141, 223, 177)' : 'rgb(23, 102, 65)');
      await page.locator('.parameter-views button').first().click();
      const badge = page.locator('.flag-badge:has(select:enabled)').first();
      const select = badge.locator('select');
      const originalCode = await select.inputValue();
      const expected = dark
        ? { vary: 'rgb(141, 223, 177)', link: 'rgb(158, 200, 255)', broadcast: 'rgb(209, 178, 255)' }
        : { vary: 'rgb(23, 102, 65)', link: 'rgb(30, 84, 155)', broadcast: 'rgb(105, 61, 153)' };
      for (const [code, tone] of [['1', 'vary'], ['4', 'link'], ['7', 'broadcast'], ['0', 'fixed']]) {
        await select.selectOption(code);
        await page.mouse.move(0, 0);
        assert.equal(await badge.getAttribute('data-tone'), tone);
        const color = await badge.evaluate(el => getComputedStyle(el).color);
        if (tone === 'fixed') assert.ok(!Object.values(expected).includes(color));
        else assert.equal(color, expected[tone]);
      }
      await select.selectOption(originalCode);
      await select.blur();
      await capture(page, 'graphite-' + theme);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});
