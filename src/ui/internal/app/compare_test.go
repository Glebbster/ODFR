package app

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func TestCompareRunsMeasuredFixtures(t *testing.T) {
	fixtures := os.Getenv("ODFR_UI_TEST_FIXTURES")
	solvers := os.Getenv("ODFR_UI_TEST_SOLVERS")
	if fixtures == "" || solvers == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES and ODFR_UI_TEST_SOLVERS to compare real curves")
	}
	solver := filepath.Join(solvers, "ODFR5_serial")
	if runtime.GOOS == "windows" {
		solver += ".exe"
	}
	for _, tt := range []struct {
		fixture               string
		spectra, sites        int
		startPath, finishPath string
	}{
		{"py40", 1, 4, "trial_start.dat", "res.dat"},
		{"lc-fl", 14, 2, "outputs/trial/000_start.dat", "outputs/000.dat"},
	} {
		t.Run(tt.fixture, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("ODFR_UI_CACHE", t.TempDir())
			if err := copySet(filepath.Join(fixtures, tt.fixture), dir); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			run := func(mode, label string) {
				t.Helper()
				var manager runner.Manager
				result, err := manager.Run(ctx, runner.Request{Dir: dir, Bin: solver, Mode: mode, Label: label}, nil)
				if err != nil || result.Status != "complete" {
					t.Fatalf("%s run for %s: %+v, %v", mode, tt.fixture, result, err)
				}
			}
			if tt.spectra > 1 {
				// Kcontrol=2 publishes finish models with the calculated starts.
				// Replay only the saved start DAT files under a separate label.
				run(runner.ModeCalc, "calculated")
				replaySeriesStart(t, dir)
				run(runner.ModeNative, "")
			} else {
				run(runner.ModeCalc, "trial")
			}

			svc := &Service{}
			req := CompareRunsRequest{Dir: dir, LabelA: "trial"}
			got, err := svc.CompareRuns(req)
			if err != nil {
				t.Fatal(err)
			}
			if got.LabelA != "trial" || got.LabelB != "" {
				t.Fatalf("comparison returned wrong labels: %q, %q", got.LabelA, got.LabelB)
			}
			if got.HasDistinctSpectrumLoss != (tt.spectra > 1) {
				t.Fatalf("hasDistinctSpectrumLoss = %v for %d spectra", got.HasDistinctSpectrumLoss, tt.spectra)
			}
			globalA, spectrumA := checkComparisonLoss(t, dir, tt.startPath, got.SSEWA, got.SSEWSpA, got.SSEUnwA)
			globalB, spectrumB := checkComparisonLoss(t, dir, tt.finishPath, got.SSEWB, got.SSEWSpB, got.SSEUnwB)
			checkComparisonValue(t, "global delta", got.DeltaSSEW, globalB-globalA)
			checkComparisonValue(t, "spectrum delta", got.DeltaSSEWSp, spectrumB-spectrumA)
			if tt.spectra > 1 && globalA == spectrumA {
				t.Fatalf("LC-FL global and first-spectrum losses both equal %.12g", globalA)
			}

			snapshot, err := svc.OpenWorkspace(dir, "")
			if err != nil {
				t.Fatal(err)
			}
			task := snapshot.Tasks[0]
			if len(task.Pars) != tt.spectra {
				t.Fatalf("fixture has %d spectra, want %d", len(task.Pars), tt.spectra)
			}
			nprmA := len(odfr.ActiveVariables(task.Pars, task.Odf))
			nprmAtB, err := svc.LoadRunResult(dir, "", "", 0)
			if err != nil {
				t.Fatal(err)
			}
			nprmB := len(nprmAtB.Variables)
			if got.NprmA == nil || *got.NprmA != nprmA || got.NprmB == nil || *got.NprmB != nprmB ||
				got.DeltaNprm == nil || *got.DeltaNprm != nprmB-nprmA {
				t.Fatalf("wanted full task NPRM values %d and %d, comparison returned %+v", nprmA, nprmB, got)
			}
			if got.NprmSourceA != "current_inputs" || got.NprmSourceB != "result" {
				t.Fatalf("NPRM sources = %q and %q, want current inputs and archived result",
					got.NprmSourceA, got.NprmSourceB)
			}
			if tt.spectra > 1 && (nprmA == task.Pars[0].FileNprm || nprmB == nprmAtB.ResultPars[0].FileNprm) {
				t.Fatalf("LC-FL fixture no longer distinguishes the full NPRM (%d, %d) from first-PAR NPRM", nprmA, nprmB)
			}
			t.Logf("%d spectra, global SSE_W %.12g, first SSE_W_SP %.12g, NPRM %d/%d",
				tt.spectra, globalA, spectrumA, nprmA, nprmB)

			if len(got.Fractions) != tt.sites {
				t.Fatalf("comparison returned %d component shares, want %d", len(got.Fractions), tt.sites)
			}
			startOnlyReq := req
			startOnlyReq.LabelB = "trial"
			startOnly, err := svc.CompareRuns(startOnlyReq)
			if err != nil {
				t.Fatal(err)
			}
			if startOnly.HasParComparison || startOnly.SiteCount != tt.sites || len(startOnly.Fractions) != tt.sites {
				t.Fatalf("comparing starts without result PARs lost the site count: %+v", startOnly)
			}
			viewA, err := svc.LoadSpectrumView(SpectrumViewRequest{Dir: dir, Label: "trial"})
			if err != nil {
				t.Fatal(err)
			}
			viewB, err := svc.LoadSpectrumView(SpectrumViewRequest{Dir: dir})
			if err != nil {
				t.Fatal(err)
			}
			a, b := make([]float64, tt.sites), make([]float64, tt.sites)
			for i, row := range got.Fractions {
				if row.Site != i+1 || row.A == nil || row.B == nil {
					t.Fatalf("missing fraction at site %d: %+v", i+1, row)
				}
				a[i], b[i] = *row.A, *row.B
				checkComparisonValue(t, "fraction delta", row.Delta, b[i]-a[i])
			}
			checkFractions(t, a, viewA.StartFractions)
			checkFractions(t, b, viewB.FinishFractions)
			t.Run("typescript", func(t *testing.T) {
				checkTypeScriptFractions(t, []spinFractionCase{
					{Spectrum: viewA.Start, SiteCount: &tt.sites, got: a},
					{Spectrum: viewB.Finish, SiteCount: &tt.sites, got: b},
				})
			})

			if tt.spectra > 1 {
				req.Spectrum = 1
				other, err := svc.CompareRuns(req)
				if err != nil {
					t.Fatal(err)
				}
				_, spectrum := checkComparisonLoss(t, dir, "outputs/trial/010_start.dat", other.SSEWA, other.SSEWSpA, other.SSEUnwA)
				checkComparisonValue(t, "unchanged task-wide loss", other.SSEWA, globalA)
				if spectrum == spectrumA {
					t.Fatalf("LC-FL first and second spectra have identical loss %.12g", spectrum)
				}
			}
		})
	}
}

