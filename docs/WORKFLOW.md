# Modeling Guide

[Русский](WORKFLOW_RU.md) · [ODFR](../README.md)

## 1. Open the angular series

![Open the angular series](images/guide-en-1.png)

Copy [LC-FL](../examples/Studies/GO-Membranes-Orientational-Order/LC-FL/) to a writable folder and select that folder in **Workspace**. Check `namODFR.nam`, the 14 spectra and the detected `weight` file.

## 2. Inspect one spectrum

![Inspect one spectrum](images/guide-en-2.png)

Choose **Open modeling**, select a spectrum and switch between sites above the parameter panel. Open **Weights** to inspect the field intervals and their coefficients.

## 3. Compare orientations

![Compare orientations](images/guide-en-3.png)

Choose **Calculate → Series (14)**, then use **Stack** for the angular dependence or click a spectrum in **Tiles** to inspect it. LC-FL uses `Kcontrol=2`, so unchanged parameters reproduce the saved spectrum and the initial and final curves overlap.

## 4. Fit a separate copy

![Fit a separate copy](images/guide-en-4.png)

Open a fresh copy of [Legacy/sampl1](../examples/Legacy/sampl1/), then choose **Fit → Create new**, enter an unused name such as `fit-01` and select **Create & continue**. **Modify current** allows writes to the current model.

> An existing **Output name** opens the saved result for viewing. Separate models hide this field.

## 5. Inspect the residual and export

![Inspect the residual and export](images/guide-en-5.png)

Compare the initial and final curves and enable **Residual** to see where they differ from the experiment. Use **Export** for the plot and find the model files in `runs/fit-01/`.

[Modeling data](../examples/Studies/GO-Membranes-Orientational-Order/) · [Article](https://doi.org/10.1007/s11224-026-02962-8)
