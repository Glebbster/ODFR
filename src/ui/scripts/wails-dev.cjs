// Wails 2.17.1 still constructs its dev browser overlay with the Svelte 4 API.
// Rebuild the Svelte overlay and WebSocket bridge in an isolated Go workspace.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const app = path.resolve(__dirname, '..');
const dependency = 'github.com/wailsapp/wails/v2';
const [scratch, ...args] = process.argv.slice(2);
const env = { ...process.env, GOWORK: 'off' };

function replaceSource(source, expected, replacement) {
  const patched = source.replace(expected, replacement);
  if (patched === source) throw new Error(`The Wails dev source changed near ${expected}`);
  return patched;
}

function run(command, args, cwd, capture = false) {
  const result = spawnSync(command, args, {
    cwd, env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
  return result.stdout;
}

try {
  if (!scratch) throw new Error('Usage: node scripts/wails-dev.cjs <scratch-directory> [wails dev flags]');
  const wails = JSON.parse(run('go', ['mod', 'download', '-json', dependency], app, true));
  if (wails.Version !== 'v2.17.1' || !wails.Dir) {
    throw new Error(`Recheck the browser IPC patch for Wails ${wails.Version}`);
  }

  const source = path.resolve(scratch);
  fs.mkdirSync(source, { recursive: true });
  const workspace = fs.mkdtempSync(path.join(source, 'wails-dev-'));
  const localWails = path.join(workspace, 'wails');
  fs.cpSync(wails.Dir, localWails, { recursive: true });
  const runtime = path.join(localWails, 'internal', 'frontend', 'runtime', 'dev');
  const entrypoint = path.join(runtime, 'main.js');
  let entry = fs.readFileSync(entrypoint, 'utf8').replace(/\r\n/g, '\n');
  const overlayImport = 'import Overlay from "./Overlay.svelte";';
  entry = replaceSource(entry, overlayImport, [
    overlayImport,
    'import { mount } from "svelte";',
    'import { createIPCBridge } from "./odfr-ipc.mjs";',
  ].join('\n'));
  entry = replaceSource(entry, 'components.overlay = new Overlay({', 'components.overlay = mount(Overlay, {');
  entry = replaceSource(entry, "document.querySelector('#wails-spinner'),",
    "document.querySelector('#wails-spinner') ?? undefined,");

  entry = replaceSource(entry, /let wailsInvokeInternal = null;[\s\S]*?^};$/m,
    'const bridge = createIPCBridge();\nwindow.WailsInvoke = bridge.invoke;');
  entry = replaceSource(entry, /function setupIPCBridge\(\) \{[\s\S]*?^}\n\n/m, '');
  entry = replaceSource(entry, '    setupIPCBridge();\n', '');
  entry = replaceSource(entry, '    websocket.onmessage = handleMessage;',
    '    websocket.onmessage = handleMessage;\n    bridge.connect(websocket);');
  entry = replaceSource(entry, '    websocket = null;\n    showOverlay();',
    '    websocket = null;\n    bridge.disconnect();\n    showOverlay();');

  fs.chmodSync(entrypoint, 0o644);
  fs.chmodSync(path.join(runtime, '..', 'ipc_websocket.js'), 0o644);
  fs.copyFileSync(path.join(__dirname, 'wails-dev-ipc.mjs'), path.join(runtime, 'odfr-ipc.mjs'));
  fs.writeFileSync(entrypoint, entry);

  run(process.execPath, [path.join(__dirname, 'npm.cjs'), 'ci', '--no-audit', '--no-fund'], runtime);
  run(process.execPath, ['build.js'], runtime);
  const workspaceFile = path.join(workspace, 'go.work');
  run('go', ['work', 'init', app], workspace);
  run('go', ['work', 'edit', `-replace=${dependency}=${localWails}`, workspaceFile], workspace);

  const dev = spawn('wails', ['dev', ...args], {
    cwd: app,
    env: { ...process.env, GOWORK: workspaceFile },
    stdio: 'inherit',
  });
  dev.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  dev.on('exit', (status) => { process.exitCode = status ?? 1; });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
