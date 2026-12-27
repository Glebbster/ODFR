package app

import (
	"errors"
	"os"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type SeriesView struct {
	Spectra []SeriesSpectrum `json:"spectra"`
	Issues  []string         `json:"issues"`
}

type SeriesSpectrum struct {
	Index     int          `json:"index"`
	ParIn     string       `json:"parIn"`
	SpecIn    string       `json:"specIn"`
	Psi       *float64     `json:"psi,omitempty"`
	Exp       *SeriesCurve `json:"exp,omitempty"`
	Start     *SeriesCurve `json:"start,omitempty"`
	Finish    *SeriesCurve `json:"finish,omitempty"`
	SSEW      *float64     `json:"sseW,omitempty"`
	SSEUnw    *float64     `json:"sseUnw,omitempty"`
	DeltaSSEW *float64     `json:"deltaSseW,omitempty"`
	Issues    []string     `json:"issues"`
}

type SeriesCurve struct {
	Hexp      []float64 `json:"hExp,omitempty"`
	Sexp      []float64 `json:"sExp,omitempty"`
	Hmod      []float64 `json:"hMod,omitempty"`
	SmodTotal []float64 `json:"sModTotal,omitempty"`
}

func (svc *Service) LoadSeriesView(dir, namPath, label string, task int) (*SeriesView, error) {
	dir, namPath = workspaceLocation(dir, namPath)
	cached, release, err := svc.accessWorkspace(dir, namPath, true)
	if err != nil {
		return nil, err
	}
	defer release()

	var nam *odfr.NamFile
	if cached != nil {
		dir, nam = cached.Dir, cached.Nam
	} else {
		snapshot, err := workspace.Open(dir, namPath)
		if err != nil {
			return nil, err
		}
		dir, nam = snapshot.Dir, snapshot.Nam
	}
	if nam == nil || task < 0 || task >= len(nam.Tasks) || len(nam.Tasks[task].Spectra) == 0 {
		return nil, errors.New("select an available task")
	}
	target, err := workspace.ResolveRunTarget(dir, nam, label)
	if err != nil {
		return nil, labelError(label, err)
	}
	selected := target.Effective.Tasks[task].Spectra
	results := target.Effective.Tasks[task].Spectra
	parsePar := func(i int) (*odfr.ParFile, error) {
		if !target.Managed && cached != nil && cached.Tasks[task].Pars[i] != nil {
			return cached.Tasks[task].Pars[i], nil
		}
		return odfr.ReadPar(workspace.Resolve(dir, selected[i].ParIn))
	}
	first, firstErr := parsePar(0)
	view := &SeriesView{Spectra: make([]SeriesSpectrum, 0, len(selected)), Issues: []string{}}
	for i, input := range selected {
		row := SeriesSpectrum{Index: i, ParIn: input.ParIn, SpecIn: input.SpecIn, Issues: []string{}}
		par, err := first, firstErr
		if i != 0 {
			par, err = parsePar(i)
		}
		if err != nil {
			row.Issues = append(row.Issues, err.Error())
		} else if len(par.Sites) > 0 {
			// Psi stays local to each spectrum even when PARreadN inherits
			// other settings from the first spectrum.
			psi := par.Sites[0].Angles[1].Value
			row.Psi = &psi
		}
		row.readCurves(dir, first, target.StartPath(task, i), results[i].SpecOut, len(selected) == 1)
		view.Spectra = append(view.Spectra, row)
	}
	return view, nil
}

func (row *SeriesSpectrum) readCurves(dir string, first *odfr.ParFile, startPath, finishPath string, single bool) {
	readSaved := func(path string) *odfr.Spectrum {
		if strings.TrimSpace(path) == "" {
			return nil
		}
		spec, err := odfr.ReadODFRDat(workspace.Resolve(dir, path))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			row.Issues = append(row.Issues, err.Error())
		}
		return spec
	}
	start, finish := readSaved(startPath), readSaved(finishPath)
	row.Start = seriesModel(start)
	row.Finish = seriesModel(finish)
	if first != nil {
		exp, err := odfr.ReadESR(workspace.Resolve(dir, row.SpecIn), first.ShiftExp, first.KeySpExp)
		if err != nil {
			row.Issues = append(row.Issues, err.Error())
		} else {
			row.Exp = &SeriesCurve{Hexp: exp.Hexp, Sexp: exp.Sexp}
		}
	}
	if row.Exp == nil {
		for _, saved := range []*odfr.Spectrum{finish, start} {
			if saved != nil && len(saved.Hexp) > 0 {
				row.Exp = &SeriesCurve{Hexp: saved.Hexp, Sexp: saved.Sexp}
				break
			}
		}
	}
	metricSource := finish
	if metricSource == nil {
		metricSource = start
	}
	row.SSEW = seriesLoss(metricSource, "sse_w", single)
	row.SSEUnw = seriesLoss(metricSource, "sse_unw", single)
	startLoss, finishLoss := seriesLoss(start, "sse_w", single), seriesLoss(finish, "sse_w", single)
	if startLoss != nil && finishLoss != nil {
		delta := *finishLoss - *startLoss
		row.DeltaSSEW = &delta
	}
}

func seriesModel(spec *odfr.Spectrum) *SeriesCurve {
	if spec == nil || len(spec.Hmod) == 0 {
		return nil
	}
	return &SeriesCurve{Hmod: spec.Hmod, SmodTotal: spec.SmodTotal}
}

func seriesLoss(spec *odfr.Spectrum, globalKey string, single bool) *float64 {
	if spec == nil {
		return nil
	}
	if value, ok := spec.Metadata[globalKey+"_sp"].(float64); ok {
		return &value
	}
	if single {
		if value, ok := spec.Metadata[globalKey].(float64); ok {
			return &value
		}
	}
	return nil
}
