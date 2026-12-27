package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func promotionWrite(t *testing.T, dir, name string, data []byte) {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func promotionRead(t *testing.T, dir, name string) []byte {
	t.Helper()
	if filepath.IsAbs(name) {
		dir = ""
	}
	data, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func promotionAppFixture(t *testing.T) (string, *Service) {
	t.Helper()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	first := odfr.ParFile{Kcontrol: 3, KeySpExp: -1, KeySpCalc: 1, Nfld: 4, Naver: 1, ShiftExp: 7, B0: 3350,
		Sites: []odfr.SiteParams{{G: [3]odfr.ParamVal{{Value: 2}, {Value: 2}, {Value: 2}}}}}
	second := first
	second.KeyIparm, second.ShiftExp, second.KeySpExp = 1, 21, 0
	result := second
	result.B0 = 3360
	for name, par := range map[string]*odfr.ParFile{"first.par": &first, "second.par": &second, "Result_params/it2/p2.par": &result} {
		raw, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		promotionWrite(t, dir, name, raw)
	}
	odf, err := odfr.MarshalOdf(odfr.MinimalOdf(0, 1))
	if err != nil {
		t.Fatal(err)
	}
	promotionWrite(t, dir, "ODF.par", odf)
	promotionWrite(t, dir, "alternate.nam", []byte("Task A\nODF.par,ODFres.par,2\nfirst.par,Result_params/p1.par,first.esr,Result_data/s1.dat,0\nsecond.par,Result_params/p2.par,second.esr,Result_data/s2.dat,0\nend ! preserve\n"))
	promotionWrite(t, dir, "namODFR.nam", []byte("unrelated canonical NAM\n"))
	for _, path := range []string{"first.esr", "second.esr"} {
		promotionWrite(t, dir, path, []byte("# Measured spectrum\nFreq. = 9.41\nSpectr:\n100 8\n101 6\n102 7\n103 0\n"))
	}
	promotionWrite(t, dir, "Result_data/it2/s2_start.dat", []byte("Hexp,Sexp,Hmod,Smod\n100,8,90,3\n101,6,91,-1\n102,7,92,0.5\n103,0,93,0\n"))
	promotionWrite(t, dir, "Result_data/it2/s2.dat", []byte("Hexp,Sexp,Hmod,Smod\n100,8,190,2\n101,6,191,-4\n102,7,192,1\n103,0,193,-0.5\n"))
	promotionWrite(t, dir, "Result_data/s2.dat", []byte("Hexp,Sexp,Hmod,Smod\n100,8,10,9\n101,6,11,8\n102,7,12,7\n103,0,13,6\n"))
	return dir, &Service{}
}

func TestPromoteDatToEsrNamedStartAndRefresh(t *testing.T) {
	dir, app := promotionAppFixture(t)
	before, err := app.OpenWorkspace(dir, "alternate.nam")
	if err != nil {
		t.Fatal(err)
	}
	req := DatToEsrRequest{Dir: dir, NamPath: "alternate.nam", Label: "it2", Task: 0, Spectrum: 1, Source: "start",
		Mode: "new", NewFilename: "example test.esr", Seed: "9223372036854775807", SaveTruthPar: true}
	promoted, err := app.PromoteDatToEsr(req)
	if err != nil {
		t.Fatal(err)
	}
	actual := promoted.Workspace.Nam.Tasks[0].Spectra
	if before.Revision == promoted.Workspace.Revision || actual[0].SpecIn != "first.esr" || actual[1].SpecIn != req.NewFilename {
		t.Fatalf("snapshot did not refresh the selected input: %+v", actual)
	}
	// Windows may expose the temporary directory through a short path while
	// the promoted file uses the resolved directory name.
	if !samePath(filepath.Dir(promoted.Filename), dir) || filepath.Base(promoted.Filename) != req.NewFilename ||
		promoted.Backup != "" || promoted.Seed != "9223372036854775807" {
		t.Fatalf("incorrect promotion result: %+v", promoted)
	}
	truth := promotionRead(t, dir, "example test_truth.par")
	if !bytes.Equal(truth, promotionRead(t, dir, "second.par")) {
		t.Fatal("start truth did not preserve the selected input PAR")
	}
	raw := promotionRead(t, dir, req.NewFilename)
	if !bytes.HasPrefix(raw, []byte("# Synthetic EPR spectrum from ODFR5-UI (source=start, snr=0, seed=9223372036854775807)\nFreq. = 9.41\nSpectr:\n97 -3\n98 1\n")) {
		t.Fatalf("wrong ESR header or inverse transform: %s", raw)
	}
	if rawNam := promotionRead(t, dir, "alternate.nam"); !bytes.Contains(rawNam, []byte("end ! preserve")) {
		t.Fatalf("unexpected NAM update: %s", rawNam)
	}
	wantH, wantS := []float64{90, 91, 92, 93}, []float64{3, -1, 0.5, 0}
	spec, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir, NamPath: "alternate.nam", Label: "it2", Task: 0, Spectrum: 1})
	if err != nil || spec.Experiment == nil || !reflect.DeepEqual(spec.Experiment.Hexp, wantH) || !reflect.DeepEqual(spec.Experiment.Sexp, wantS) {
		t.Fatalf("spectrum view did not recover the named model: %+v, %v", spec, err)
	}
	series, err := app.LoadSeriesView(dir, "alternate.nam", "it2", 0)
	if err != nil || series.Spectra[1].Exp == nil || !reflect.DeepEqual(series.Spectra[1].Exp.Hexp, wantH) || !reflect.DeepEqual(series.Spectra[1].Exp.Sexp, wantS) {
		t.Fatalf("series view did not recover the named model: %+v, %v", series, err)
	}
}

