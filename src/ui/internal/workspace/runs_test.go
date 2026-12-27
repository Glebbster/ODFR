package workspace

import (
	"bytes"
	"crypto/sha256"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestRunListUsesTaskLossOnceAndIncludesUnlabeledRun(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	nam := &odfr.NamFile{Path: "namODFR.nam", Tasks: []odfr.NamTask{
		{OdfOut: "result-odf.par", Spectra: []odfr.NamSpectrum{
			{ParIn: "one.par", ParOut: "one-final.par", SpecOut: "one.dat"},
			{ParIn: "two.par", ParOut: "two-final.par", SpecOut: "two.dat"},
		}},
		{OdfOut: "third-odf.par", Spectra: []odfr.NamSpectrum{
			{ParIn: "three.par", ParOut: "three-final.par", SpecOut: "three.dat"},
		}},
	}}
	write := func(name, text string) { makeFile(t, dir, name, text) }
	write("one_start.dat", "C SSE_W= 12.0 SSE_UNW= 30.0\n   Hexp , Sexp , Hmod , Smod\n")
	write("one.dat", "C SSE_W= 2.0D+00 SSE_UNW= 3.0\n   Hexp , Sexp , Hmod , Smod\n")
	write("two.dat", "C SSE_W= 2.0 SSE_UNW= 3.0\n   Hexp , Sexp , Hmod , Smod\n")
	write("метка_one_res.dat", "C SSE_W= 0.0 SSE_UNW= 4.0\n")
	write("other_three_res.dat", "C SSE_W= 5.0 SSE_UNW= 6.0\n")

	runs, err := ListRuns(dir, nam, 0)
	if err != nil {
		t.Fatal(err)
	}
	byLabel := map[string]RunSummary{}
	for _, sample := range runs {
		byLabel[sample.Label] = sample
	}
	if len(byLabel) != 2 || byLabel["other"].HasFinish {
		t.Fatalf("unexpected runs for first task: %+v", runs)
	}
	run := byLabel[""]
	if !run.HasStart || !run.HasFinish || run.HasResultPar || run.HasResultOdf ||
		run.StartSSEW == nil || *run.StartSSEW != 12 || run.FinishSSEW == nil || *run.FinishSSEW != 2 ||
		run.DeltaSSEW == nil || *run.DeltaSSEW != -10 || run.ModifiedAt == "" {
		t.Fatalf("unexpected unlabeled run: %+v", run)
	}
	if zero := byLabel["метка"].FinishSSEW; zero == nil || *zero != 0 {
		t.Fatalf("valid zero loss was discarded: %v", zero)
	}
}

func TestLegacyRunCovarianceAndStaleCache(t *testing.T) {
	dir, nam := copiedPy40(t)
	results, err := ListRuns(dir, nam, 0)
	if err != nil || len(results) != 1 || results[0].Label != "" || !results[0].HasCovariance ||
		results[0].CpuSeconds == nil || *results[0].CpuSeconds != 29.078125 {
		t.Fatalf("legacy ListRuns: %+v, %v", results, err)
	}
	snapshot, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || snapshot.Covariance == nil || len(snapshot.Covariance.Sigmas) != 18 ||
		len(snapshot.Variables) != 18 || len(snapshot.ResultPars) != 1 || len(snapshot.ResultPars[0].Sites) != 4 ||
		snapshot.ResultOdf == nil || len(snapshot.Covariance.StrongCorrelations) == 0 {
		t.Fatalf("legacy LoadRunResult: %+v, %v", snapshot, err)
	}
	if got := snapshot.Covariance.Sigmas[0]; got != 0.3023 {
		t.Fatalf("first covariance sigma = %g", got)
	}
	loss := snapshot.Summary.FinishSSEW
	if loss == nil || *loss != 13.674177 {
		t.Fatalf("finish loss = %v", loss)
	}
	legacyData, err := os.ReadFile(filepath.Join(dir, "history"))
	if err != nil {
		t.Fatal(err)
	}
	runData := bytes.ReplaceAll(legacyData, []byte("res.dat"), []byte("different.dat"))
	if err := os.WriteFile(filepath.Join(dir, "history"), runData, 0o644); err != nil {
		t.Fatal(err)
	}
	wrongHistory, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || wrongHistory.Covariance != nil {
		t.Fatalf("borrowed covariance from another path: %+v, %v", wrongHistory, err)
	}
	if err := os.WriteFile(filepath.Join(dir, "history"), legacyData, 0o644); err != nil {
		t.Fatal(err)
	}
	point := LossPoint{Iter: 2, SSEW: 14}
	if err := StoreFitMetadata(dir, nam, nam, nam, "", legacyData, map[int][]LossPoint{1: {point}}, nil); err != nil {
		t.Fatal(err)
	}
	start := filepath.Join(dir, "res_start.dat")
	if err := os.WriteFile(start, []byte("C SSE_W= 15.0 SSE_UNW= 30.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cached, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || cached.Covariance == nil || len(cached.LossHistory) != 1 || cached.LossHistory[0].SSEW != 14 {
		t.Fatalf("cache invalidated by start-only recalculation: %+v, %v", cached, err)
	}
	outPath := Resolve(dir, nam.Tasks[0].Spectra[0].SpecOut)
	resultData, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(outPath, append(resultData, '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
	changed, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || changed.Covariance != nil || len(changed.LossHistory) != 0 {
		t.Fatalf("changed result reused cache or history by coincidental loss: %+v, %v", changed, err)
	}
}

func TestResultKeyCovZeroDoesNotBorrowCovariance(t *testing.T) {
	dir, nam := copiedPy40(t)
	path := Resolve(dir, nam.Tasks[0].Spectra[0].ParOut)
	par, err := odfr.ReadPar(path)
	if err != nil {
		t.Fatal(err)
	}
	par.KeyCov = 0
	contents, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, contents, 0o644); err != nil {
		t.Fatal(err)
	}
	result, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || result.Covariance != nil || result.Summary.HasCovariance || result.Summary.CpuSeconds == nil {
		t.Fatalf("KeyCov=0 showed covariance or lost unrelated timing: %+v, %v", result, err)
	}
}

func TestPublishedFitMetadataRejectsExternalReplacement(t *testing.T) {
	dir, nam := copiedPy40(t)
	task := nam.Tasks[0]
	initial, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || initial.Covariance == nil {
		t.Fatalf("fixture should have a matching legacy covariance report: %+v, %v", initial, err)
	}
	spec := task.Spectra[0]
	installed := make(map[string][sha256.Size]byte)
	for _, path := range []string{task.OdfOut, spec.ParOut, spec.SpecOut} {
		data, err := os.ReadFile(Resolve(dir, path))
		if err != nil {
			t.Fatal(err)
		}
		installed[path] = sha256.Sum256(data)
	}
	history, err := os.ReadFile(filepath.Join(dir, "history"))
	if err != nil {
		t.Fatal(err)
	}
	path := Resolve(dir, spec.SpecOut)
	original, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	losses := map[int][]LossPoint{1: {{Iter: 2, SSEW: 14}}}
	frames := map[int][]LiveFrame{1: {{Iteration: 2, Spectra: []LiveCurve{{Hmod: []float64{3300}, SmodTotal: []float64{0.25}}}}}}
	store := func() error {
		return StorePublishedFitMetadata(dir, nam, nam, nam, "", history, losses, frames, installed)
	}
	// An edit to the DAT bytes can preserve the loss exactly. The stale
	// legacy history must not be used, even without an earlier fit cache.
	if err := os.WriteFile(path, append(bytes.Clone(original), '\n'), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := store(); err == nil {
		t.Fatal("externally replaced result was accepted for caching")
	}
	changed, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || changed.Summary.FinishSSEW == nil || *changed.Summary.FinishSSEW != *initial.Summary.FinishSSEW ||
		changed.Covariance != nil || changed.Summary.CpuSeconds != nil || len(changed.LossHistory) != 0 ||
		len(LoadLiveFrames(dir, nam, task, "", 0, 0)) != 0 {
		t.Fatalf("externally replaced result inherited diagnostics: %+v, %v", changed, err)
	}

	if err := os.WriteFile(path, original, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := store(); err != nil {
		t.Fatal(err)
	}
	untouched, err := LoadRunResult(dir, nam, "", 0)
	if err != nil || untouched.Covariance == nil || untouched.Summary.CpuSeconds == nil || len(untouched.LossHistory) != 1 ||
		len(LoadLiveFrames(dir, nam, task, "", 0, 0)) != 1 {
		t.Fatalf("verified output did not retain diagnostics: %+v, %v", untouched, err)
	}
}

func copiedPy40(t *testing.T) (string, *odfr.NamFile) {
	t.Helper()
	fixtures := os.Getenv("ODFR_UI_TEST_FIXTURES")
	if fixtures == "" {
		fixtures = os.Getenv("ODFR_UI_FIXTURES")
	}
	if fixtures == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES to exercise archived results")
	}
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	entries, err := os.ReadDir(filepath.Join(fixtures, "py40"))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			data, err := os.ReadFile(filepath.Join(fixtures, "py40", entry.Name()))
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, entry.Name()), data, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	nam, err := odfr.ReadNam(filepath.Join(dir, "namODFR.nam"))
	if err != nil {
		t.Fatal(err)
	}
	return dir, nam
}

func TestRunSummaryRequiresMatchingHistoryForNL2Status(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	nam := &odfr.NamFile{Path: "namODFR.nam", Tasks: []odfr.NamTask{
		{OdfIn: "ODF.par", OdfOut: "done.odf", Spectra: []odfr.NamSpectrum{
			{ParIn: "start.par", ParOut: "end.par", SpecIn: "s1.esr", SpecOut: "test.dat"},
		}},
	}}
	const header = "ODFR5, s1.esr, start.par, ODF.par\n"
	const loss = "\nC SSE_W= 1.0 SSE_UNW= 2.0\n   Hexp , Sexp , Hmod , Smod\n"
	const journal = " ODFR5 version 5.2.0\n Simulation   1:\n ODF.par done.odf\n files : start.par end.par s1.esr test.dat\n False convergence.\n Final loss reporting:\n SSE_W= 1.0 SSE_UNW= 2.0\n N_TOTAL= 1024 NPRM= 2 DOF= 1022\n CPU time: 0.1\n"
	const nl2 = "NL2SNO mode (see history for solver status)"
	for _, tc := range []struct{ line, history, mode, status string }{
		{"Forward calculation (no fit)", journal, "forward", ""},
		{"MINPACK returned: X vector convergence", journal, "minpack", "X vector convergence"},
		{"MINPACK returned: Does not complete", journal, "", ""},
		{nl2, "", "nl2sno", ""},
		{nl2, strings.Replace(journal, "test.dat", "other.dat", 1), "nl2sno", ""},
		{nl2, strings.Replace(journal, "SSE_UNW= 2", "SSE_UNW= 3", 1), "nl2sno", ""},
		{nl2, journal, "nl2sno", "False convergence."},
		{nl2, strings.Replace(journal, "False convergence.", "J could not be computed.", 1), "nl2sno", "J could not be computed."},
	} {
		makeFile(t, dir, "test.dat", header+tc.line+loss)
		makeFile(t, dir, "history", tc.history)
		list, err := ListRuns(dir, nam, 0)
		if err != nil || len(list) != 1 || list[0].SolverMode != tc.mode || list[0].SolverStatus != tc.status {
			t.Fatalf("want %q %q, got %+v, %v", tc.mode, tc.status, list, err)
		}
	}
}
