<p align="right"><a href="README.md">English</a></p>

<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-dark.svg">
  <img src="docs/images/odfr-light.svg" alt="ODFR" width="215">
</picture>
</h1>
<p align="center"><strong>Моделирование и подгонка спектров ЭПР</strong></p>

ODFR моделирует спектры ЭПР спиновых зондов и позволяет подгонять как отдельные спектры, так и целые угловые серии. В основе программы лежат [NLSL](https://doi.org/10.1006/jmra.1996.0113) группы Дж. Фрида и [ODFR 4.3](https://sourceforge.net/projects/odfr/) А. Х. Воробьёва.

[Скачать](https://github.com/Glebbster/ODFR/releases) · [Моделирование](docs/WORKFLOW_RU.md) · [Оригинальное руководство](docs/ODF_manual4_3.pdf) · [Сборка из исходников](docs/BUILD_RU.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-ru-dark.png">
  <img src="docs/images/odfr-ru-light.png" alt="HGO в ODFR. Эксперимент, старт, результат подгонки и вклады трёх сайтов">
</picture>

## Начало работы

1. Распакуйте `ODFR-5.2.0-windows-x64.zip` в папку с правом записи. Если архива ещё нет, [соберите программу](docs/BUILD_RU.md). Старые архивы с одними решателями не содержат интерфейса.
2. Запустите `bin/ODFR.exe`.
3. На вкладке **Рабочая папка** откройте копию [LC-FL](examples/Studies/GO-Membranes-Orientational-Order/LC-FL/) с файлом `namODFR.nam`. Нажмите **К моделированию**, чтобы увидеть готовые результаты. Кнопка **Рассчитать** обновит стартовые спектры.

## Публикации

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026).<br>
[Статья](https://doi.org/10.1007/s11224-026-02962-8) · [Данные моделирования](examples/Studies/GO-Membranes-Orientational-Order/)
