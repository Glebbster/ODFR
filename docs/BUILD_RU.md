# Сборка из исходников

[English](BUILD.md) · [ODFR](../README_RU.md)

Выполняйте команды в PowerShell из корня репозитория в Windows x64. Для каждого процесса нужна своя копия рабочей папки с правом записи.

## Только решатель Fortran

Установите CMake 3.20 или новее и компилятор Fortran из MSYS2 MinGW-w64 с Make и binutils. Решатели собираются независимо от Go, Node.js и Wails.

~~~powershell
$env:Path = "C:/msys64/mingw64/bin;$env:Path"
cmake -S . -B out/serial -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Release -DODFR4_BUILD_MPI=OFF -DCMAKE_EXE_LINKER_FLAGS=-static
cmake --build out/serial --parallel 4
ctest --test-dir out/serial -L serial --output-on-failure
~~~

Serial работает без MPI. Для двух решателей установите [Microsoft MPI Runtime x64](https://learn.microsoft.com/en-us/message-passing-interface/microsoft-mpi) и пакет msmpi с `mpif90.exe` для своего комплекта MSYS2. Скрипту проверки нужен Python 3.10 или новее. Тесты MPI используют два процесса.

~~~powershell
./platforms/windows/verify.ps1 -BuildDir "$PWD/out/windows" -Stability -PythonExecutable (Get-Command python.exe).Source
python tests/check_examples.py
~~~

Чтобы повторить расчёты Windows-сборки и побайтно сверить 87 файлов, передайте `out/windows/bin/ODFR_serial.exe` в `tests/check_examples.py`. Округление последних знаков может зависеть от компилятора.

## Интерфейс и командная строка

Для интерфейса нужны Go 1.26+, Node.js 22.12+ с npm, Wails 2.17.1, MinGW windres и WebView2 Runtime. Скрипт собирает GUI и CLI в `out/windows/bin`. Для варианта только с Serial передайте `-OutputDir "$PWD/out/serial/bin"`.

~~~powershell
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1
$env:Path = "$(go env GOPATH)/bin;$env:Path"
./platforms/windows/build-ui.ps1
./out/windows/bin/ODFR_cli.exe --version
./out/windows/bin/ODFR.exe
~~~

Для отдельной сборки CLI достаточно Go. Настройки общие с интерфейсом. Сначала используется `--bin` или путь из настроек, затем решатели рядом с программой и в PATH. Поддерживаются прежние имена.

~~~powershell
Push-Location src/ui
go build -o ../../out/windows/bin/ODFR_cli.exe ./cmd/odfr_cli
Pop-Location
~~~

## Запуск расчёта

Для каждой копии выберите свободное имя. CLI использует `Kcontrol` из первого PAR. Решатель читает `namODFR.nam` из текущего каталога.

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

## Упаковка

Из чистой рабочей копии после сборки четырёх EXE создайте архивы Windows и исходников с файлом SHA256SUMS в отдельной пустой папке.

~~~powershell
python platforms/windows/package.py out/windows/bin out/packages
~~~

## Обновление скриптов

| Прежнее имя | Windows 5.2.0 |
| --- | --- |
| `ODFR5-UI.exe` | `bin/ODFR.exe` |
| `odfr5.exe` | `bin/ODFR_cli.exe` |
| `ODFR5_serial.exe` | `bin/ODFR_serial.exe` |
| `ODFR5_mpi.exe` | `bin/ODFR_mpi.exe` |

Для этой версии проверена Windows x64. Makefile для [Linux](../platforms/linux/) и [macOS](../platforms/macos/) собирают решатели Fortran. Проверенных пакетов 5.2.0 для этих платформ пока нет.
