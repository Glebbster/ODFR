package app

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func TestSynthesisExportSeedJSON(t *testing.T) {
	var req ExportSyntheticRequest
	if err := json.Unmarshal([]byte(`{"distortions":{"seed":"18446744073709551615"}}`), &req); err != nil ||
		req.Distortions.Seed != "18446744073709551615" {
		t.Fatalf("uint64 seed did not come through JSON: %+v %v", req.Distortions, err)
	}
	if err := json.Unmarshal([]byte(`{"distortions":{"seed":18446744073709551615}}`), &req); err == nil {
		t.Fatal("accepted a JSON number that can already have been rounded by JavaScript")
	}
	wire, err := json.Marshal(ExportSyntheticResult{Seed: req.Distortions.Seed})
	if err != nil || !bytes.Contains(wire, []byte(`"seed":"18446744073709551615"`)) {
		t.Fatalf("uint64 seed did not come out as a decimal string: %s %v", wire, err)
	}
}

func TestRealSolverSynthesisExportZeroDistortions(t *testing.T) {
	solvers := os.Getenv("ODFR_UI_TEST_SOLVERS")
	if solvers == "" {
		t.Skip("set ODFR_UI_TEST_SOLVERS to run real solver integration")
	}
	name := "ODFR5_serial"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	bin := filepath.Join(solvers, name)
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	t.Setenv("ODFR_OPTIMIZATION_STEPS", "0")
	if err := config.Save(config.Settings{Serial: bin}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	app := &Service{ctx: ctx}
	source, err := app.CreateBlankWorkspace(workspace.BlankWorkspaceRequest{Dir: t.TempDir(), Preset: "singlet", FreqGHz: 9.4})
	if err != nil {
		t.Fatal(err)
	}
	truth := source.Tasks[0].Pars[0]
	preview, err := app.SynthesizeSpectrum(SynthesizeRequest{Par: *truth, FreqGHz: 9.4})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	export, err := app.ExportSyntheticEsr(ExportSyntheticRequest{
		Dir: dir, Par: *truth, FreqGHz: 9.4, TargetMode: "init", StarterMode: "truth",
		HMod: preview.HMod, SModTotal: preview.SModTotal,
		Distortions: workspace.SynthesisDistortions{NoiseMode: "none", Seed: "42"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if export.Workspace == nil || export.Workspace.Dir != dir || export.Workspace.Nam.Path != export.NamPath ||
		len(export.Workspace.Issues) != 0 || export.Workspace.Tasks[0].Pars[0].Kcontrol != 3 {
		t.Fatalf("fresh export workspace did not read successfully: %+v", export)
	}
	esr, err := odfr.ReadESR(export.Filename, 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(esr.Hexp, preview.HMod) || !reflect.DeepEqual(esr.Sexp, preview.SModTotal) {
		t.Fatal("ESR did not retain the exact preview grid and intensities")
	}
	var manager runner.Manager
	var logs []string
	details, err := manager.Run(ctx, runner.Request{Dir: dir, Mode: runner.ModeCalc, Bin: bin, Label: "verify"}, func(e runner.Event) {
		if e.Kind == "log" {
			logs = append(logs, e.Line)
		}
	})
	if err != nil || details.ExitCode != 0 || details.Status != "complete" {
		t.Fatalf("native ModeCalc failed: %+v %v\n%s", details, err, strings.Join(logs, "\n"))
	}
	curve, err := odfr.ReadODFRDat(filepath.Join(dir, "verify_start.dat"))
	if err != nil {
		t.Fatal(err)
	}
	if len(curve.Hexp) != len(preview.HMod) || !reflect.DeepEqual(curve.Sexp, preview.SModTotal) {
		t.Fatal("Fortran did not read back all exported points with the preview intensities")
	}
	for i, field := range curve.Hexp {
		// Native SpecOut prints the experimental field with four decimal places.
		if math.Abs(field-preview.HMod[i]) > 5.01e-5 {
			t.Fatalf("unexpected native experimental field at point %d: %g", i+1, field)
		}
	}
	loss, ok := curve.Metadata["sse_w"].(float64)
	if !ok || loss < 0 || loss >= 1e-10 {
		t.Fatalf("native ModeCalc SSE_W = %v, want < 1e-10", curve.Metadata["sse_w"])
	}
	t.Logf("%d ESR points matched the preview exactly, native SSE_W = %.12g", len(curve.Hexp), loss)
}
