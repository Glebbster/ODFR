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

Extract the ZIP and run `bin/ODFR.exe`. The first launch uses English and the light theme. In **Workspace → Choose folder**, open a writable folder for your data.

ODFR works directly on the files in your working folder. **Save** writes changes to disk. Choose **Modeling → New** for a separate set of parameters and results in `runs/<name>/`. The job file, spectrum and weights remain shared.

| To start with… | What to do |
| --- | --- |
| A measured spectrum | Put one `.esr` in the folder or use **Import spectrum** for BES3T, CSV or TXT. Choose **1 task (1 spectrum) → Create workspace → Open modeling → Calculate**. |
| A model without data | Open an empty folder. Under **Starter model project**, choose a model, enter the center field and click **Create starter project**. ODFR calculates the first spectrum. |
| A numerical experiment | Open an empty folder. Choose **Numerical experiment → Calculate**. Adjust **Noise and baseline**, then choose **Save as ESR** to use the result for fitting. |

Already have a `.nam` job? Open its folder, select the job and choose **Open modeling**. [HGO example files](examples/Studies/HGO-Powder/)

## Publications

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026).<br>
[Article](https://doi.org/10.1007/s11224-026-02962-8) · [Modeling data](examples/Studies/GO-Membranes-Orientational-Order/)
