package workspace

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

const (
	synthesisGridPoints = 1024
	synthesisMaxSites   = 4    // ODFR5 MXSITE
	synthesisMaxPoints  = 4096 // ODFR5 MXSPT
)

type SynthesizeRequest struct {
	Par     odfr.ParFile `json:"par"`
	FreqGHz float64      `json:"freqGHz,omitempty"`
}

type SynthesizeResult struct {
	HMod       []float64   `json:"hMod"`
	SModTotal  []float64   `json:"sModTotal"`
	Components [][]float64 `json:"components"`
	ElapsedMs  int64       `json:"elapsedMs"`
}

// SynthesizeSpectrum runs a single serial calculation in a private directory.
func SynthesizeSpectrum(ctx context.Context, req SynthesizeRequest) (result *SynthesizeResult, err error) {
	started := time.Now()
	files, err := synthesisInputs(req)
	if err != nil {
		return nil, err
	}
	settings, err := config.Load()
	if err != nil {
		return nil, err
	}
	bin, err := config.Resolve(settings.Serial, "ODFR5_serial")
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "odfr-synth-*")
	if err != nil {
		return nil, err
	}
	defer func() {
		if cleanupErr := os.RemoveAll(dir); cleanupErr != nil {
			result = nil
			err = errors.Join(err, fmt.Errorf("remove synthesis directory: %w", cleanupErr))
		}
	}()
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			return nil, err
		}
	}
	cmd := exec.CommandContext(ctx, bin)
	cmd.Dir = dir
	cmd.Env = append(cmd.Environ(), "ODFR_OPTIMIZATION_STEPS=0")
	cmd.WaitDelay = 3 * time.Second
	hideSynthesisWindow(cmd)
	output, err := cmd.CombinedOutput()
	if err != nil {
		return nil, synthesisSolverError(errors.Join(ctx.Err(), err), output)
	}
	data, err := odfr.ReadODFRDat(filepath.Join(dir, "synth.dat"))
	if err != nil {
		return nil, synthesisSolverError(err, output)
	}
	components := data.Components
	siteCount := len(req.Par.Sites)
	// SpecOUT omits the redundant component column for a single site.
	if siteCount == 1 && len(components) == 0 {
		components = [][]float64{slices.Clone(data.SmodTotal)}
	}
	if len(data.Hmod) != req.Par.Nfld || len(components) != siteCount {
		return nil, fmt.Errorf("synthesis solver returned %d field points and %d components, expected %d and %d",
			len(data.Hmod), len(components), req.Par.Nfld, siteCount)
	}
	// PARreadN and ODFR4 compute Field in double precision. SpecOUT casts each
	// point to single precision and prints F10.4. Restore the double-precision
	// abscissa so an exported ESR is sampled on the original calculated grid.
	fields := make([]float64, len(data.Hmod))
	low := req.Par.B0 + req.Par.FieldI
	step := (req.Par.FieldF - req.Par.FieldI) / float64(req.Par.Nfld-1)
	for i, reported := range data.Hmod {
		field := low + float64(i)*step
		if !finiteStarter(field) || (i > 0 && field <= fields[i-1]) || math.Abs(reported-float64(float32(field))) > 0.0000500001 {
			return nil, fmt.Errorf("synthesis solver returned an unexpected model field at point %d", i+1)
		}
		fields[i] = field
	}
	// ReadODFRDat checks finiteness and completeness of all numeric columns.
	return &SynthesizeResult{HMod: fields, SModTotal: data.SmodTotal, Components: components,
		ElapsedMs: time.Since(started).Milliseconds()}, nil
}

func synthesisSolverError(err error, output []byte) error {
	const maxDiagnosticBytes = 4096
	if len(output) > maxDiagnosticBytes {
		output = output[len(output)-maxDiagnosticBytes:]
	}
	if details := strings.TrimSpace(string(output)); details != "" {
		return fmt.Errorf("synthesis solver: %w\n%s", err, details)
	}
	return fmt.Errorf("synthesis solver: %w", err)
}

