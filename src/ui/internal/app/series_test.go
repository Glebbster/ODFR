package app

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func TestLoadLCFLSeriesGolden(t *testing.T) {
	root := os.Getenv("ODFR_GOLDEN_DIR")
	if root == "" {
		t.Skip("set ODFR_GOLDEN_DIR to open the solved LC FL reference")
	}
	dir := filepath.Join(root, "test-runs", "reference-lc-fl")
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	view, err := (&Service{}).LoadSeriesView(dir, "", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	angles := []int{0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 125, 145, 165, 180}
	if len(view.Spectra) != len(angles) || len(view.Issues) != 0 {
		t.Fatalf("loaded %d spectra, want 14; issues: %v", len(view.Spectra), view.Issues)
	}
	var sumW, sumUnw float64
	for i, spectrum := range view.Spectra {
		base := fmt.Sprintf("%03d", angles[i])
		wantPsi := float64(angles[i]) - 5.329084218371
		if spectrum.Index != i || spectrum.ParIn != "params/"+base+".par" || spectrum.SpecIn != "data/"+base+".esr" ||
			spectrum.Psi == nil || math.Abs(*spectrum.Psi-wantPsi) > 1e-10 {
			t.Errorf("spectrum %d did not use the correct NAM row and PAR angle (%g): %+v", i, wantPsi, spectrum.Psi)
		}
		if len(spectrum.Issues) > 0 || spectrum.Exp == nil || len(spectrum.Exp.Hexp) == 0 ||
			len(spectrum.Exp.Hexp) != len(spectrum.Exp.Sexp) || spectrum.Finish == nil ||
			len(spectrum.Finish.Hmod) != 1024 || len(spectrum.Finish.SmodTotal) != 1024 {
			t.Fatalf("spectrum %d: missing or malformed real curves; issues: %v", i, spectrum.Issues)
		}
		if spectrum.Start != nil || spectrum.DeltaSSEW != nil {
			t.Errorf("spectrum %d: found a start in a direct-result reference", i)
		}
		if spectrum.SSEW == nil || spectrum.SSEUnw == nil {
			t.Fatalf("spectrum %d: missing angular loss", i)
		}
		sumW += *spectrum.SSEW
		sumUnw += *spectrum.SSEUnw
	}
	if got := *view.Spectra[0].SSEW; got != 0.0044726131 {
		t.Errorf("first spectrum SSE_W = %.10g, want %.10g", got, 0.0044726131)
	}
	if got := *view.Spectra[13].SSEW; got != 0.0064070237 {
		t.Errorf("last spectrum SSE_W = %.10g, want %.10g", got, 0.0064070237)
	}
	if math.Abs(sumW-0.046309977) > 1e-8 || math.Abs(sumUnw-0.0084459445) > 1e-8 {
		t.Fatalf("sum of angular losses differs from the solver task totals: weighted %.10g, unweighted %.10g", sumW, sumUnw)
	}
}

func TestLoadSeriesUsesNamedResultsAndDoesNotRepeatLegacyGlobalLoss(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	write := func(relative string, data []byte) {
		t.Helper()
		path := workspace.Resolve(dir, relative)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	par, err := odfr.MarshalPar(&odfr.ParFile{Nfld: 2, KeySpExp: 1, Sites: []odfr.SiteParams{{Nort: 1}}})
	if err != nil {
		t.Fatal(err)
	}
	write("input.par", par)
	write("sample.esr", []byte("Spectr:\n3300 1\n3301 2\n"))
	nam := &odfr.NamFile{Tasks: []odfr.NamTask{
		{Spectra: []odfr.NamSpectrum{
			{ParIn: "input.par", SpecIn: "sample.esr", SpecOut: "results/first.dat"},
			{ParIn: "input.par", SpecIn: "sample.esr", SpecOut: "results/second.dat"},
			{ParIn: "input.par", SpecIn: "sample.esr", SpecOut: "results/legacy.dat"},
		}},
		{Spectra: []odfr.NamSpectrum{{ParIn: "input.par", SpecIn: "sample.esr", SpecOut: "results/single.dat"}}},
	}}
	raw, err := odfr.MarshalNam(nam)
	if err != nil {
		t.Fatal(err)
	}
	write(workspace.CanonicalNam, raw)
	dat := func(angular string) []byte {
		return []byte("ODFR5\nC SSE_W= 90.0 SSE_UNW= 12.0\n" + angular +
			"Hexp , Sexp , Hmod , Smod\n3300 1 3300 3\n3301 2 3301 4\n")
	}
	write("results/trial/first_start.dat", dat("C Spectrum= 1 SSE_W_SP= 6.0 SSE_UNW_SP= 4.0\n"))
	write("results/trial/first.dat", dat("C Spectrum= 1 SSE_W_SP= 2.0 SSE_UNW_SP= 1.0\n"))
	// This task's second file is a legacy result. Its start has a measured
	// per-spectrum loss, but its final only carries the task total.
	write("results/trial/second_start.dat", dat("C Spectrum= 2 SSE_W_SP= 7.0 SSE_UNW_SP= 5.0\n"))
	write("results/trial/second.dat", dat(""))
	write("results/legacy.dat", dat("C Spectrum= 3 SSE_W_SP= 8.0 SSE_UNW_SP= 6.0\n"))
	write("results/trial/single.dat", dat(""))

	app := &Service{}
	view, err := app.LoadSeriesView(dir, workspace.CanonicalNam, "trial", 0)
	if err != nil {
		t.Fatal(err)
	}
	first := view.Spectra[0]
	if first.Exp == nil || first.Start == nil || first.Finish == nil || first.Psi == nil || *first.Psi != 0 ||
		first.SSEW == nil || *first.SSEW != 2 || first.SSEUnw == nil || *first.SSEUnw != 1 ||
		first.DeltaSSEW == nil || *first.DeltaSSEW != -4 {
		t.Fatalf("wrong named series data: %+v", first)
	}
	if second := view.Spectra[1]; second.Finish == nil || second.SSEW != nil || second.SSEUnw != nil || second.DeltaSSEW != nil {
		t.Fatalf("legacy multi-spectrum result used unrelated losses: %+v", second)
	}
	if third := view.Spectra[2]; third.Finish != nil || third.SSEW != nil {
		t.Fatalf("selected label exposed a different label's finish: %+v", third)
	}
	single, err := app.LoadSeriesView(dir, "", "trial", 1)
	if err != nil || single.Spectra[0].SSEW == nil || *single.Spectra[0].SSEW != 90 {
		t.Fatalf("single-spectrum legacy loss was not recovered: %+v, %v", single, err)
	}
}
