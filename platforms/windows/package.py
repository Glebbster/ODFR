"""Package a clean ODFR revision and four Windows binaries without a staging tree."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import zipfile


ROOT = Path(__file__).resolve().parents[2]
BINARIES = ("ODFR.exe", "ODFR_cli.exe", "ODFR_serial.exe", "ODFR_mpi.exe")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def package(binary_dir, output):
    if git("diff", "--name-only", "HEAD") or git("ls-files", "--others", "--exclude-standard"):
        raise SystemExit("Package from a clean Git working tree.")
    version = (ROOT / "VERSION").read_text().strip()
    prefix = f"ODFR-{version}"
    source = output / f"{prefix}-source.zip"
    windows = output / f"{prefix}-windows-x64.zip"
    sums = output / "SHA256SUMS"
    output.mkdir(parents=True, exist_ok=True)
    if any(p.exists() for p in (source, windows, sums)):
        raise SystemExit("Use an empty output directory.")
    for name in BINARIES:
        if not (binary_dir / name).is_file():
            raise SystemExit(f"Missing {name}")
    # Validate both string fields used by Windows Explorer for all four programs.
    subprocess.run([
        "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference='Stop'; "
        "$version=(Get-Content -LiteralPath $env:ODFR_RELEASE_VERSION -Raw).Trim(); "
        "foreach ($file in 'ODFR.exe','ODFR_cli.exe','ODFR_serial.exe','ODFR_mpi.exe') { "
        "$info=(Get-Item -LiteralPath $file).VersionInfo; "
        "if ($info.ProductVersion -ne $version -or $info.FileVersion -ne $version) { throw $file } }",
    ], cwd=binary_dir, env=dict(os.environ, ODFR_RELEASE_VERSION=str(ROOT / "VERSION")), check=True)
    banner = subprocess.check_output([binary_dir / "ODFR_cli.exe", "--version"], text=True)
    if banner.split()[:2] != ["ODFR_cli", version]:
        raise SystemExit(f"Unexpected CLI version: {banner}")
    source.write_bytes(git("archive", "--format=zip", "--prefix=ODFR/", "HEAD"))
    readme = f"""# ODFR {version} · Windows x64

Open bin/ODFR.exe and choose a writable folder in Workspace. To use one .esr file, choose 1 task (1 spectrum) → Create workspace → Open modeling. In an empty folder, choose Create starter project or Numerical experiment → Calculate.

The Save button writes your edits to disk. To keep the starting parameters, choose Modeling → New and create a model in runs/<name>/. The job file, spectrum and weights remain shared.

Запустите bin/ODFR.exe. Для смены языка выберите ⚙ → Русский → Save settings. На вкладке «Рабочая папка» откройте папку с правом записи. Для одного .esr выберите «1 задача (1 спектр)» → «Создать задание» → «К моделированию». В пустой папке выберите «Создать стартовый проект» или «Численный эксперимент» → «Рассчитать».

Кнопка «Сохранить» меняет файлы на диске. Чтобы сохранить исходные параметры, выберите «Моделирование» → «Новое» и создайте вариант в runs/<имя>/. Файл задания, спектр и веса останутся общими.

The desktop app requires WebView2 Runtime. Serial is the default. For parallel runs install the Microsoft MPI x64 runtime.

Для интерфейса нужен WebView2 Runtime. По умолчанию выбран Serial. Для параллельного запуска установите Microsoft MPI x64 Runtime.
"""
    with zipfile.ZipFile(source) as src, zipfile.ZipFile(windows, "x", zipfile.ZIP_DEFLATED) as out:
        for name in BINARIES:
            out.write(binary_dir / name, "ODFR/bin/" + name)
        out.writestr("ODFR/README.md", readme)
        for name in src.namelist():
            if name == "ODFR/LICENSE" or name.startswith(("ODFR/examples/", "ODFR/licenses/")):
                if not name.endswith("/"):
                    content = src.read(name)
                    if name.endswith("/GO-Membranes-Orientational-Order/README.md"):
                        content = content.replace(b"../../../docs/images/go-angles.png", b"go-angles.png")
                    out.writestr(name, content)
            elif name == "ODFR/docs/images/go-angles.png":
                out.writestr("ODFR/examples/Studies/GO-Membranes-Orientational-Order/go-angles.png", src.read(name))
    sums.write_text("".join(
        f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n"
        for p in (windows, source)
    ), encoding="ascii", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary_dir", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    package(args.binary_dir.resolve(), args.output.resolve())