func synthesisInputs(req SynthesizeRequest) (map[string][]byte, error) {
	if req.FreqGHz < 0 || !finiteStarter(req.FreqGHz) {
		return nil, fmt.Errorf("enter a positive finite frequency in GHz")
	}
	if len(req.Par.Sites) < 1 || len(req.Par.Sites) > synthesisMaxSites {
		return nil, fmt.Errorf("synthesis requires 1 to %d sites", synthesisMaxSites)
	}
	if req.Par.Nfld < 2 || req.Par.Nfld > synthesisMaxPoints {
		return nil, fmt.Errorf("synthesis requires 2 to %d model field points", synthesisMaxPoints)
	}
	par := synthesisModelCopy(req.Par)
	par.Kcontrol, par.KeyIparm, par.KeyCov, par.Iwflag = 2, 0, 0, 0
	par.KeySpExp, par.KeySpCalc, par.ShiftExp, par.Naver = 1, 1, 0, 1
	odf := odfr.MinimalOdf(0, len(par.Sites))
	odf.Control = 1
	pars := []*odfr.ParFile{&par}
	odfr.RecomputeFileNprm(pars, odf)
	for _, diagnostic := range odfr.ValidateTask(pars, odf) {
		if diagnostic.Severity == "error" {
			return nil, fmt.Errorf("%s: %s", diagnostic.Path, diagnostic.Message)
		}
	}

	var grid strings.Builder
	if req.FreqGHz > 0 {
		fmt.Fprintf(&grid, "Freq. = %.17g\n", req.FreqGHz)
	}
	grid.WriteString("Spectr:\n")
	low, high := par.B0+par.FieldI, par.B0+par.FieldF
	span := high - low
	if !finiteStarter(low) || !finiteStarter(high) || !finiteStarter(span) || span <= 0 {
		return nil, fmt.Errorf("synthesis field limits must form a finite increasing range")
	}
	var previous float64
	for i := range synthesisGridPoints {
		field := low + span*(float64(i)/(synthesisGridPoints-1))
		if i == synthesisGridPoints-1 {
			field = high
		}
		if i > 0 && field <= previous {
			return nil, fmt.Errorf("the synthesis field range is too narrow for %d grid points", synthesisGridPoints)
		}
		fmt.Fprintf(&grid, "%.17g 0.0\n", field)
		previous = field
	}
	parData, err := odfr.MarshalPar(&par)
	if err != nil {
		return nil, err
	}
	odfData, err := odfr.MarshalOdf(odf)
	if err != nil {
		return nil, err
	}
	nam := &odfr.NamFile{Path: CanonicalNam, Tasks: []odfr.NamTask{{Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par",
		Spectra: []odfr.NamSpectrum{{ParIn: "synth.par", ParOut: "res.par", SpecIn: "grid.esr", SpecOut: "synth.dat"}},
	}}}
	namData, err := odfr.MarshalNam(nam)
	if err != nil {
		return nil, err
	}
	return map[string][]byte{"synth.par": parData, "ODF.par": odfData, "grid.esr": []byte(grid.String()), CanonicalNam: namData}, nil
}

// synthesisModelCopy builds a stand-alone primary PAR with fixed parameters.
func synthesisModelCopy(par odfr.ParFile) odfr.ParFile {
	par.Path, par.Raw, par.Source = "", "", nil
	par.Sites = slices.Clone(par.Sites)
	for i := range par.Sites {
		site := &par.Sites[i]
		for _, param := range []*odfr.ParamVal{
			&site.Shift, &site.Phase, &site.Content, &site.Gib0, &site.Gib2, &site.GibX, &site.Lbg, &site.Lbl,
		} {
			param.Flag = 0
		}
		for _, tensor := range []*[3]odfr.ParamVal{
			&site.W, &site.G, &site.A, &site.MagTilt, &site.D, &site.DiffTilt, &site.Pm,
			&site.Jumps, &site.Pot1, &site.Pot2, &site.Lib1, &site.Lib2, &site.Angles,
		} {
			for j := range tensor {
				tensor[j].Flag = 0
			}
		}
		site.AddNuclei = slices.Clone(site.AddNuclei)
		for j := range site.AddNuclei {
			site.AddNuclei[j].APl.Flag = 0
			site.AddNuclei[j].APr.Flag = 0
		}
	}
	return par
}
