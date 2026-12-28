# Orientational order in graphene oxide membranes

<p align="center">
  <img src="figure-5.png" width="820" alt="Experimental EPR spectra and joint fits for LC-FL, LC-PR, ISO-FL and ISO-PR at four orientations">
</p>

**Figure 5.** Experimental EPR spectra (black) and joint fits (red) at 0°, 30°, 60° and 90°. Each fit uses all 14 orientations of one membrane.

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026). [DOI 10.1007/s11224-026-02962-8](https://doi.org/10.1007/s11224-026-02962-8)

| Panel | Sample | Membrane preparation | Weights | SSE (weighted) | SSE (unweighted) |
| --- | --- | --- | --- | ---: | ---: |
| a | [LC-FL](LC-FL/) | Vacuum filtration from a liquid-crystalline phase | Yes | 0.046309978 | 0.0084459452 |
| b | [LC-PR](LC-PR/) | Pressure-assisted filtration from a liquid-crystalline phase | Yes | 0.030233350 | 0.0016994740 |
| c | [ISO-FL](ISO-FL/) | Vacuum filtration from an isotropic phase | No | 0.00010035761 | 0.00010035761 |
| d | [ISO-PR](ISO-PR/) | Pressure-assisted filtration from an isotropic phase | Yes | 0.018129026 | 0.00082870824 |

Copy a sample folder and open `namODFR.nam` in [ODFR](../../../README.md). Each row links a measured spectrum in `spectra/` to its model in `parameters/` and the output in `results/`. Keep the row order when using the supplied weights.

Each sample has 14 orientations at 25 °C and two sites. The maximum ODF rank is 8 for the first site and 2 for the second. File names give nominal angles in degrees. [View the LC-FL spectra in ODFR](../../../docs/images/go-angles.png)

The DAT, PAR and ODF files in `results/` are forward calculations with ODFR 5.2.0 Serial on Windows x64 (`Kcontrol=2`). The SSE values above refer to these calculations. Agreement with the published curves has not been independently checked.
