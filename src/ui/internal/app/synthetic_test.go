package app

import (
	"bytes"
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func TestCreateBlankWorkspacePresetMatrix(t *testing.T) {
	bin := testSerialSolver(t)
	for _, spec := range []struct {
		preset string
		spin   int
		steps  int
		g      [3]float64
		ahf    [3]float64
	}{
		{"singlet", 0, 0, [3]float64{2.006, 2.006, 2.006}, [3]float64{}},
		{"nitroxide", 2, 1000, [3]float64{2.0088, 2.0061, 2.0022}, [3]float64{6, 6, 34}},
		{"doublet", 1, 1000, [3]float64{2.006, 2.006, 2.006}, [3]float64{15, 15, 15}},
	} {
		for _, frequency := range []float64{9.4, 34, 94, 143} {
			t.Run(fmt.Sprintf("%s/%gGHz", spec.preset, frequency), func(t *testing.T) {
				app := &Service{}
				dir := t.TempDir()
				snapshot, err := app.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: spec.preset, FreqGHz: frequency})
				if err != nil {
					t.Fatal(err)
				}
				start := snapshot.Nam.Tasks[0].Spectra[0]
				if start != (odfr.NamSpectrum{ParIn: "start.par", ParOut: "res.par", SpecIn: "synth.esr", SpecOut: "res.dat"}) {
					t.Fatalf("unexpected starter NAM row: %+v", start)
				}
				par := snapshot.Tasks[0].Pars[0]
				site := par.Sites[0]
				if par.Kcontrol != 3 || par.Nfld != 1024 || par.Naver != 1 || par.KeySpExp != 1 ||
					par.KeySpCalc != 1 || par.ShiftExp != 0 || par.Rmsn != 1 || par.Iwflag != 0 ||
					site.In2 != spec.spin || site.Nstep != spec.steps || site.Basis != [5]int{20, 11, 10, 4, spec.spin} {
					t.Fatalf("unexpected starter PAR: %+v", par)
				}
				meanG := (spec.g[0] + spec.g[1] + spec.g[2]) / 3
				wantB0 := 714.4773 * frequency / meanG
				if math.Abs(par.B0-wantB0) > 1e-10 {
					t.Fatalf("B0=%g, want %g", par.B0, wantB0)
				}
				wantShiftFlag, wantGFlag := 1, 0
				if spec.preset == "nitroxide" {
					wantShiftFlag, wantGFlag = 0, 2
				}
				if site.Shift.Flag != wantShiftFlag || site.G[0].Flag != wantGFlag ||
					site.G[1].Flag != 0 || site.G[2].Flag != 0 || par.FileNprm != 3 {
					t.Fatalf("unexpected fit variables for %s: Shift=%d, G=%v, NPRM=%d",
						spec.preset, site.Shift.Flag, site.G, par.FileNprm)
				}
				for i, g := range spec.g {
					if site.G[i].Value != g || site.A[i].Value != spec.ahf[i] {
						t.Fatalf("principal magnetic value %d: %+v", i, site)
					}
					resonance := 714.4773 * frequency / g
					margin := math.Abs(site.A[i].Value) * float64(site.In2) / 2
					if resonance-margin <= par.B0+par.FieldI || resonance+margin >= par.B0+par.FieldF {
						t.Fatalf("field window omits principal resonance: %g ± %g", resonance, margin)
					}
				}
				exp, err := odfr.ReadESR(filepath.Join(dir, start.SpecIn), 0, 1)
				if err != nil {
					t.Fatal(err)
				}
				if exp.Metadata["freq_ghz"] != frequency || len(exp.Hexp) != 1024 ||
					exp.Hexp[0] != par.B0+par.FieldI || math.Abs(exp.Hexp[1023]-(par.B0+par.FieldF)) > 1e-10 {
					t.Fatal("synthetic ESR metadata, grid or window endpoints are wrong")
				}
				for i, signal := range exp.Sexp {
					if signal != 0 || (i > 0 && exp.Hexp[i] <= exp.Hexp[i-1]) {
						t.Fatalf("synthetic ESR has an invalid point at %d", i)
					}
				}
				runStarterCalc(t, bin, snapshot)
			})
		}
	}
}

