# Build from source

[Русский](BUILD_RU.md) · [ODFR](../README.md)

Run these commands from the repository root in PowerShell on Windows x64. Keep one writable copy of the input folder per process.

## Fortran solver only

Install CMake 3.20 or newer and the MSYS2 MinGW-w64 Fortran compiler with Make and binutils. The Fortran targets build independently of Go, Node.js and Wails.

~~~powershell
$env:Path = "C:/msys64/mingw64/bin;$env:Path"
cmake -S . -B out/serial -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Release -DODFR4_BUILD_MPI=OFF -DCMAKE_EXE_LINKER_FLAGS=-static
cmake --build out/serial --parallel 4
ctest --test-dir out/serial -L serial --output-on-failure
~~~

Serial runs without MPI. To build both executables, install the x64 [Microsoft MPI runtime](https://learn.microsoft.com/en-us/message-passing-interface/microsoft-mpi) and the matching MSYS2 msmpi package with `mpif90.exe`. The verification script also needs Python 3.10+ and tests MPI with two processes.

~~~powershell
./platforms/windows/verify.ps1 -BuildDir "$PWD/out/windows" -Stability -PythonExecutable (Get-Command python.exe).Source
python tests/check_examples.py
~~~

To repeat the exact Windows release calculation and compare all 87 output files, pass `out/windows/bin/ODFR_serial.exe` to `tests/check_examples.py`. Different compilers can round the last digits differently.

## Desktop and command line

The desktop app requires Go 1.26+, Node.js 22.12+ with npm, Wails 2.17.1, MinGW windres and WebView2 Runtime. The Windows script builds the GUI and CLI into `out/windows/bin`. For a serial-only installation, use `-OutputDir "$PWD/out/serial/bin"` instead.

~~~powershell
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1
$env:Path = "$(go env GOPATH)/bin;$env:Path"
./platforms/windows/build-ui.ps1
./out/windows/bin/ODFR_cli.exe --version
./out/windows/bin/ODFR.exe
~~~

For the CLI alone, only Go is needed. It reads the same settings as the desktop app. An explicit `--bin` or configured path takes priority, followed by bundled and then PATH executables. Old solver names still work.

~~~powershell
Push-Location src/ui
go build -o ../../out/windows/bin/ODFR_cli.exe ./cmd/odfr_cli
Pop-Location
~~~

## Run a calculation

Choose a new destination for each copy. The CLI uses the `Kcontrol` in the first PAR. The solver reads `namODFR.nam` from its current directory.

~~~powershell
$bin = (Resolve-Path out/windows/bin).Path
$sample = 'examples/Studies/GO-Membranes-Orientational-Order/LC-FL'
Copy-Item $sample out/run-serial -Recurse
Copy-Item $sample out/run-mpi -Recurse
& "$bin/ODFR_cli.exe" out/run-serial
& "$bin/ODFR_cli.exe" out/run-mpi --mpi 2
Push-Location out/run-serial
& "$bin/ODFR_serial.exe"
Pop-Location
Push-Location out/run-mpi
mpiexec -n 2 "$bin/ODFR_mpi.exe"
Pop-Location
~~~

## Packaging

After building all four executables in a clean checkout, create the Windows and source archives with SHA256SUMS in a new directory.

~~~powershell
python platforms/windows/package.py out/windows/bin out/packages
~~~

## Updating scripts

| Earlier name | Windows 5.2.0 |
| --- | --- |
| `ODFR5-UI.exe` | `bin/ODFR.exe` |
| `odfr5.exe` | `bin/ODFR_cli.exe` |
| `ODFR5_serial.exe` | `bin/ODFR_serial.exe` |
| `ODFR5_mpi.exe` | `bin/ODFR_mpi.exe` |

Windows x64 is the tested platform for this release. The [Linux](../platforms/linux/) and [macOS](../platforms/macos/) Makefiles build the Fortran targets only. These platforms have no verified 5.2.0 packages.
