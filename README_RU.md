<p align="right"><a href="README.md">English</a></p>

<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-dark.svg">
  <img src="docs/images/odfr-light.svg" alt="ODFR" width="215">
</picture>
</h1>
<p align="center"><strong>Моделирование и подгонка спектров ЭПР</strong></p>

ODFR моделирует спектры ЭПР спиновых зондов и позволяет подгонять как отдельные спектры, так и целые угловые серии. В основе программы лежат [NLSL](https://doi.org/10.1006/jmra.1996.0113) группы Дж. Фрида и [ODFR 4.3](https://sourceforge.net/projects/odfr/) А. Х. Воробьёва.

[Скачать для Windows x64 (ZIP)](https://github.com/Glebbster/ODFR/releases/download/v5.2.0/ODFR-5.2.0-windows-x64.zip) · [Подгонка спектра HGO](docs/WORKFLOW_RU.md) · [Оригинальное руководство](docs/ODF_manual4_3.pdf) · [Сборка из исходников](docs/BUILD_RU.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-ru-dark.png">
  <img src="docs/images/odfr-ru-light.png" alt="HGO в ODFR. Эксперимент, старт, результат подгонки и вклады трёх сайтов">
</picture>

## Начало работы

**[Скачать ODFR 5.2.0 для Windows x64 (ZIP)](https://github.com/Glebbster/ODFR/releases/download/v5.2.0/ODFR-5.2.0-windows-x64.zip)** · [Страница релиза](https://github.com/Glebbster/ODFR/releases/tag/v5.2.0)

Распакуйте архив и запустите `bin/ODFR.exe`. Для смены языка выберите **⚙ → Русский → Save settings**.

На вкладке **Рабочая папка** нажмите **Выбрать папку** и укажите каталог с правом записи.

| С чего начать | Что сделать |
| --- | --- |
| Только файл `.esr` | Откройте папку с одним спектром и нажмите **1 задача (1 спектр)**. В конструкторе выберите **Стартовый .par** и задайте модель. Нажмите **Создать задание → К моделированию → Рассчитать**. |
| Готовый проект с `.nam` | Откройте папку проекта. В списке **Файл задания** выберите нужный `.nam` и проверьте, что входные файлы найдены. Нажмите **К моделированию**, затем **Рассчитать** или **Подогнать**. [Пример проекта HGO](examples/Studies/HGO-Powder/) |
| Численный эксперимент без измеренного спектра | Откройте пустую папку и перейдите на вкладку **Численный эксперимент**. Задайте параметры модели и нажмите **Рассчитать**. Для расчёта используется то же математическое ядро ODFR, что и в **Моделировании**. При желании добавьте шум и нажмите **Сохранить как ESR**. |

ODFR работает с файлами в выбранной папке. **Сохранить** записывает изменения на диск. Для копии параметров и результатов в `runs/<имя>/` выберите **Моделирование → Новое**. Файл задания, спектр и веса останутся общими.

## Публикации

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026).<br>
[Статья](https://doi.org/10.1007/s11224-026-02962-8) · [Данные моделирования](examples/Studies/GO-Membranes-Orientational-Order/)
