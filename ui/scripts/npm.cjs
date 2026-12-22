// Wails invokes this from frontend/. Windows PowerShell may restrict npm.ps1.
const { spawnSync } = require('node:child_process')
const windows = process.platform === 'win32'
const result = spawnSync(windows ? 'npm.cmd' : 'npm', process.argv.slice(2), {
  stdio: 'inherit',
  shell: windows,
})
if (result.error) console.error(result.error.message)
process.exit(result.status ?? 1)
