package workspace

import (
	"bytes"
	"errors"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func testSynthesisExport(t *testing.T) ExportSyntheticRequest {
	t.Helper()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	site, err := starterSite("nitroxide")
	if err != nil {
		t.Fatal(err)
	}
	site.Shift.Value = 2.25
	site.Content.Value = 0.8
	model := starterPar(site, 3350, -50, 50, 0)
	model.Nfld = 5
	return ExportSyntheticRequest{
		Dir: t.TempDir(), Par: *model, FreqGHz: 9.4, TargetMode: "init",
		HMod: []float64{3300, 3325, 3350, 3375, 3400}, SModTotal: []float64{1e-5, -0.5, 0.11, 0.47, 1e-6},
		Distortions: SynthesisDistortions{NoiseMode: "snr", NoiseSNR: 50,
			Seed: "18446744073709551615", BaselineC0: 1, BaselineC1: 5, BaselineC2: 3},
	}
}

func TestSynthesisExportInitialization(t *testing.T) {
	for _, mode := range []string{"", "truth", "perturbed"} {
		name := mode
		if name == "" {
			name = "singlet-default"
		}
		t.Run(name, func(t *testing.T) {
			req := testSynthesisExport(t)
			state, err := LoadSynthesisState(req.Dir)
			if err != nil || state != nil {
				t.Fatalf("absent truth: %+v %v", state, err)
			}
			req.StarterMode = mode
			if mode == "perturbed" {
				req.TargetMode, req.SubdirName = "subdir", "trial"
				// An existing empty folder can be initialized.
				if err := os.Mkdir(filepath.Join(req.Dir, req.SubdirName), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			export, err := ExportSyntheticEsr(req, func(dir, nam string) error {
				if _, err := Lock(dir); !errors.Is(err, ErrBusy) {
					return errors.New("export released the lock before refresh")
				}
				snapshot, err := Open(dir, nam)
				if err != nil {
					return err
				}
				if snapshot.Nam.Tasks[0].Spectra[0].SpecIn != "synth.esr" {
					return errors.New("refresh ran before publication")
				}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if mode == "perturbed" && export.Dir != filepath.Join(req.Dir, "trial") {
				t.Fatalf("export did not create an isolated workspace: %+v", export)
			}
			start, err := odfr.ReadPar(filepath.Join(export.Dir, "start.par"))
			if err != nil {
				t.Fatal(err)
			}
			if start.B0 != req.Par.B0 || start.FieldI != req.Par.FieldI || start.FieldF != req.Par.FieldF ||
				start.Nfld != req.Par.Nfld || start.Kcontrol != 3 || len(start.Sites) != 1 {
				t.Fatalf("incorrect starter headers: %+v", start)
			}
			site, truth := start.Sites[0], req.Par.Sites[0]
			if site.Shift.Flag != 1 || site.Content.Flag != 1 || site.Gib0.Flag != 1 ||
				[3]int{site.W[0].Flag, site.W[1].Flag, site.W[2].Flag} != [3]int{1, 5, 5} {
				t.Fatalf("starter missing variation flags: %+v", site)
			}
			switch mode {
			case "":
				if site.In2 != 0 || site.Shift.Value != 0 || site.Content.Value != 1 {
					t.Fatalf("default starter inherited the truth model: %+v", site)
				}
			case "truth":
				if site.In2 != truth.In2 || site.Shift.Value != truth.Shift.Value || site.G[0].Flag != 0 {
					t.Fatalf("truth starter did not preserve the model: %+v", site)
				}
			case "perturbed":
				for _, pair := range [][2]float64{
					{site.W[0].Value, truth.W[0].Value * 1.15},
					{site.Shift.Value, truth.Shift.Value + 1},
					{site.Content.Value, truth.Content.Value * 0.85},
					{site.D[0].Value, truth.D[0].Value * 1.25},
				} {
					if math.Abs(pair[0]-pair[1]) > 1e-12 {
						t.Fatalf("perturbation got %g, expected %g", pair[0], pair[1])
					}
				}
			}
			state, err = LoadSynthesisState(export.Dir)
			if err != nil || state == nil || state.Meta == nil || state.Meta.FreqGHz != req.FreqGHz ||
				state.Meta.Distortions != req.Distortions || export.Seed != req.Distortions.Seed {
				t.Fatalf("truth or metadata did not round-trip: %+v %v", state, err)
			}
			loaded := state.Par.Sites[0]
			if !slices.Equal(loaded.AddNuclei, truth.AddNuclei) {
				t.Fatal("truth did not preserve the additional nuclei")
			}
			loaded.AddNuclei, truth.AddNuclei = nil, nil
			if !reflect.DeepEqual(loaded, truth) {
				t.Fatalf("truth site changed: got %+v, want %+v", loaded, truth)
			}
			requireSynthesisESR(t, req, export.Filename, 0, 1, 0)
			if err := os.Remove(filepath.Join(export.Dir, synthesisMetaName)); err != nil {
				t.Fatal(err)
			}
			state, err = LoadSynthesisState(export.Dir)
			if err != nil || state == nil || state.Meta != nil || state.Par.Sites[0].In2 != truth.In2 {
				t.Fatalf("failed to load truth without optional metadata: %+v %v", state, err)
			}
		})
	}
}

func TestSynthesisExportExistingWorkspace(t *testing.T) {
	req := testSynthesisExport(t)
	req.Par.KeySpExp, req.Par.ShiftExp = -3, 7.25
	first, err := odfr.MarshalPar(&req.Par)
	if err != nil {
		t.Fatal(err)
	}
	secondPar := req.Par
	secondPar.KeySpExp, secondPar.ShiftExp = 2, 100
	second, err := odfr.MarshalPar(&secondPar)
	if err != nil {
		t.Fatal(err)
	}
	real := []byte("Measured EPR\nFreq. = 9.4\nSpectr:\n3300 0\n3400 1\n")
	// Deliberately name real data synth.esr. Its name says nothing about provenance.
	nam := []byte("'multi'\n 'ODF.par' 'ODFres.par' 2\n 'first.par' 'first-res.par' 'first.esr' 'first.dat' 0\n 'second.par' 'second-res.par' 'synth.esr' 'second.dat' 0 ! selected\n 'end'\n")
	for name, data := range map[string][]byte{
		"alternate.nam": nam, "first.par": first, "second.par": second,
		"first.esr": real, "synth.esr": real, "synth.esr.bak": []byte("earlier backup"),
	} {
		writeSynthesisFixture(t, req.Dir, name, data)
	}
	req.TargetMode, req.NamPath, req.Spectrum = "replace", "alternate.nam", 1
	out, err := ExportSyntheticEsr(req, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out.Backup, out.Filename+".bak.") || !bytes.Equal(readSynthesisFixture(t, out.Backup), real) {
		t.Fatalf("real synthetic-looking name was replaced without unique backup: %+v", out)
	}
	requireSynthesisESR(t, req, out.Filename, req.Par.ShiftExp, req.Par.KeySpExp, 1e-12)
	if !bytes.Equal(readSynthesisFixture(t, filepath.Join(req.Dir, req.NamPath)), nam) {
		t.Fatal("replace changed the NAM")
	}

	req.Par.Sites[0].Shift.Value = 3.125
	req.Distortions.Seed = ""
	out, err = ExportSyntheticEsr(req, nil)
	if err != nil || out.Backup != "" {
		t.Fatalf("repeat synthetic export: %+v %v", out, err)
	}
	if _, err := strconv.ParseUint(out.Seed, 10, 64); err != nil {
		t.Fatalf("random seed is not uint64: %q", out.Seed)
	}
	req.Distortions.Seed = out.Seed
	state, err := LoadSynthesisState(req.Dir)
	if err != nil || state.Meta.Distortions != req.Distortions || state.Par.Sites[0].Shift.Value != 3.125 {
		t.Fatalf("repeat exported mismatching truth or metadata: %+v %v", state, err)
	}
	requireSynthesisESR(t, req, out.Filename, req.Par.ShiftExp, req.Par.KeySpExp, 1e-12)

	req.TargetMode, req.NewFilename = "new", "experiment.esr"
	out, err = ExportSyntheticEsr(req, nil)
	if err != nil {
		t.Fatal(err)
	}
	expectedNAM := bytes.Replace(nam, []byte("'synth.esr'"), []byte("'experiment.esr'"), 1)
	if actual := readSynthesisFixture(t, out.NamPath); !bytes.Equal(actual, expectedNAM) {
		t.Fatalf("new changed more than selected SpecIn:\n%s", actual)
	}
	requireSynthesisESR(t, req, out.Filename, req.Par.ShiftExp, req.Par.KeySpExp, 1e-12)
	for name, expected := range map[string][]byte{"first.par": first, "second.par": second,
		"first.esr": real, "synth.esr.bak": []byte("earlier backup")} {
		if !bytes.Equal(readSynthesisFixture(t, filepath.Join(req.Dir, name)), expected) {
			t.Errorf("existing file %s was changed", name)
		}
	}

	for _, name := range []string{"first.esr", "experiment.esr", "../escape.esr", "a\\escape.esr", "con.esr", "AUX .esr", "NUL.ext.esr", "new.dat", ".esr"} {
		req.NewFilename = name
		if _, err := ExportSyntheticEsr(req, nil); err == nil {
			t.Errorf("accepted invalid or occupied new filename %q", name)
		}
	}
}

func TestSynthesisExportRollsBackRefreshFailure(t *testing.T) {
	req := testSynthesisExport(t)
	failure := errors.New("refresh failed")
	run := func(dir, nam string) error {
		if _, err := Open(dir, nam); err != nil {
			return err
		}
		return failure
	}
	assertRollback := func() {
		t.Helper()
		before := snapshotSynthesisFiles(t, req.Dir)
		if _, err := ExportSyntheticEsr(req, run); !errors.Is(err, failure) {
			t.Fatalf("expected refresh failure, got %v", err)
		}
		if after := snapshotSynthesisFiles(t, req.Dir); !reflect.DeepEqual(after, before) {
			t.Fatal("export left a partial update after refresh failure")
		}
	}
	assertRollback()
	req.TargetMode, req.SubdirName = "subdir", "fresh"
	assertRollback()
	req.TargetMode = "init"
	if _, err := ExportSyntheticEsr(req, nil); err != nil {
		t.Fatal(err)
	}
	writeSynthesisFixture(t, req.Dir, "synth.esr", []byte("real measurement to back up"))
	req.Distortions.Seed = "42"
	req.Par.Sites[0].Shift.Value = 6
	req.TargetMode = "replace"
	assertRollback()
	req.TargetMode, req.NewFilename = "new", "trial.esr"
	assertRollback()

	if runtime.GOOS == "windows" {
		req.TargetMode = "replace"
		target := filepath.Join(req.Dir, "synth.esr")
		if err := os.Chmod(target, 0o444); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(target, 0o644) })
		before := snapshotSynthesisFiles(t, req.Dir)
		if _, err := ExportSyntheticEsr(req, nil); err == nil {
			t.Fatal("expected Windows to block replacement of the read-only measurement")
		}
		if after := snapshotSynthesisFiles(t, req.Dir); !reflect.DeepEqual(after, before) {
			t.Fatal("blocked replacement left changed files or a partial backup")
		}
	}
}

func TestSynthesisExportRejectsUnsafeInput(t *testing.T) {
	req := testSynthesisExport(t)
	for _, h := range [][]float64{{3300, 3300, 3350, 3375, 3400}, {3300, 3350, 3325, 3375, 3400},
		{3300, 3325, math.Inf(1), 3375, 3400}} {
		bad := req
		bad.HMod = h
		if _, err := ExportSyntheticEsr(bad, nil); err == nil {
			t.Errorf("accepted an invalid model grid %v", h)
		}
	}
	for _, seed := range []string{"-1", "18446744073709551616"} {
		bad := req
		bad.Distortions.Seed = seed
		if _, err := ExportSyntheticEsr(bad, nil); err == nil {
			t.Errorf("accepted invalid seed %s", seed)
		}
	}
	busy, err := Lock(req.Dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ExportSyntheticEsr(req, nil); !errors.Is(err, ErrBusy) {
		t.Fatalf("ignored the workspace lock: %v", err)
	}
	if err := busy(); err != nil {
		t.Fatal(err)
	}
	if files := snapshotSynthesisFiles(t, req.Dir); len(files) != 0 {
		t.Fatalf("invalid requests left files: %v", files)
	}
	req.TargetMode = "subdir"
	for _, name := range []string{"..", "../outside", "child/inside", "child\\inside", "LPT1", "CONOUT$", "drive:folder"} {
		req.SubdirName = name
		if _, err := ExportSyntheticEsr(req, nil); err == nil {
			t.Errorf("accepted invalid subdirectory name %q", name)
		}
	}
	req.SubdirName = "nonempty"
	dir := filepath.Join(req.Dir, req.SubdirName)
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeSynthesisFixture(t, dir, "real.esr", []byte("original"))
	if _, err := ExportSyntheticEsr(req, nil); err == nil {
		t.Fatal("accepted a nonempty subdirectory")
	}
	if after := snapshotSynthesisFiles(t, dir); len(after) != 1 || after["real.esr"] != "original" {
		t.Fatal("subdirectory rejection changed a user's files")
	}

	req.TargetMode = "init"
	export, err := ExportSyntheticEsr(req, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.TargetMode = "replace"
	start, err := odfr.ReadPar(filepath.Join(req.Dir, "start.par"))
	if err != nil {
		t.Fatal(err)
	}
	start.KeySpExp = 0
	parData, err := odfr.MarshalPar(start)
	if err != nil {
		t.Fatal(err)
	}
	writeSynthesisFixture(t, req.Dir, "start.par", parData)
	if _, err := ExportSyntheticEsr(req, nil); err == nil || !strings.Contains(err.Error(), "KeySpExp") {
		t.Fatalf("accepted PAR #1 with KeySpExp=0: %v", err)
	}
	start.KeySpExp = 1
	parData, err = odfr.MarshalPar(start)
	if err != nil {
		t.Fatal(err)
	}
	writeSynthesisFixture(t, req.Dir, "start.par", parData)
	alternate := []byte("'task'\n 'ODF.par' 'ODFres.par' 1\n 'synth_truth.par' 'result.par' 'synth.esr' 'result.dat' 0\n 'end'\n")
	writeSynthesisFixture(t, req.Dir, "alternate.nam", alternate)
	if _, err := ExportSyntheticEsr(req, nil); err == nil || !strings.Contains(err.Error(), "active workspace file") {
		t.Fatalf("overwrote a PAR in use by another NAM: %v", err)
	}
	if err := os.Remove(filepath.Join(req.Dir, "alternate.nam")); err != nil {
		t.Fatal(err)
	}
	writeSynthesisFixture(t, req.Dir, synthesisTruthName, []byte("user-owned file"))
	before := snapshotSynthesisFiles(t, export.Dir)
	if _, err := ExportSyntheticEsr(req, nil); err == nil {
		t.Fatal("overwrote a truth sidecar that no longer matched its provenance")
	}
	if after := snapshotSynthesisFiles(t, export.Dir); !reflect.DeepEqual(after, before) {
		t.Fatal("failed export changed workspace files")
	}
}

func requireSynthesisESR(t *testing.T, req ExportSyntheticRequest, path string, shift float64, scale int, tolerance float64) {
	t.Helper()
	curve, err := odfr.ReadESR(path, shift, scale)
	if err != nil {
		t.Fatal(err)
	}
	expected, err := DistortSpectrum(req.HMod, req.SModTotal, req.Distortions)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(curve.Hexp, req.HMod) || len(curve.Sexp) != len(expected) ||
		curve.Metadata["freq_ghz"] != req.FreqGHz {
		t.Fatalf("bad ESR field grid, size or frequency: %+v", curve)
	}
	for i, value := range curve.Sexp {
		if math.Abs(value-expected[i]) > tolerance {
			t.Fatalf("ESR point %d: %.17g != %.17g", i+1, value, expected[i])
		}
	}
}

func snapshotSynthesisFiles(t *testing.T, dir string) map[string]string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	files := make(map[string]string)
	for _, entry := range entries {
		value := "<directory>"
		if !entry.IsDir() {
			value = string(readSynthesisFixture(t, filepath.Join(dir, entry.Name())))
		}
		files[entry.Name()] = value
	}
	return files
}

func writeSynthesisFixture(t *testing.T, dir, name string, data []byte) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func readSynthesisFixture(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