func TestPromoteDatToEsrNamedFinishBackupAndOriginalFiles(t *testing.T) {
	dir, app := promotionAppFixture(t)
	original := promotionRead(t, dir, "second.esr")
	nam := promotionRead(t, dir, "alternate.nam")
	sentinel := []byte("existing backup")
	promotionWrite(t, dir, "second.esr.bak", sentinel)
	req := DatToEsrRequest{Dir: dir, NamPath: "alternate.nam", Label: "it2", Spectrum: 1, Source: "finish", Mode: "replace", SaveTruthPar: true}
	result, err := app.PromoteDatToEsr(req)
	if err != nil {
		t.Fatal(err)
	}
	if result.Seed == "0" || !samePath(filepath.Dir(result.Backup), dir) ||
		!strings.HasPrefix(filepath.Base(result.Backup), "second.esr.bak.") {
		t.Fatalf("expected generated seed and timestamped backup: %+v", result)
	}
	if !bytes.Equal(promotionRead(t, dir, result.Backup), original) ||
		!bytes.Equal(promotionRead(t, dir, "second.esr.bak"), sentinel) ||
		!bytes.Equal(promotionRead(t, dir, "alternate.nam"), nam) {
		t.Fatal("replace changed the NAM or original or existing backup contents")
	}
	if !bytes.Equal(promotionRead(t, dir, "second_truth.par"), promotionRead(t, dir, "Result_params/it2/p2.par")) {
		t.Fatal("finish truth is not the selected labeled result PAR")
	}
	curve, err := odfr.ReadESR(result.Filename, 7, -1)
	if err != nil || !reflect.DeepEqual(curve.Hexp, []float64{190, 191, 192, 193}) || !reflect.DeepEqual(curve.Sexp, []float64{2, -4, 1, -0.5}) {
		t.Fatalf("used something other than the named finish: %+v, %v", curve, err)
	}
	req.SaveTruthPar = false
	req.Label = ""
	result, err = app.PromoteDatToEsr(req)
	if err != nil || result.Backup != "" {
		t.Fatalf("a generated ESR comment should suppress further backups: %+v %v", result, err)
	}
	curve, err = odfr.ReadESR(result.Filename, 7, -1)
	if err != nil || curve.Hexp[0] != 10 || curve.Sexp[0] != 9 {
		t.Fatalf("did not select the current unlabeled finish: %+v %v", curve, err)
	}
	if !bytes.Equal(promotionRead(t, dir, "namODFR.nam"), []byte("unrelated canonical NAM\n")) {
		t.Fatal("alternate NAM promotion changed the canonical file")
	}
}

