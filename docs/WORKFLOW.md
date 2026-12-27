# Fitting the EPR spectrum of HGO powder

[Русский](WORKFLOW_RU.md) · [ODFR](../README.md) · [Example files](../examples/Studies/HGO-Powder/)

Use one measured spectrum and a three-site model to calculate a starting curve, fit it to the data and inspect each site's contribution.

## 1. Open the example

In **Workspace**, click **Choose folder** and open `examples/Studies/HGO-Powder`. ODFR reads `namODFR.nam`. Check that `HGO.esr`, `start.par` and `ODF.par` are marked **Found**. The result files show **Output pending** until the first run.

![ODFR has found the HGO inputs and is waiting for the first run](images/guide-en-1.png)

## 2. Calculate the starting spectrum

Click **Open modeling**. The measured **HGO** spectrum appears on the left and the parameters from `start.par` on the right.\*

\* **Save** changes the parameter files on disk. To keep the originals, click **New**, enter `hgo-1` and click **Create** to work in `runs/hgo-1/`.

Click **Calculate**. Select **HGO** and **start** below the plot. Look at the central line. The orange starting curve lies slightly to the right of the black experimental curve.

![Starting curve overlaid on the measured HGO spectrum](images/guide-en-2.png)

## 3. Fit the spectrum

Click **Fit**. The example already has four variables selected — one shift and a Gaussian width for each of the three sites. If ODFR asks where to save the fit, choose **Create new**, enter `hgo-1` and click **Create & continue**.

Select **fit** below the plot. Zoom in on the central line with the mouse wheel. The red fitted curve now closely follows the experiment. In this run **Loss** fell from **16.5** to **0.21945**. The solver's stopping reason appears above the plot.

![Measured HGO spectrum, starting curve and fitted curve](images/guide-en-3.png)

The **start** and **fit** buttons on the right switch between parameter sets. The checkboxes below the plot control which curves you see.

## 4. Inspect the site contributions

Clear **start**. Open **Site components** and select **1**, **2** and **3** in the **fit** row. Toggle the dotted curves one at a time to see what each site contributes. Click **Residual** to plot the difference between the experiment and the model below the spectrum.

![Three site contributions and the residual below the HGO spectrum](images/guide-en-4.png)

To reopen the saved model, open the same working folder and choose **Modeling → Runs → hgo-1**.

<details>
<summary>Files ODFR reads and writes</summary>

| File | Purpose |
| --- | --- |
| `namODFR.nam` | Connects the spectrum, parameters and output files. Relative paths start at the working folder. |
| `HGO.esr` | The measured spectrum. Each row after `Spectr:` contains a magnetic field value and an intensity. |
| `start.par` | Starting parameters for the three sites and their variation flags. After an edit, click **Calculate** to refresh the **start** curve. |
| `ODF.par` | Parameters of the orientational distribution. The powder example uses the isotropic ODF type specified in the job file. |
| `fit_start.dat` | The **start** curve. **Calculate** updates it and preserves the previous fit. |
| `fit.dat` | Experimental data, the total fitted spectrum and the individual site contributions. |
| `fit.par`, `ODFres.par` | Fitted spectrum parameters and final orientational distribution parameters, respectively. |
| `odfr-modeling.json` | Connects a model in `runs/` to its original job. Models share the job file, ESR and weights. |
| `weight` or `weight.dat` | Point weights for `IWflag=4` or `5`. This example needs no weight file. |
| `history` | Log from a direct solver or CLI run. In the desktop app, check **Runs** and **Solver log**. |

</details>

<details>
<summary>Numerical experiment · How to generate a spectrum without measurements</summary>

Open an empty writable folder and select **Numerical experiment → Calculate**. No measured spectrum or NAM is needed. Open **Noise and baseline** to change the preview. Keep the same seed to reproduce a noise realization with the same settings.

![Synthetic spectrum with noise](images/guide-en-synthesis.png)

Choose **Save as ESR → Initialize the current folder** or **Create a new subfolder**, then **Save and open Modeling**. For a new job, ODFR writes the NAM and ODF along with these files.

| File | Purpose |
| --- | --- |
| `synth.esr` | The displayed synthetic signal, including noise and baseline, used as the experiment. |
| `synth_truth.par` | The model used to generate the clean spectrum. Keep it as the reference for the fit. |
| `synth_meta.json` | Records the distortion settings and seed for the numerical experiment. |
| `start.par` | The model used to start fitting. Choose a clean singlet, a copy of the ground truth or a perturbed start. |

</details>

[Membrane study data](../examples/Studies/GO-Membranes-Orientational-Order/) · [Article](https://doi.org/10.1007/s11224-026-02962-8)
