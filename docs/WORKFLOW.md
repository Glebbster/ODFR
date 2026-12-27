# Modeling guide

[Русский](WORKFLOW_RU.md) · [ODFR](../README.md)

## Choose a starting point

- **One measured spectrum.** Open a folder containing one `.esr`, or use **Import spectrum** to convert BES3T, CSV or TXT. Choose **1 task (1 spectrum)**. In **Builder**, use **Starter .par** or supply your own PAR. Check the file preview and select **Create workspace → Open modeling**.
- **No measurements.** In an empty folder, **Create starter project** generates a field grid with a zero signal, writes the inputs and calculates the model. To generate synthetic data for fitting, use [Numerical experiment](#numerical-experiment) instead.
- **An existing job.** Open the folder containing the `.nam` and select it under **Job file**. **Missing** on an input requires attention. **Output pending** is normal before the first run.

## How the files fit together

ODFR is a graphical interface to the files in the working folder. The selected `.nam` connects them. The names below are examples. Relative paths start at the working folder.

| File | How ODFR uses it |
| --- | --- |
| `namODFR.nam` | Lists jobs. Each job specifies the ODF files and one row per spectrum with the input PAR, output PAR, ESR, output DAT and ODF type. To change a link, edit the job in **Workspace**. |
| `spectrum.esr` | Supplies the experimental curve. After `Spectr:`, each row gives field and intensity. **Prepare** can write a new ESR. Keep the original to compare preprocessing choices. |
| `start.par` | Supplies the starting model and variation flags for one spectrum. In a series, the first PAR controls the fit mode and provides values inherited by other spectra. Editing the input does not recalculate a saved curve. |
| `ODF.par` | Defines the orientational distribution for the job. The builder can generate a minimal file even for an isotropic model. The ODF type is selected in the NAM. |
| `weight` or `weight.dat` | Supplies point weights when `IWflag` is 4 or 5. ODFR looks for `weight` first. **Save weight** writes this shared file separately. |
| `res_start.dat` | The calculated starting curve for a job whose DAT output is `res.dat`. **Calculate** refreshes it without replacing the fitted result. |
| `res.dat`, `res.par`, `ODFres.par` | Fit outputs. The DAT contains the experiment, total model and, for multiple sites, their contributions in PAR order. The two PAR files hold the resulting spectrum and ODF parameters. With `Kcontrol=2`, the first calculation can also create these files if no previous results exist. |
| `history` | Direct solver and CLI runs write this log. The desktop app runs the solver in a temporary directory and leaves any existing workspace log untouched. For the latest fit, check **Runs** and **Solver log** in the app. A DAT file alone does not establish convergence. |

## Keep the original parameters

**Save** writes the active inputs to disk. In the base model this can change the original PAR, ODF and job file. **Auto-calculate** saves parameter edits before recalculating. **Fit** can replace previous outputs.

1. Before editing, choose **Modeling → New**, enter `trial-1` and click **Create**. If prompted during a save or fit, choose **Create new → Create & continue**. **Modify current** writes in place.
2. Check that the toolbar shows `runs/trial-1`. The folder holds its own parameters and results. `odfr-modeling.json` maps them to the shared job. To resume, open the original working folder, choose **Modeling → Runs** and click the model name. Click **×** beside the active name to return to the base model.
3. The NAM, ESR and weights remain shared. To change those independently, copy the workspace **including any inputs referenced outside it** and check the paths in the copied NAM. **Output name** alone does not isolate input files.

## Calculate, fit and compare

The screenshots use [LC-FL](../examples/Studies/GO-Membranes-Orientational-Order/LC-FL/) to show a series. A single spectrum uses the same controls.

**Open the job.** Check that the input files are found, then choose **Open modeling**.

![Input and output paths in Workspace](images/guide-en-1.png)

**Inspect one spectrum.** The file names above the parameter panel switch between input and result parameters. The checkboxes under the plot independently select curves. If a PAR was reassigned, check the source in the legend before comparing. Select **Weights** to inspect the field intervals.

![One spectrum and its weights](images/guide-en-2.png)

**Calculate** computes all spectra in the job, even when only one is on screen. **Series (14)** switches the plot to the full series without rerunning the solver. **Stack** separates the curves vertically. **Tiles** shows individual plots. In the bundled LC-FL example `Kcontrol=2` means a forward calculation. Unchanged parameters reproduce the stored curves.

![Angular series in Stack view](images/guide-en-3.png)

**Fit** adjusts the variables selected by the flags. Use `Kcontrol=3` (NL2SOL) or `0` (MINPACK) in the first PAR of each job and save. Green flags denote variation, blue denotes constraints or links, and purple applies a rule across the series. Gray denotes fixed values. Click a flag to see the exact meaning of its code.

For a first fit, open a copy of [Legacy/sampl1](../examples/Legacy/sampl1/) and choose **Fit → Create new**. Enter `fit-01` and click **Create & continue**.

![Fitting in a separate folder](images/guide-en-4.png)

**Compare the results.** Toggle the starting and final curves in the legend. **Site components** shows individual contributions. **Residual** shows where the model differs from the experiment. **Export** saves the plot. The numerical results are in `runs/fit-01/`.

![Residual and plot export](images/guide-en-5.png)

## Numerical experiment

Open an empty writable folder and select **Numerical experiment → Calculate**. No measured spectrum or NAM is needed. Open **Noise and baseline** to change the preview. Keep the same seed to reproduce a noise realization with the same settings.

![Synthetic spectrum with noise](images/guide-en-synthesis.png)

Choose **Save as ESR → Initialize the current folder** or **Create a new subfolder**, then **Save and open Modeling**. For a new job, ODFR writes the NAM and ODF along with these files.

| File | Purpose |
| --- | --- |
| `synth.esr` | The displayed synthetic signal, including noise and baseline, used as the experiment. |
| `synth_truth.par` | The model used to generate the clean spectrum. Keep it as the reference for the fit. |
| `synth_meta.json` | Records the distortion settings and seed for the numerical experiment. |
| `start.par` | The model used to start fitting. Choose a clean singlet, a copy of the ground truth or a perturbed start. |

[Modeling data](../examples/Studies/GO-Membranes-Orientational-Order/) · [Article](https://doi.org/10.1007/s11224-026-02962-8)
