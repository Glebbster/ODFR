package workspace

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestMinpackHistoryBelongsToOfficialResult(t *testing.T) {
	fixture := os.Getenv("ODFR_UI_MINPACK_NATIVE_DIR")
	if fixture == "" {
		t.Skip("set ODFR_UI_MINPACK_NATIVE_DIR to a completed native HGO MINPACK fixture")
	}
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	for _, name := range []string{"namODFR.nam", "uglerodnik.par", "ODF.par", "final1.par", "ODFres.par", "final1.dat", "history"} {
		data, err := os.ReadFile(filepath.Join(fixture, name))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	nam, err := odfr.ReadNam(filepath.Join(dir, "namODFR.nam"))
	if err != nil {
		t.Fatal(err)
	}

	load := func(t *testing.T, want bool) {
		t.Helper()
		got, err := LoadRunResult(dir, nam, "", 0)
		if err != nil || got.Summary.HasCovariance != want || (got.Covariance != nil) != want {
			t.Fatalf("expected covariance=%v for official result: %v %v", want, got.Summary, err)
		}
		if want && (len(got.Covariance.Sigmas) != 15 || len(got.Covariance.StrongCorrelations) != 17) {
			t.Fatalf("incomplete HGO covariance: %+v", got.Covariance)
		}
	}
	load(t, true)

	rawHistory, err := os.ReadFile(filepath.Join(fixture, "history"))
	if err != nil {
		t.Fatal(err)
	}
	writeHistory := func(text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, "history"), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, test := range []struct{ name, old, updated string }{
		{"another spectrum output", "final1.dat", "unrelated.dat"},
		{"another task", "Simulation   1:", "Simulation   2:"},
		{"different final unweighted loss", "SSE_UNW= 7.053007E-01", "SSE_UNW= 8.053007E-01"},
	} {
		t.Run(test.name, func(t *testing.T) {
			text := strings.ReplaceAll(string(rawHistory), test.old, test.updated)
			if text == string(rawHistory) {
				t.Fatalf("fixture is missing %q", test.old)
			}
			writeHistory(text)
			load(t, false)
		})
	}
	writeHistory(string(rawHistory))
	path := filepath.Join(dir, "final1.dat")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	failed := strings.Replace(string(data), "X vector convergence", "Max iterations reached", 1)
	if err := os.WriteFile(path, []byte(failed), 0o644); err != nil {
		t.Fatal(err)
	}
	load(t, false)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	load(t, true)
}
