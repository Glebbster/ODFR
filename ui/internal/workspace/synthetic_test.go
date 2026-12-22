package workspace

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestBlankWorkspaceDefaults(t *testing.T) {
	dir := t.TempDir()
	snapshot, err := CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir})
	if err != nil {
		t.Fatal(err)
	}
	par, err := odfr.ReadPar(Resolve(dir, snapshot.Nam.Tasks[0].Spectra[0].ParIn))
	if err != nil {
		t.Fatal(err)
	}
	if par.Sites[0].In2 != 0 || par.B0 != 3350 {
		t.Fatalf("want default singlet at B0=3350, got %+v", par)
	}
	esrBytes, err := os.ReadFile(Resolve(dir, snapshot.Nam.Tasks[0].Spectra[0].SpecIn))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(esrBytes), "Freq.") {
		t.Fatalf("default starter ESR should not write Freq. header, got:\n%s", string(esrBytes))
	}
}

func TestBlankWorkspaceRejectsInvalidRequestBeforeWriting(t *testing.T) {
	for _, req := range []BlankWorkspaceRequest{
		{Preset: "unknown"}, {B0: -3350}, {B0: math.Inf(1)}, {B0: math.NaN()}, {B0: 1e308},
		{FreqGHz: -9.4}, {FreqGHz: math.Inf(1)}, {FreqGHz: math.NaN()}, {FreqGHz: 1e308},
	} {
		req.Dir = t.TempDir()
		if _, err := CreateBlankWorkspace(req); err == nil {
			t.Errorf("invalid request accepted: %+v", req)
		}
		if entries, err := os.ReadDir(req.Dir); err != nil || len(entries) != 0 {
			t.Fatalf("invalid request changed the target directory: %v, %v", entries, err)
		}
	}
}

func TestBlankWorkspaceRefusesAllExistingDestinations(t *testing.T) {
	for _, name := range []string{CanonicalNam, "start.par", "ODF.par", "synth.esr"} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			writeStarterTestFile(t, dir, name, "keep these bytes exactly")
			if _, err := CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir}); !errors.Is(err, os.ErrExist) {
				t.Fatalf("expected collision for %s, got %v", name, err)
			}
			requireStarterTestFiles(t, dir, map[string]string{name: "keep these bytes exactly"})
		})
	}
}

func TestGenerateStarterParManyUsesOwnGrid(t *testing.T) {
	for _, spec := range []struct {
		preset     string
		localG     int
		localShift int
	}{
		{preset: "nitroxide", localG: 12, localShift: 0},
		{preset: "singlet", localG: 10, localShift: 11},
		{preset: "doublet", localG: 10, localShift: 11},
	} {
		t.Run(spec.preset, func(t *testing.T) {
			testMultiStarterCalibration(t, spec.preset, spec.localG, spec.localShift)
		})
	}
}

