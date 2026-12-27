package workspace

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

func TestDistortSpectrumGolden(t *testing.T) {
	data, err := os.ReadFile("../../testdata/synthesis_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var examples []struct {
		H, Clean, Signal, Baseline []float64
		Distortions                SynthesisDistortions
	}
	if err := json.Unmarshal(data, &examples); err != nil {
		t.Fatal(err)
	}
	for _, example := range examples {
		t.Run(example.Distortions.Seed, func(t *testing.T) {
			check := func(d SynthesisDistortions, want []float64) {
				t.Helper()
				got, err := DistortSpectrum(example.H, example.Clean, d)
				if err != nil {
					t.Fatal(err)
				}
				for i, point := range want {
					if delta := math.Abs(got[i] - point); delta > 1e-12 {
						t.Fatalf("point %d: got %.17g, want %.17g (difference %g)", i, got[i], point, delta)
					}
				}
			}
			check(example.Distortions, example.Signal)
			baselineOnly := example.Distortions
			baselineOnly.NoiseMode = "none"
			withBaseline := make([]float64, len(example.Clean))
			for i, value := range example.Clean {
				withBaseline[i] = value + example.Baseline[i]
			}
			check(baselineOnly, withBaseline)
		})
	}
}

func TestDistortSpectrumValidation(t *testing.T) {
	h, clean := []float64{1, 2}, []float64{-2, 3}
	if got, err := DistortSpectrum(h, clean, SynthesisDistortions{}); err != nil || !slices.Equal(got, clean) {
		t.Fatalf("undistorted signal: got %v, %v; want %v", got, err, clean)
	}
	for _, bad := range []SynthesisDistortions{
		{NoiseMode: "snr", NoiseSNR: 0, Seed: "1"},
		{NoiseMode: "sigma", NoiseSigma: -1, Seed: "1"},
		{NoiseMode: "sigma", NoiseSigma: 1, Seed: ""},
		{BaselineC0: math.Inf(1)},
		{Seed: "-1"}, {Seed: "+1"}, {Seed: "18446744073709551616"},
	} {
		if _, err := DistortSpectrum(h, clean, bad); err == nil {
			t.Errorf("accepted invalid distortions %+v", bad)
		}
	}
}