func TestGenerateStarterParFromRealESR(t *testing.T) {
	bin := testSerialSolver(t)
	fixtures := os.Getenv("ODFR_UI_TEST_FIXTURES")
	if fixtures == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES to run real ESR integration")
	}
	app := &Service{}
	dir := t.TempDir()
	source, err := os.ReadFile(filepath.Join(fixtures, "py40", "hgo-040.esr"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "experiment.esr")
	if err := os.WriteFile(path, source, 0o644); err != nil {
		t.Fatal(err)
	}
	exp, err := odfr.ReadESR(path, 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := app.GenerateStarterPar(StarterParRequest{Dir: dir, Preset: "nitroxide"})
	if err != nil {
		t.Fatal(err)
	}
	par := snapshot.Tasks[0].Pars[0]
	low, high := exp.Hexp[0], exp.Hexp[len(exp.Hexp)-1]
	if par.B0 != (low+high)/2 || par.B0+par.FieldI != low || par.B0+par.FieldF != high ||
		snapshot.Nam.Tasks[0].Spectra[0].ParIn != "start.par" {
		t.Fatalf("starter PAR does not match the experimental window: %+v", par)
	}
	g := par.Sites[0].G
	wantFrequency := exp.Metadata["freq_ghz"].(float64)
	gotFrequency := par.B0 * (g[0].Value + g[1].Value + g[2].Value) / (3 * 714.4773)
	if math.Abs(gotFrequency-wantFrequency) > 1e-12 {
		t.Fatalf("frequency in PAR is %g, expected %g", gotFrequency, wantFrequency)
	}
	runStarterCalc(t, bin, snapshot)
	unchanged, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(unchanged, source) {
		t.Fatalf("experimental file changed: %v", err)
	}
}

func TestGenerateStarterParFromMultipleRealESRs(t *testing.T) {
	bin := testSerialSolver(t)
	fixtures := os.Getenv("ODFR_UI_TEST_FIXTURES")
	if fixtures == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES to run real ESR integration")
	}
	dir := t.TempDir()
	for name, source := range map[string]string{"hgo.esr": "hgo/s1.esr", "py40.esr": "py40/hgo-040.esr"} {
		raw, err := os.ReadFile(filepath.Join(fixtures, source))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), raw, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	snapshot, err := (&Service{}).GenerateStarterPar(StarterParRequest{Dir: dir, Preset: "nitroxide"})
	if err != nil {
		t.Fatal(err)
	}
	runStarterCalc(t, bin, snapshot)
}

func TestIsotropicStarterFitRecoversWidthAndShift(t *testing.T) {
	bin := testSerialSolver(t)
	for _, preset := range []string{"singlet", "doublet"} {
		t.Run(preset, func(t *testing.T) {
			app := &Service{}
			dir := t.TempDir()
			snapshot, err := app.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: preset})
			if err != nil {
				t.Fatal(err)
			}
			edit := func(snapshot *WorkspaceSnapshot, width, shift float64) *WorkspaceSnapshot {
				t.Helper()
				req := fromSnapshot(t, snapshot)
				site := &req.Tasks[0].Pars[0].Sites[0]
				for i := range site.W {
					site.W[i].Value = width
				}
				site.Shift.Value = shift
				saved, err := app.SaveWorkspace(req)
				if err != nil {
					t.Fatal(err)
				}
				return saved
			}
			const width, shift, snr = 2.0, 1.25, 50.0
			snapshot = edit(snapshot, width, shift)
			runStarterCalc(t, bin, snapshot)
			readDat := func(name string) *odfr.Spectrum {
				t.Helper()
				data, err := odfr.ReadODFRDat(filepath.Join(dir, name))
				if err != nil {
					t.Fatal(err)
				}
				return data
			}
			clean := readDat("res_start.dat")
			promoted, err := app.PromoteDatToEsr(DatToEsrRequest{
				Dir: dir, Source: "start", Mode: "new", NewFilename: "noisy.esr",
				NoiseSNR: snr, Seed: "9007199254740993", SaveTruthPar: true,
			})
			if err != nil {
				t.Fatal(err)
			}
			noisy, err := odfr.ReadESR(promoted.Filename, 0, 1)
			if err != nil {
				t.Fatal(err)
			}
			snapshot = edit(promoted.Workspace, 2.5, 0.25)
			var stageDir string
			var history []byte
			var historyErr error
			runStarterMode(t, bin, snapshot, runner.ModeFit, func(event runner.Event) {
				if event.Kind == "started" {
					stageDir = event.SourceDir
				}
				if event.Kind == "published" {
					// Inspect the completed solver history before staging cleanup.
					history, historyErr = os.ReadFile(filepath.Join(stageDir, "history"))
				}
			})
			if historyErr != nil || len(history) == 0 {
				t.Fatalf("staged fit history unavailable: %v", historyErr)
			}
			start := readDat("res_start.dat")
			finish := readDat("res.dat")
			fitted, err := odfr.ReadPar(filepath.Join(dir, "res.par"))
			if err != nil {
				t.Fatal(err)
			}
			site := fitted.Sites[0]
			if math.Abs(site.W[0].Value-width) > 0.06 || math.Abs(site.Shift.Value-shift) > 0.03 {
				t.Fatalf("fit did not recover truth W=%g and Shift=%g: %+v", width, shift, site)
			}
			for _, g := range site.G {
				if g.Flag != 0 || math.Abs(g.Value-2.006) > 1e-12 {
					t.Fatalf("calibration g changed during an isotropic fit: %+v", site.G)
				}
			}
			if !slices.Equal(noisy.Hexp, clean.Hmod) || !slices.Equal(finish.Hmod, clean.Hmod) {
				t.Fatal("truth, noisy experiment and fit do not share the field grid")
			}
			var noiseSS, errorSS float64
			for i, truth := range clean.SmodTotal {
				epsilon := noisy.Sexp[i] - truth
				delta := finish.SmodTotal[i] - truth
				noiseSS += epsilon * epsilon
				errorSS += delta * delta
			}
			startLoss := start.Metadata["sse_unw"].(float64)
			finishLoss := finish.Metadata["sse_unw"].(float64)
			ratio := math.Sqrt(finishLoss / noiseSS)
			if finishLoss >= startLoss*0.1 || ratio < 0.9 || ratio > 1.1 ||
				errorSS > noiseSS/16 || bytes.Contains(history, []byte("Singular convergence")) {
				t.Fatalf("fit did not reach the noise floor: start=%g finish=%g realized noise SSE=%g truth SSE=%g",
					startLoss, finishLoss, noiseSS, errorSS)
			}
			t.Logf("%s recovered W=%.8g and Shift=%.8g G, SSE %.8g → %.8g, residual/noise RMS %.6f",
				preset, site.W[0].Value, site.Shift.Value, startLoss, finishLoss, ratio)
		})
	}
}

