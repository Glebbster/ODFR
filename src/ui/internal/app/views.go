package app

import (
	"errors"
	"os"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type SpectrumViewRequest struct {
	Dir      string `json:"dir"`
	NamPath  string `json:"namPath"`
	Label    string `json:"label"`
	Task     int    `json:"task"`
	Spectrum int    `json:"spectrum"`
}
type SpectrumView struct {
	Experiment      *odfr.Spectrum                `json:"experiment"`
	Start           *odfr.Spectrum                `json:"start"`
	Finish          *odfr.Spectrum                `json:"finish"`
	FieldWindow     []float64                     `json:"fieldWindow"`
	Naver           int                           `json:"naver"`
	ResidualStart   []float64                     `json:"residualStart"`
	StartFractions  []float64                     `json:"startFractions,omitempty"`
	FinishFractions []float64                     `json:"finishFractions,omitempty"`
	ResidualFinish  []float64                     `json:"residualFinish"`
	ResultPar       *odfr.ParFile                 `json:"resultPar,omitempty"`
	ResultOdf       *odfr.OdfFile                 `json:"resultOdf,omitempty"`
	ResultOdfIssue  string                        `json:"resultOdfIssue,omitempty"`
	Issues          []string                      `json:"issues"`
	LiveFrames      []workspace.SpectrumLiveFrame `json:"liveFrames,omitempty"`
}

func (svc *Service) LoadSpectrumView(r SpectrumViewRequest) (*SpectrumView, error) {
	s, release, err := svc.openWorkspaceView(r.Dir, r.NamPath)
	if err != nil {
		return nil, err
	}
	defer release()
	return loadSpectrumView(s, r, true)
}

func loadSpectrumView(s *WorkspaceSnapshot, r SpectrumViewRequest, includeLiveFrames bool) (*SpectrumView, error) {
	if s.Nam == nil || r.Task < 0 || r.Task >= len(s.Nam.Tasks) {
		return nil, errors.New("select an available task")
	}
	task := s.Nam.Tasks[r.Task]
	if r.Spectrum < 0 || r.Spectrum >= len(task.Spectra) {
		return nil, errors.New("select an available spectrum")
	}
	out := &SpectrumView{Issues: []string{}}
	issue := func(err error, optional bool) {
		if err != nil && !(optional && errors.Is(err, os.ErrNotExist)) {
			out.Issues = append(out.Issues, err.Error())
		}
	}
	spec := task.Spectra[r.Spectrum]
	target, err := workspace.ResolveRunTarget(s.Dir, s.Nam, r.Label)
	if err != nil {
		return nil, labelError(r.Label, err)
	}
	lt := target.Effective.Tasks[r.Task]
	ls := lt.Spectra[r.Spectrum]
	resolve := func(path string) string { return workspace.Resolve(s.Dir, path) }
	if strings.TrimSpace(ls.SpecOut) != "" {
		out.Finish, err = odfr.ReadODFRDat(resolve(ls.SpecOut))
		issue(err, true)
	}
	startPath := target.StartPath(r.Task, r.Spectrum)
	if strings.TrimSpace(startPath) != "" {
		out.Start, err = odfr.ReadODFRDat(resolve(startPath))
		issue(err, true)
		// The start curve is produced by a single calculation, including before a fit.
		omitMinpackPlaceholder(out.Start)
	}
	par := s.Tasks[r.Task].Pars[r.Spectrum]
	first := s.Tasks[r.Task].Pars[0]
	sameTarget := s.ActiveManaged == target.Managed && (!target.Managed || s.ActiveModelID == target.ModelID)
	if !sameTarget {
		par, first = nil, nil
		if strings.TrimSpace(lt.Spectra[0].ParIn) != "" {
			first, err = odfr.ReadPar(resolve(lt.Spectra[0].ParIn))
			issue(err, false)
		}
		if r.Spectrum == 0 {
			par = first
		} else if strings.TrimSpace(ls.ParIn) != "" {
			if ls.ParIn == lt.Spectra[0].ParIn {
				par = first
			} else {
				par, err = odfr.ReadPar(resolve(ls.ParIn))
				issue(err, false)
			}
		}
	}
	effective := par
	if par != nil && first != nil {
		if par.KeyIparm == 0 {
			effective = first
		}
		out.FieldWindow = []float64{effective.B0 + effective.FieldI, effective.B0 + effective.FieldF}
		out.Naver = first.Naver
		out.Experiment, err = odfr.ReadESR(resolve(spec.SpecIn), first.ShiftExp, first.KeySpExp)
		issue(err, false)
	}
	// Each result may contain the experimental data used at calculation time.
	// Only the finish has a corresponding archived PAR with its own Naver.
	savedResidual := func(curve *odfr.Spectrum, naver int) []float64 {
		if curve == nil {
			return nil
		}
		experiment := curve
		if len(experiment.Hexp) == 0 {
			experiment = out.Experiment
		}
		if experiment == nil {
			return nil
		}
		return Residual(experiment.Hexp, experiment.Sexp, curve.Hmod, curve.SmodTotal, naver)
	}
	out.ResidualStart = savedResidual(out.Start, out.Naver)
	finishNaver := out.Naver
	if strings.TrimSpace(ls.ParOut) != "" {
		out.ResultPar, err = odfr.ReadPar(resolve(ls.ParOut))
		issue(err, true)
		if out.ResultPar != nil {
			if out.ResultPar.Naver > 0 {
				finishNaver = out.ResultPar.Naver
			}
			// Use the saved result's Kcontrol, since the current inputs may have changed.
			if out.ResultPar.Kcontrol == 2 || out.ResultPar.Kcontrol == 3 {
				omitMinpackPlaceholder(out.Finish)
			}
		}
	}
	out.ResidualFinish = savedResidual(out.Finish, finishNaver)
	out.StartFractions = spectrumFractions(out.Start, effective)
	finishPar := out.ResultPar
	if finishPar == nil {
		finishPar = effective
	}
	out.FinishFractions = spectrumFractions(out.Finish, finishPar)
	if out.Experiment == nil {
		for _, saved := range []*odfr.Spectrum{out.Finish, out.Start} {
			if saved != nil && len(saved.Hexp) > 0 {
				out.Experiment = &odfr.Spectrum{Hexp: saved.Hexp, Sexp: saved.Sexp}
				break
			}
		}
	}
	if strings.TrimSpace(lt.OdfOut) != "" {
		firstResult := out.ResultPar
		if r.Spectrum > 0 {
			firstResult = nil
			if path := lt.Spectra[0].ParOut; strings.TrimSpace(path) != "" {
				firstResult, _ = odfr.ReadPar(resolve(path))
			}
		}
		if firstResult == nil {
			firstResult = first
		}
		if firstResult != nil {
			out.ResultOdf, err = odfr.ReadResultOdf(resolve(lt.OdfOut), lt.Spectra[0].OdfType, len(firstResult.Sites))
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				out.ResultOdfIssue = err.Error()
				issue(err, true)
			}
		}
	}
	if includeLiveFrames && out.Finish != nil {
		// Trust only diagnostics matched to this result, never a loose history line.
		if out.Finish.Metadata["solver_mode"] == "nl2sno" {
			if run, err := workspace.LoadRunResult(s.Dir, s.Nam, r.Label, r.Task); err == nil && run.Summary.SolverMode == "nl2sno" && run.Summary.SolverStatus != "" &&
				run.Summary.FinishSSEW != nil && out.Finish.Metadata["sse_w"] == *run.Summary.FinishSSEW &&
				run.Summary.FinishSSEUnw != nil && out.Finish.Metadata["sse_unw"] == *run.Summary.FinishSSEUnw {
				out.Finish.Metadata["fit_status"] = run.Summary.SolverStatus
			}
		}
		out.LiveFrames = workspace.LoadLiveFrames(s.Dir, s.Nam, lt, target.Label, r.Task, r.Spectrum)
	}
	return out, nil
}

func spectrumFractions(spectrum *odfr.Spectrum, par *odfr.ParFile) []float64 {
	// Explicit archived components describe the model even if its input PAR
	// has since changed. PAR is only needed for a total-only one-site trace.
	if spectrum != nil && len(spectrum.Components) == 0 && par != nil {
		return SpinFractions(spectrum, len(par.Sites))
	}
	return SpinFractions(spectrum)
}

func omitMinpackPlaceholder(spectrum *odfr.Spectrum) {
	if spectrum != nil && spectrum.Metadata["fit_status"] == "Does not complete" {
		delete(spectrum.Metadata, "fit_status")
	}
}