func TestSynthesisInputsFixParametersAndBuildGrid(t *testing.T) {
	site, _ := starterSite("nitroxide")
	site.AddNuclei = []odfr.AddNucleus{{In2: 1, APl: odfr.ParamVal{Value: 3, Flag: 1}, APr: odfr.ParamVal{Value: 2, Flag: 7}}}
	site.W[2].Flag = 99
	par := starterPar(site, 3350, -50, 60, 1)
	par.KeyCov, par.Iwflag, par.Naver = 3, 4, 2
	par.KeySpExp, par.KeySpCalc, par.ShiftExp, par.Nfld = -1, 10, 5, 512
	files, err := synthesisInputs(SynthesizeRequest{Par: *par, FreqGHz: 9.4})
	if err != nil {
		t.Fatal(err)
	}
	fixed, err := odfr.ParsePar("synth.par", files["synth.par"])
	if err != nil {
		t.Fatal(err)
	}
	if fixed.Kcontrol != 2 || fixed.KeyIparm != 0 || fixed.KeyCov != 0 || fixed.Iwflag != 0 || fixed.Naver != 1 ||
		fixed.KeySpExp != 1 || fixed.KeySpCalc != 1 || fixed.ShiftExp != 0 || fixed.Nfld != 512 || fixed.FileNprm != 0 {
		t.Fatalf("wrong synthesis PAR controls: %+v", fixed)
	}
	if fixed.Sites[0].W[2].Flag != 0 || fixed.Sites[0].AddNuclei[0].APl.Flag != 0 || fixed.Sites[0].AddNuclei[0].APr.Flag != 0 ||
		par.Sites[0].W[2].Flag != 99 || par.Sites[0].AddNuclei[0].APr.Flag != 7 {
		t.Fatal("synthesis must strip flags from a private copy")
	}
	grid, err := odfr.ParseESR("grid.esr", files["grid.esr"], 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(grid.Hexp) != 1024 || grid.Hexp[0] != 3300 || grid.Hexp[1023] != 3410 || grid.Metadata["freq_ghz"] != 9.4 {
		t.Fatal("wrong synthesis ESR grid or frequency")
	}
	for i, signal := range grid.Sexp {
		if signal != 0 || (i > 0 && grid.Hexp[i] <= grid.Hexp[i-1]) {
			t.Fatalf("invalid synthesis ESR row %d", i+1)
		}
	}
	par.B0 = 0
	if _, err := synthesisInputs(SynthesizeRequest{Par: *par, FreqGHz: 9.4}); err == nil || !strings.Contains(err.Error(), "pars.0.b0") {
		t.Fatalf("missing prelaunch ValidateTask error for B0: %v", err)
	}
}

func TestSynthesizeSpectrumNative(t *testing.T) {
	solverDir := os.Getenv("ODFR_UI_TEST_SOLVERS")
	if solverDir == "" {
		t.Skip("set ODFR_UI_TEST_SOLVERS to run real synthesis integration")
	}
	solver, err := config.Resolve(filepath.Join(solverDir, "ODFR5_serial"), "ODFR5_serial")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	if err := config.Save(config.Settings{Serial: solver}); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ODFR_OPTIMIZATION_STEPS", "1")
	tempRoot := t.TempDir()
	t.Setenv("TEMP", tempRoot)
	t.Setenv("TMP", tempRoot)
	t.Setenv("TMPDIR", tempRoot)
	userDir := t.TempDir()
	t.Chdir(userDir)
	if err := os.WriteFile(CanonicalNam, []byte("user's existing workspace"), 0o600); err != nil {
		t.Fatal(err)
	}
	release, err := Lock(userDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = release() })
	before, err := os.ReadDir(userDir)
	if err != nil {
		t.Fatal(err)
	}
	singlet, _ := starterSite("singlet")
	nitroxide, _ := starterSite("nitroxide")
	mixed := starterPar(singlet, 3350, -60, 60, 0)
	mixed.Sites = append(mixed.Sites, nitroxide)
	mixed.Nfld = 512
	cases := []struct {
		name string
		par  *odfr.ParFile
	}{
		{"singlet", starterPar(singlet, 3350, -60, 60, 0)},
		{"singlet-and-nitroxide", mixed},
	}
	if fixtureDir := os.Getenv("ODFR_UI_TEST_FIXTURES"); fixtureDir != "" {
		par, err := odfr.ReadPar(filepath.Join(fixtureDir, "py40", "res.par"))
		if err != nil {
			t.Fatal(err)
		}
		cases = append(cases, struct {
			name string
			par  *odfr.ParFile
		}{"py40-four-sites", par})
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			result, err := SynthesizeSpectrum(ctx, SynthesizeRequest{Par: *tc.par, FreqGHz: 9.4})
			if err != nil {
				t.Fatal(err)
			}
			if len(result.HMod) != tc.par.Nfld || len(result.Components) != len(tc.par.Sites) {
				t.Fatalf("wrong native spectrum shape: %d fields, %d components", len(result.HMod), len(result.Components))
			}
			low := tc.par.B0 + tc.par.FieldI
			second := low + (tc.par.FieldF-tc.par.FieldI)/float64(tc.par.Nfld-1)
			if result.HMod[0] != low || result.HMod[1] != second {
				t.Fatalf("model fields lost internal precision: %v, want [%g %g]", result.HMod[:2], low, second)
			}
			var peak, maxComponentResidual float64
			for i, total := range result.SModTotal {
				var sum float64
				for _, component := range result.Components {
					sum += component[i]
				}
				peak = max(peak, math.Abs(total))
				maxComponentResidual = max(maxComponentResidual, math.Abs(total-sum))
			}
			if peak == 0 || maxComponentResidual > 5e-5*peak {
				t.Fatalf("native output peak %g, maximum component rounding residual %g", peak, maxComponentResidual)
			}
			for j, component := range result.Components {
				if !slices.ContainsFunc(component, func(value float64) bool { return value != 0 }) {
					t.Errorf("native component %d is identically zero", j+1)
				}
			}
			t.Logf("%d fields, %d components, peak %.8g, max component rounding residual %.8g, %d ms",
				len(result.HMod), len(result.Components), peak, maxComponentResidual, result.ElapsedMs)
		})
	}
	for _, dir := range []string{userDir, tempRoot} {
		after, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		if dir == userDir && slices.EqualFunc(before, after, func(a, b os.DirEntry) bool { return a.Name() == b.Name() }) {
			continue
		}
		if dir == tempRoot && len(after) == 0 {
			continue
		}
		t.Errorf("unexpected files in %s after synthesis: %v", dir, after)
	}
	if file, err := os.ReadFile(CanonicalNam); err != nil || string(file) != "user's existing workspace" {
		t.Errorf("user's NAM changed: %q, %v", file, err)
	}
}
