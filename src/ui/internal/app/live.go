package app

import (
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

type liveSpectrum struct {
	odfr.Spectrum
	Residual []float64 `json:"residual"`
}
type liveStep struct {
	*odfr.OptimizationStep
	Spectra  []liveSpectrum `json:"spectra"`
	Residual []float64      `json:"residual"`
}
type liveEvent struct {
	runner.Event
	Step *liveStep `json:"step"`
}
type liveInputs struct {
	workspace   *WorkspaceSnapshot
	experiments map[[2]int]*odfr.Spectrum
}

// Freeze the experiment used for live residuals from the runner's staged
// snapshot. Edits to the user's files during a job must not alter its display.
func frozenLiveInputs(dir string, nam *odfr.NamFile) liveInputs {
	snapshot := &WorkspaceSnapshot{Dir: dir, Nam: nam, Tasks: make([]TaskSnapshot, len(nam.Tasks))}
	live := liveInputs{workspace: snapshot, experiments: make(map[[2]int]*odfr.Spectrum)}
	for i, task := range nam.Tasks {
		pars := make([]*odfr.ParFile, len(task.Spectra))
		if len(task.Spectra) == 0 {
			continue
		}
		pars[0], _ = odfr.ReadPar(workspace.Resolve(dir, task.Spectra[0].ParIn))
		snapshot.Tasks[i].Pars = pars
		if first := pars[0]; first != nil {
			for j, spec := range task.Spectra {
				exp, _ := odfr.ReadESR(workspace.Resolve(dir, spec.SpecIn), first.ShiftExp, first.KeySpExp)
				live.experiments[[2]int{i, j}] = exp
			}
		}
	}
	return live
}

func (v *liveInputs) frame(e runner.Event) liveEvent {
	result := liveEvent{Event: e}
	if e.Step == nil {
		return result
	}
	if v.experiments == nil {
		v.experiments = make(map[[2]int]*odfr.Spectrum)
	}
	step := &liveStep{OptimizationStep: e.Step}
	result.Step = step
	task := e.Task - 1
	if task < 0 || task >= len(v.workspace.Tasks) {
		return result
	}
	t := v.workspace.Tasks[task]
	nt := v.workspace.Nam.Tasks[task]
	first := t.Pars[0]
	for _, curve := range e.Step.Spectra {
		spectrum := curve.SpectrumIndex - 1
		display := liveSpectrum{Spectrum: curve}
		if first != nil && spectrum >= 0 && spectrum < len(nt.Spectra) {
			key := [2]int{task, spectrum}
			exp, ok := v.experiments[key]
			if !ok {
				exp, _ = odfr.ReadESR(workspace.Resolve(v.workspace.Dir, nt.Spectra[spectrum].SpecIn), first.ShiftExp, first.KeySpExp)
				v.experiments[key] = exp
			}
			if exp != nil {
				display.Residual = Residual(exp.Hexp, exp.Sexp, curve.Hmod, curve.SmodTotal, first.Naver)
			}
		}
		step.Spectra = append(step.Spectra, display)
	}
	if len(step.Spectra) > 0 {
		step.Residual = step.Spectra[0].Residual
	}
	return result
}
