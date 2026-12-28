<p align="right"><a href="README_RU.md">Русский</a></p>

<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-dark.svg">
  <img src="docs/images/odfr-light.svg" alt="ODFR" width="215">
</picture>
</h1>
<p align="center"><strong>Simulation and fitting of EPR spectra</strong></p>

ODFR simulates and fits EPR spectra of spin probes, from individual measurements to a joint fit of an angular series. It builds on [NLSL](https://doi.org/10.1006/jmra.1996.0113) from the Freed group and [ODFR 4.3](https://sourceforge.net/projects/odfr/) by A. Kh. Vorobiev.

[Download for Windows x64 (ZIP)](https://github.com/Glebbster/ODFR/releases/download/v5.2.0/ODFR-5.2.0-windows-x64.zip) · [HGO fitting guide](docs/WORKFLOW.md) · [Original Manual](docs/ODF_manual4_3.pdf) · [Build from Source](docs/BUILD.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/odfr-en-dark.png">
  <img src="docs/images/odfr-en-light.png" alt="HGO experiment, initial spectrum, fit and three site contributions in ODFR">
</picture>

## Getting Started

**[Download ODFR 5.2.0 for Windows x64 (ZIP)](https://github.com/Glebbster/ODFR/releases/download/v5.2.0/ODFR-5.2.0-windows-x64.zip)** · [Release notes](https://github.com/Glebbster/ODFR/releases/tag/v5.2.0)

Extract the ZIP and run `bin/ODFR.exe`. In **Workspace**, click **Choose folder** and select a writable folder for your task.

| Starting point | What to do |
| --- | --- |
| A single `.esr` file | Open the folder containing the spectrum and click **1 task (1 spectrum)**. In the builder, select **Starter .par** and choose a model. Click **Create workspace → Open modeling → Calculate**. |
| An existing project with a `.nam` file | Open the project folder. Select the `.nam` under **Job file** and check that ODFR found all inputs. Click **Open modeling**, then **Calculate** or **Fit**. [HGO sample project](examples/Studies/HGO-Powder/) |
| A numerical experiment without a measured spectrum | Open an empty folder and go to **Numerical experiment**. Set the model parameters and click **Calculate**. ODFR uses the same solver as in **Modeling**. You can add noise and click **Save as ESR**. |

ODFR works directly on the files in your working folder. **Save** writes changes to disk. Choose **Modeling → New** for a separate set of parameters and results in `runs/<name>/`. The job file, spectrum and weights remain shared.

## Publications

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026).<br>
[Article](https://doi.org/10.1007/s11224-026-02962-8) · [Modeling data](examples/Studies/GO-Membranes-Orientational-Order/)