func testSerialSolver(t *testing.T) string {
	t.Helper()
	root := os.Getenv("ODFR_UI_TEST_SOLVERS")
	if root == "" {
		t.Skip("set ODFR_UI_TEST_SOLVERS to run the serial solver")
	}
	bin, err := filepath.Abs(filepath.Join(root, "ODFR5_serial"))
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Separator == '\\' {
		bin += ".exe"
	}
	return bin
}

func runStarterCalc(t *testing.T, bin string, snapshot *WorkspaceSnapshot) {
	t.Helper()
	result := runStarterMode(t, bin, snapshot, runner.ModeCalc)
	spectra := snapshot.Nam.Tasks[0].Spectra
	for i, spec := range spectra {
		startPath := workspace.StartPath(spec, spec, "", len(spectra) > 1)
		spectrum, err := odfr.ReadODFRDat(filepath.Join(snapshot.Dir, startPath))
		if err != nil {
			t.Fatal(err)
		}
		if len(spectrum.Hmod) != 1024 || len(spectrum.SmodTotal) != 1024 || !slices.IsSorted(spectrum.Hmod) {
			t.Fatalf("unexpected model grid: %d fields, %d amplitudes", len(spectrum.Hmod), len(spectrum.SmodTotal))
		}
		par := snapshot.Tasks[0].Pars[i]
		if math.Abs(spectrum.Hmod[0]-par.B0-par.FieldI) > 0.003 || math.Abs(spectrum.Hmod[1023]-par.B0-par.FieldF) > 0.003 {
			t.Fatalf("Fortran changed the model window %g–%g G", spectrum.Hmod[0], spectrum.Hmod[1023])
		}
		var peak float64
		for i, signal := range spectrum.SmodTotal {
			if math.IsNaN(signal) || math.IsInf(signal, 0) || math.IsNaN(spectrum.Hmod[i]) || math.IsInf(spectrum.Hmod[i], 0) {
				t.Fatalf("nonfinite model point %d", i)
			}
			peak = max(peak, math.Abs(signal))
		}
		if peak == 0 {
			t.Fatal("real ModeCalc returned an identically zero model")
		}
		t.Logf("%s ModeCalc exit %d: %d points, %.4f–%.4f G, max |model| %.8g, SSE_UNW %v",
			spec.SpecIn, result.ExitCode, len(spectrum.Hmod), spectrum.Hmod[0], spectrum.Hmod[len(spectrum.Hmod)-1], peak,
			spectrum.Metadata["sse_unw"])
	}
}

func runStarterMode(t *testing.T, bin string, snapshot *WorkspaceSnapshot, mode string, observers ...func(runner.Event)) runner.Result {
	t.Helper()
	if err := validateForRun(snapshot); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	var manager runner.Manager
	var lines []string
	result, err := manager.Run(ctx, runner.Request{
		Dir: snapshot.Dir, NamPath: snapshot.Nam.Path, Bin: bin, Mode: mode,
	}, func(event runner.Event) {
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		}
		for _, observe := range observers {
			observe(event)
		}
	})
	if err != nil || result.Status != "complete" || result.ExitCode != 0 {
		t.Fatalf("real %s: %+v, %v\n%s", mode, result, err, strings.Join(lines, "\n"))
	}
	return result
}
