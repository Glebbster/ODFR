[CmdletBinding()]
param(
    [string]$OutputDir = (Join-Path $PSScriptRoot '../../out/windows/bin')
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$version = (Get-Content (Join-Path $root 'VERSION') -Raw).Trim()
$output = [System.IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Force -Path $output | Out-Null
Push-Location (Join-Path $root 'src/ui')
try {
    $project = Get-Content wails.json -Raw | ConvertFrom-Json
    $package = Get-Content frontend/package.json -Raw | ConvertFrom-Json
    if ($project.info.productVersion -ne $version -or $package.version -ne $version) {
        throw 'UI version differs from VERSION'
    }
    wails build -m -nosyncgomod -skipbindings
    if ($LASTEXITCODE) { throw 'Wails build failed' }
    Copy-Item -LiteralPath 'build/bin/ODFR.exe' -Destination $output
    $template = Get-Content (Join-Path $PSScriptRoot 'version.rc.in') -Raw
    $resource = $template.Replace('@FILE_VERSION@', $version.Replace('.', ',')).Replace('@RELEASE_VERSION@', $version).Replace('@BINARY_NAME@', 'ODFR_cli')
    $rc = Join-Path (Resolve-Path 'build/bin').Path 'ODFR_cli.rc'
    $syso = 'cmd/odfr_cli/version_windows_amd64.syso'
    if (Test-Path -LiteralPath $syso) { throw "Resource file already exists at $syso" }
    try {
        Set-Content -LiteralPath $rc -Value $resource -Encoding Ascii
        windres -i $rc -O coff -o $syso
        if ($LASTEXITCODE) { throw 'CLI version resource failed' }
        $cli = Join-Path $output 'ODFR_cli.exe'
        go build -trimpath -o $cli ./cmd/odfr_cli
        if ($LASTEXITCODE) { throw 'CLI build failed' }
        $banner = & $cli --version
        if ($LASTEXITCODE -or -not $banner.StartsWith("ODFR_cli $version")) { throw "Unexpected CLI build: $banner" }
    } finally {
        Remove-Item -LiteralPath $syso,$rc -ErrorAction SilentlyContinue
    }
} finally {
    Pop-Location
}