func TestPromoteDatToEsrFallbackFrequencyAndValidation(t *testing.T) {
	dir, app := promotionAppFixture(t)
	req := DatToEsrRequest{Dir: dir, NamPath: "alternate.nam", Label: "it2", Spectrum: 1,
		Source: "finish", Mode: "new", NewFilename: "fallback.esr"}
	promotionWrite(t, dir, "second.esr", []byte("Spectr:\n100 1\n103 2\n"))
	result, err := app.PromoteDatToEsr(req)
	if err != nil {
		t.Fatal(err)
	}
	curve, err := odfr.ReadESR(result.Filename, 7, -1)
	if err != nil {
		t.Fatal(err)
	}
	frequency := curve.Metadata["freq_ghz"]
	if frequency != float64(3350)/714.4773*2 {
		t.Fatalf("wrong PAR-based fallback frequency: %v", frequency)
	}

	req.NewFilename = "invalid.esr"
	first, err := odfr.ReadPar(filepath.Join(dir, "first.par"))
	if err != nil {
		t.Fatal(err)
	}
	first.KeySpExp = 0
	body, err := odfr.MarshalPar(first)
	if err != nil {
		t.Fatal(err)
	}
	promotionWrite(t, dir, "first.par", body)
	if _, err := app.PromoteDatToEsr(req); err == nil || !strings.Contains(err.Error(), "KeySpExp") {
		t.Fatalf("zero experimental scale did not fail clearly: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, req.NewFilename)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("zero scale must not create an ESR: %v", err)
	}
	req.Seed = "9223372036854775808"
	if _, err := app.PromoteDatToEsr(req); err == nil || !strings.Contains(err.Error(), "64-bit") {
		t.Fatalf("seed greater than int64 max did not fail clearly: %v", err)
	}
}

func TestPromoteDatToEsrRejectsCollisionsAndRollsBack(t *testing.T) {
	dir, app := promotionAppFixture(t)
	nam := promotionRead(t, dir, "alternate.nam")
	sentinel := []byte("pre-existing truth")
	promotionWrite(t, dir, "candidate_truth.par", sentinel)
	req := DatToEsrRequest{Dir: dir, NamPath: "alternate.nam", Label: "it2", Spectrum: 1, Source: "finish", Mode: "new", NewFilename: "candidate.esr", SaveTruthPar: true}
	if _, err := app.PromoteDatToEsr(req); !errors.Is(err, os.ErrExist) {
		t.Fatalf("replaced existing truth or lost collision detail: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, req.NewFilename)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("left a new ESR after a failed truth copy: %v", err)
	}
	if !bytes.Equal(promotionRead(t, dir, "candidate_truth.par"), sentinel) ||
		!bytes.Equal(promotionRead(t, dir, "alternate.nam"), nam) {
		t.Fatal("failed promotion changed existing files")
	}
	req.SaveTruthPar = false
	for _, name := range []string{"second.esr", "../outside.esr", "new\\escape.esr", "new.dat", "NUL.esr", "foo:bar.esr", ".."} {
		req.NewFilename = name
		if _, err := app.PromoteDatToEsr(req); err == nil {
			t.Errorf("accepted an invalid or occupied destination %q", name)
		}
	}
	release, err := workspace.Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	if _, err = app.PromoteDatToEsr(req); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("promotion ignored the workspace lease: %v", err)
	}
}

func TestPromotionSeedJSONUsesLosslessDecimal(t *testing.T) {
	var req DatToEsrRequest
	if err := json.Unmarshal([]byte("{\"seed\":\"-9223372036854775808\"}"), &req); err != nil || req.Seed != "-9223372036854775808" {
		t.Fatalf("int64 seed did not come through JSON: %+v %v", req, err)
	}
	body, err := json.Marshal(DatToEsrResult{Seed: "9223372036854775807"})
	if err != nil || !bytes.Contains(body, []byte("\"seed\":\"9223372036854775807\"")) {
		t.Fatalf("int64 seed was not emitted as a decimal string: %s %v", body, err)
	}
	if err := json.Unmarshal([]byte("{\"seed\":9223372036854775807}"), &req); err == nil {
		t.Fatal("accepted a JSON number that can already have been rounded by JavaScript")
	}
}

func TestRealSolverPromoteDatToEsrZeroNoise(t *testing.T) {
	solvers := os.Getenv("ODFR_UI_TEST_SOLVERS")
	if solvers == "" {
		t.Skip("set ODFR_UI_TEST_SOLVERS to run real solver integration")
	}
	name := "ODFR_serial"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	bin := filepath.Join(solvers, name)
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	app := &Service{}
	original, err := app.CreateBlankWorkspace(workspace.BlankWorkspaceRequest{Dir: dir, Preset: "singlet", FreqGHz: 9.4})
	if err != nil {
		t.Fatal(err)
	}
	par := original.Tasks[0].Pars[0]
	// Exactly representable model fields avoid confusing DAT field rounding
	// with the ESR conversion when checking the loss reported by Fortran.
	par.B0, par.FieldI, par.FieldF, par.Nfld = 3350, -63.9375, 63.9375, 1024
	for i := range par.Sites[0].W {
		par.Sites[0].W[i].Value = 5
	}
	adjusted, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	promotionWrite(t, dir, "start.par", adjusted)

	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	var manager runner.Manager
	calc := func(label string) *odfr.Spectrum {
		t.Helper()
		var logs []string
		result, err := manager.Run(ctx, runner.Request{Dir: dir, Mode: runner.ModeCalc, Bin: bin, Label: label}, func(event runner.Event) {
			if event.Kind == "log" {
				logs = append(logs, event.Line)
			}
		})
		if err != nil || result.ExitCode != 0 || result.Status != "complete" {
			t.Fatalf("real ModeCalc failed: %+v %v\n%s", result, err, strings.Join(logs, "\n"))
		}
		curve, err := odfr.ReadODFRDat(filepath.Join(dir, label+"_start.dat"))
		if err != nil {
			t.Fatal(err)
		}
		return curve
	}
	before := calc("source")
	if len(before.Hmod) != 1024 {
		t.Fatalf("unexpected model grid: %d", len(before.Hmod))
	}
	// Invert current settings even though they differ from those in the old run.
	par.ShiftExp, par.KeySpExp = 2.375, -1
	adjusted, err = odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	promotionWrite(t, dir, "start.par", adjusted)
	// Keep the exact solver-generated curve as the finish archive. Distinct
	// PAR bytes let the test prove the finish truth came from ParOut.
	finishPAR := append(append([]byte(nil), adjusted...), []byte("! archived finish truth\n")...)
	promotionWrite(t, dir, "bench_res.par", finishPAR)
	promotionWrite(t, dir, "bench_res.dat", promotionRead(t, dir, "source_start.dat"))
	for _, run := range []struct{ source, label, mode, name string }{
		{"start", "source", "new", "promoted.esr"},
		{"finish", "bench", "replace", ""},
	} {
		req := DatToEsrRequest{Dir: dir, Source: run.source, Label: run.label, Mode: run.mode,
			NewFilename: run.name, SaveTruthPar: run.source == "finish", Seed: "1"}
		promoted, err := app.PromoteDatToEsr(req)
		if err != nil || promoted.Backup != "" {
			t.Fatalf("%s promotion: %+v %v", run.source, promoted, err)
		}
		if run.source == "finish" && !bytes.Equal(promotionRead(t, dir, "truth.par"), finishPAR) {
			t.Fatal("named finish truth bytes did not come from ParOut")
		}
		after := calc(run.source + "-verify")
		if !reflect.DeepEqual(after.Hexp, before.Hmod) || !reflect.DeepEqual(after.Sexp, before.SmodTotal) {
			t.Fatal("Fortran did not read back the model grid and intensities")
		}
		loss, ok := after.Metadata["sse_w"].(float64)
		if !ok || loss < 0 || loss >= 1e-10 {
			t.Fatalf("%s: ModelCalc SSE_W = %v, want < 1e-10", run.source, after.Metadata["sse_w"])
		}
		t.Logf("%s: %d Fortran-read model points matched, SSE_W = %.12g", run.source, len(before.Hmod), loss)
	}
}
