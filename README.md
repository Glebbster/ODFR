<p align="right"><a href="README_RU.md">Русский</a></p>

<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-dark.svg">
  <img src="docs/images/odfr-light.svg" alt="ODFR" width="215">
</picture>
</h1>
<p align="center"><strong>Simulation and fitting of EPR spectra</strong></p>

ODFR simulates and fits EPR spectra of spin probes, from individual measurements to a joint fit of an angular series. It builds on [NLSL](https://doi.org/10.1006/jmra.1996.0113) from the Freed group and [ODFR 4.3](https://sourceforge.net/projects/odfr/) by A. Kh. Vorobiev.

[Download](https://github.com/Glebbster/ODFR/releases) · [Modeling Guide](docs/WORKFLOW.md) · [Original Manual](docs/ODF_manual4_3.pdf) · [Build from Source](docs/BUILD.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-en-dark.png">
  <img src="docs/images/odfr-en-light.png" alt="HGO experiment, initial spectrum, fit and three site contributions in ODFR">
</picture>

## Getting Started

1. Extract `ODFR-5.2.0-windows-x64.zip` to a writable folder. If the archive is unavailable, [build from source](docs/BUILD.md). Earlier solver-only packages have no GUI.
2. Run `bin/ODFR.exe`. To switch to English, choose **⚙ → English → Сохранить настройки**.
3. In **Workspace**, open a copy of [LC-FL](examples/Studies/GO-Membranes-Orientational-Order/LC-FL/) containing `namODFR.nam`. Select **Open modeling** to view the saved results. **Calculate** updates the initial spectra.

## Publications

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026).<br>
[Article](https://doi.org/10.1007/s11224-026-02962-8) · [Modeling data](examples/Studies/GO-Membranes-Orientational-Order/)