func replaySeriesStart(t *testing.T, dir string) {
	t.Helper()
	source, target := filepath.Join(dir, "outputs", "calculated"), filepath.Join(dir, "outputs", "trial")
	entries, err := os.ReadDir(source)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(target, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, file := range entries {
		if !strings.HasSuffix(file.Name(), "_start.dat") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(source, file.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(target, file.Name()), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func checkComparisonLoss(t *testing.T, dir, path string, global, spectrum, unweighted *float64) (float64, float64) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(path)))
	if err != nil {
		t.Fatal(err)
	}
	// Match the raw Fortran header independently of the production DAT parser.
	read := func(key string) float64 {
		t.Helper()
		field := regexp.MustCompile("\\b" + key + `[ \t]*=[ \t]*([^ \t\r\n]+)`).FindSubmatch(raw)
		if len(field) == 0 {
			t.Fatalf("%s has no %s", path, key)
		}
		value, err := strconv.ParseFloat(string(field[1]), 64)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	wantGlobal, wantSpectrum := read("SSE_W"), read("SSE_W_SP")
	checkComparisonValue(t, "global loss from "+path, global, wantGlobal)
	checkComparisonValue(t, "spectrum loss from "+path, spectrum, wantSpectrum)
	checkComparisonValue(t, "unweighted loss from "+path, unweighted, read("SSE_UNW"))
	return wantGlobal, wantSpectrum
}

func checkComparisonValue(t *testing.T, name string, got *float64, want float64) {
	t.Helper()
	if got == nil {
		t.Fatalf("%s was missing, want %.12g", name, want)
	}
	if *got != want {
		t.Errorf("%s = %.12g, want %.12g", name, *got, want)
	}
}

func TestCompareRunsPartialArchive(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	write := func(relative, contents string) {
		t.Helper()
		path := filepath.Join(dir, filepath.FromSlash(relative))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(workspace.CanonicalNam, "1\n'input.odf','outputs/result.odf',2\n"+
		"'input.par','outputs/first.par','input.esr','outputs/first.dat',0\n"+
		"'input.par','outputs/second.par','input.esr','outputs/second.dat',0\nend\n")
	modelPar := &odfr.ParFile{Nfld: 2, Naver: 1, KeySpExp: 1, Sites: []odfr.SiteParams{{Nort: 1}}}
	par, err := odfr.MarshalPar(modelPar)
	if err != nil {
		t.Fatal(err)
	}
	write("input.par", string(par))
	write("input.esr", "Spectr:\n3300 1\n3301 2\n")
	const model = "Hexp, Sexp, Hmod, Smod\n3300 1 3300 1\n3301 2 3301 2\n"
	write("outputs/alpha/first_start.dat", "C SSE_W= 30 SSE_UNW= 3\n"+model)
	write("outputs/alpha/first.dat", "C SSE_W= 20 SSE_UNW= 2\n"+model)
	write("outputs/alpha/second_start.dat", "C Spectrum= 2 SSE_W_SP= 7\n"+model)
	write("outputs/beta/first.par", string(par))
	write("outputs/beta/second.par", string(par))
	write("outputs/beta/second.dat", "C SSE_W= 10 SSE_UNW= 1\n"+model)

	svc := &Service{}
	req := CompareRunsRequest{Dir: dir, Spectrum: 1, LabelA: "alpha", LabelB: "beta"}
	check := func() *RunComparison {
		t.Helper()
		got, err := svc.CompareRuns(req)
		if err != nil {
			t.Fatal(err)
		}
		checkComparisonValue(t, "alpha start task loss", got.SSEWA, 30)
		checkComparisonValue(t, "alpha start spectrum loss", got.SSEWSpA, 7)
		checkComparisonValue(t, "beta finish loss", got.SSEWB, 10)
		if got.SSEUnwA != nil || got.DeltaSSEUnw != nil {
			t.Fatalf("comparison promoted finish SSE_UNW onto the selected start: %+v", got)
		}
		return got
	}
	assertIssue := func(issues []string, want string) {
		t.Helper()
		if !slices.ContainsFunc(issues, func(issue string) bool { return strings.Contains(issue, want) }) {
			t.Fatalf("issues %q did not include %q", issues, want)
		}
	}
	got := check()
	assertIssue(got.IssuesA, "finish model curve unavailable for spectrum 2")
	if len(got.IssuesB) != 0 {
		t.Fatalf("unexpected beta issues: %q", got.IssuesB)
	}
	write("outputs/alpha/first.par", "malformed PAR")
	write("outputs/alpha/second.dat", "malformed DAT")
	got = check()
	assertIssue(got.IssuesA, "first.par")
	assertIssue(got.IssuesA, "second.dat")
	assertIssue(got.IssuesA, "result PAR unavailable for spectrum 2")
	assertIssue(got.IssuesA, "finish model curve unavailable for spectrum 2")

	modelPar.Sites[0].Shift.Value = 3
	archivedFinish, err := odfr.MarshalPar(modelPar)
	if err != nil {
		t.Fatal(err)
	}
	write("outputs/alpha/second.par", string(archivedFinish))
	got = check()
	if got.HasParComparison || len(got.ParamDiffs) != 0 || got.SiteCount != 1 {
		t.Fatalf("selected start used archived finish parameters: %+v", got)
	}

	req.LabelB = "missing"
	if got, err := svc.CompareRuns(req); err == nil || got != nil ||
		!strings.Contains(err.Error(), `run "missing": no saved start or finish model curve for task 1 spectrum 2`) {
		t.Fatalf("absent run returned %+v, %v", got, err)
	}
	req.LabelB = "experiment-only"
	write("outputs/experiment-only/second.dat", "Hexp, Sexp, Hmod, Smod\n3300 1\n3301 2\n")
	if got, err := svc.CompareRuns(req); err == nil || got != nil ||
		!strings.Contains(err.Error(), `no saved start or finish model curve`) {
		t.Fatalf("experimental-only DAT returned %+v, %v", got, err)
	}
}

func TestCompareRunResultsDoesNotPromoteSpectrumLoss(t *testing.T) {
	angular, start, finish, cpuA, cpuB := 4.0, 30.0, 20.0, 100.0, 120.0
	a := comparisonRun{result: &workspace.RunResultSnapshot{Summary: workspace.RunSummary{
		Label: "a", StartSSEW: &start, FinishSSEW: &finish, CpuSeconds: &cpuA,
	}}, curve: &odfr.Spectrum{Metadata: map[string]any{"sse_w_sp": angular}}, useFinish: true}
	b := comparisonRun{result: &workspace.RunResultSnapshot{Summary: workspace.RunSummary{
		Label: "b", StartSSEW: &start, CpuSeconds: &cpuB,
	}}, curve: a.curve, useFinish: true}
	got := compareRunResults(a, b)
	checkComparisonValue(t, "summary global loss", got.SSEWA, finish)
	checkComparisonValue(t, "elapsed CPU B-A", got.DeltaCpu, cpuB-cpuA)
	if !got.HasDistinctSpectrumLoss || got.SSEWB != nil || got.DeltaSSEW != nil {
		t.Fatalf("a spectrum loss or aggregate start loss was used as a global finish loss: %+v", got)
	}
	checkComparisonValue(t, "spectrum loss B", got.SSEWSpB, angular)
	checkComparisonValue(t, "spectrum loss delta", got.DeltaSSEWSp, 0)
}

func TestDiffRunParametersCoversSiteFieldsAndOdfOrders(t *testing.T) {
	value := odfr.ParamVal{Value: 1}
	xyz := [3]odfr.ParamVal{value, value, value}
	left := &odfr.ParFile{Sites: []odfr.SiteParams{{AddNuclei: []odfr.AddNucleus{{}}}}}
	right := &odfr.ParFile{Sites: []odfr.SiteParams{{
		Shift: value, Phase: value, Content: value, Gib0: value, Gib2: value, GibX: value, Lbg: value,
		W: xyz, Lbl: value, G: xyz, A: xyz, D: xyz, MagTilt: xyz, DiffTilt: xyz, Pot1: xyz, Pot2: xyz,
		Angles: xyz, Pm: xyz, Jumps: xyz, Lib1: xyz, Lib2: xyz, AddNuclei: []odfr.AddNucleus{{APl: value, APr: value}},
	}}}
	odfA := &odfr.OdfFile{OdfType: 3, Control: 3, Sites: []odfr.OdfSite{{Rows: []odfr.OdfRow{
		{Rank: 2, Coefficients: []odfr.ParamVal{{Value: 1}, {Value: 2}}},
		{Rank: 4, Coefficients: []odfr.ParamVal{{}, {}, {Value: 3}}},
	}}}}
	odfB := &odfr.OdfFile{OdfType: 3, Sites: []odfr.OdfSite{{Rows: []odfr.OdfRow{
		{Rank: 2, Coefficients: []odfr.ParamVal{{Value: 1 + 1e-13}, {Value: -1}, {Value: 2}}},
	}}}}
	diffs := diffRunParameters(left, right, odfA, odfB)
	const parFields = 49
	if len(diffs) != parFields+2 {
		t.Fatalf("diffs = %v, want %d PAR and 2 ODF changes", diffs, parFields)
	}
	keys := make(map[string]bool)
	for _, diff := range diffs[:parFields] {
		if diff.Source != "par" || diff.Site != 1 || diff.Delta != 1 || keys[diff.Key] {
			t.Errorf("incorrect or duplicate PAR difference: %+v", diff)
		}
		keys[diff.Key] = true
	}
	for _, key := range []string{"site.0.addNuclei.0.aPar", "site.0.addNuclei.0.aPerp", "site.0.magTilt.2", "site.0.lib2.2"} {
		if !keys[key] {
			t.Errorf("missing PAR difference %s", key)
		}
	}
	want := []ParamDiff{
		{Key: "odf.site.0.rank.2.m.1", Label: "C(2, 1)", Site: 1, Source: "odf", B: -1, Delta: -1},
		{Key: "odf.site.0.rank.4.m.4", Label: "C(4, 4)", Site: 1, Source: "odf", A: 3, Delta: -3},
	}
	for i, diff := range diffs[parFields:] {
		if diff != want[i] {
			t.Errorf("ODF difference = %+v, want %+v", diff, want[i])
		}
	}
	if valuesDiffer(1e9, 1e9+0.0001) || !valuesDiffer(1e9, 1e9+0.01) || valuesDiffer(0, math.SmallestNonzeroFloat64) {
		t.Fatal("parameter tolerance does not match the scaled TypeScript 1e-12 threshold")
	}
}