func testMultiStarterCalibration(t *testing.T, preset string, localG, localShift int) {
	t.Helper()
	dir := t.TempDir()
	const first = "Freq. = 9.4\nSpectr:\n3300 0\n3350 1\n3400 0\n"
	const second = "Freq. = 34\nSpectr:\n12070 0\n12107 1\n12144 0\n"
	writeStarterTestFile(t, dir, "axial.ESR", first)
	if err := os.Mkdir(filepath.Join(dir, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeStarterTestFile(t, dir, "nested/equatorial.esr", second)
	snapshot, err := GenerateStarterPar(StarterParRequest{Dir: dir, Preset: preset})
	if err != nil {
		t.Fatal(err)
	}
	spectra := snapshot.Nam.Tasks[0].Spectra
	if len(spectra) != 2 || spectra[0].ParIn != "axial.par" || spectra[0].SpecIn != "axial.ESR" ||
		spectra[1].ParIn != "nested/equatorial.par" || spectra[1].SpecIn != "nested/equatorial.esr" {
		t.Fatalf("unexpected generated paths: %+v", spectra)
	}
	for i, want := range [][3]float64{{3300, 3400, 9.4}, {12070, 12144, 34}} {
		par, err := odfr.ReadPar(Resolve(dir, spectra[i].ParIn))
		if err != nil {
			t.Fatal(err)
		}
		if par.KeyIparm != i || par.B0+par.FieldI != want[0] || par.B0+par.FieldF != want[1] {
			t.Fatalf("spectrum %d did not use own calibration range: %+v", i, par)
		}
		g := par.Sites[0].G
		freq := par.B0 * (g[0].Value + g[1].Value + g[2].Value) / (3 * gaussPerGHz)
		if math.Abs(freq-want[2]) > 1e-12 {
			t.Fatalf("spectrum %d frequency = %g, want %g", i, freq, want[2])
		}
		if i == 1 && (g[0].Flag != localG || g[1].Flag != 10 || g[2].Flag != 10 || par.Sites[0].Shift.Flag != localShift) {
			t.Fatalf("second spectrum has incorrect local parameters: G=%+v Shift=%+v", g, par.Sites[0].Shift)
		}
	}
	for name, want := range map[string]string{"axial.ESR": first, "nested/equatorial.esr": second} {
		data, err := os.ReadFile(Resolve(dir, name))
		if err != nil || string(data) != want {
			t.Fatalf("source %s has changed: %q, %v", name, data, err)
		}
	}
}

func TestGenerateStarterParRejectsConflictsAndMalformedESRBeforeWriting(t *testing.T) {
	const experiment = "Spectr:\n3300 0\n3350 1\n3400 0\n"
	for _, tc := range []struct {
		name, file, contents, diagnostic string
	}{
		{"existing NAM", "another.nam", "keep", "contains a NAM file"},
		{"existing PAR", "already.par", "keep", "no input PAR files"},
		{"existing ODF", "ODF.par", "keep", "ODF.par"},
		{"reversed later scan", "z.esr", "Spectr:\n3400 0\n3350 1\n3300 0\n", "field must increase"},
		{"unreadable later scan", "z.esr", "malformed header", "Spectr: header missing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			writeStarterTestFile(t, dir, "a.esr", experiment)
			writeStarterTestFile(t, dir, tc.file, tc.contents)
			_, err := GenerateStarterPar(StarterParRequest{Dir: dir})
			if err == nil || !strings.Contains(err.Error(), tc.diagnostic) {
				t.Fatalf("expected error containing %q, got %v", tc.diagnostic, err)
			}
			requireStarterTestFiles(t, dir, map[string]string{"a.esr": experiment, tc.file: tc.contents})
		})
	}
}

func TestCreateExclusiveDoesNotReplaceConcurrentOutput(t *testing.T) {
	dir := t.TempDir()
	path := Resolve(dir, "result.esr")
	type outcome struct {
		data string
		err  error
	}
	done := make(chan outcome, 2)
	for _, data := range []string{"first candidate", "second candidate"} {
		go func(data string) {
			done <- outcome{data, createExclusive(path, []byte(data), 0o644)}
		}(data)
	}
	var winner string
	var conflicts int
	for range 2 {
		result := <-done
		switch {
		case result.err == nil:
			winner = result.data
		case errors.Is(result.err, os.ErrExist):
			conflicts++
		default:
			t.Fatal(result.err)
		}
	}
	if conflicts != 1 || winner == "" {
		t.Fatalf("expected one successful publisher and one conflict, got %d conflicts and %q", conflicts, winner)
	}
	requireStarterTestFiles(t, dir, map[string]string{"result.esr": winner})
}

func writeStarterTestFile(t *testing.T, dir, name, contents string) {
	t.Helper()
	if err := os.WriteFile(Resolve(dir, name), []byte(contents), 0o644); err != nil {
		t.Fatal(err)
	}
}

func requireStarterTestFiles(t *testing.T, dir string, expected map[string]string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != len(expected) {
		t.Fatalf("unexpected directory entries: %v, %v", entries, err)
	}
	for name, want := range expected {
		data, err := os.ReadFile(Resolve(dir, name))
		if err != nil || string(data) != want {
			t.Fatalf("%s changed: %q, %v", name, data, err)
		}
	}
}
