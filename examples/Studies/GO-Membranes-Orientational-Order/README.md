# Orientational order in graphene oxide membranes

![LC-FL experimental and calculated spectra at 14 orientations](../../../docs/images/go-angles.png)

**Spin-probe analysis of graphene oxide membranes: determining orientational order from room-temperature EPR spectra with interfering signals**<br>
G. Slivin, D. Nekrasova, M. Matveev, T. Yankova, N. Chumakova. *Structural Chemistry* (2026). [DOI 10.1007/s11224-026-02962-8](https://doi.org/10.1007/s11224-026-02962-8)

| Sample | Membrane preparation | Weights | SSE (weighted) | SSE (unweighted) |
| --- | --- | --- | ---: | ---: |
| [LC-FL](LC-FL/) | Filtration from a liquid-crystalline phase | Yes | 0.046309978 | 0.0084459452 |
| [LC-PR](LC-PR/) | Prepared under pressure from a liquid-crystalline phase | Yes | 0.030233350 | 0.0016994740 |
| [ISO-FL](ISO-FL/) | Filtration from an isotropic phase | No | 0.00010035761 | 0.00010035761 |

All three series were recorded at 25 °C. Each has 14 orientations, two sites and an orientational distribution expanded through order 8. File names give nominal angles in degrees. The plot uses the angles stored in the model.

Copy a sample folder and open `namODFR.nam` in [ODFR](../../../README.md). Each row links a measured spectrum in `spectra/` to its model in `parameters/` and the output in `results/`. Keep the row order when using the supplied weights.

The DAT, PAR and ODF files in `results/` are forward calculations with ODFR 5.2.0 Serial on Windows x64 (`Kcontrol=2`). They reproduce the saved parameters. Agreement with the published figures has not been independently checked.
