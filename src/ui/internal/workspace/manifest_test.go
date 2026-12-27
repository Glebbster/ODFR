package workspace

import (
	"crypto/sha256"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

func TestRunManifestTaskScope(t *testing.T) {
	stage, dir, cache := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("ODFR_UI_CACHE", cache)
	first := &odfr.ParFile{Kcontrol: 3, B0: 3300, FieldI: -1, FieldF: 1, Sites: []odfr.SiteParams{{Nort: 1}}}
	second := *first
	second.FieldF = 5
	third := second
	third.KeyIparm = 1
	writePAR := func(path string, par *odfr.ParFile) []byte {
		t.Helper()
		data, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		makeFile(t, stage, path, string(data))
		return data
	}
	firstBytes := writePAR("p1.par", first)
	writePAR("p2.par", &second)
	writePAR("p3.par", &third)
	makeFile(t, stage, "x.esr", "input spectrum")
	makeFile(t, stage, "o.par", "1\n0 0 0\n")
	makeFile(t, stage, "weight.dat", "two\nweights\n")
	makeFile(t, stage, "solver.exe", "a solver")
	nam := &odfr.NamFile{Path: filepath.Join(dir, CanonicalNam), Tasks: []odfr.NamTask{
		{OdfIn: "o.par", Spectra: []odfr.NamSpectrum{
			{SpecIn: "x.esr", ParIn: "p1.par", SpecOut: "x.dat"},
			{SpecIn: "x.esr", ParIn: "p2.par", SpecOut: "y.dat"},
			{SpecIn: "x.esr", ParIn: "p3.par", SpecOut: "z.dat"},
		}},
		{Spectra: []odfr.NamSpectrum{{SpecIn: "x.esr", ParIn: "p2.par", SpecOut: "w.dat"}}},
	}}
	startTime := time.Date(2026, 12, 7, 11, 0, 0, 6, time.UTC)
	manifests, err := CaptureRunManifests(stage, nam, "multi", "sample", "calc", 2, filepath.Join(stage, "solver.exe"), startTime)
	if err != nil {
		t.Fatal(err)
	}
	first.Kcontrol = 2
	writePAR("p1.par", first)
	if got := manifests[0]; got.InputHashes["parIn/1"] != digest(firstBytes) ||
		got.InputHashes["specIn/1"] != digest([]byte("input spectrum")) || got.SolverSHA256 != digest([]byte("a solver")) ||
		got.InputHashes["odfIn"] != digest([]byte("1\n0 0 0\n")) || got.StartedAt != startTime.Format(time.RFC3339Nano) ||
		got.WeightSHA256 != digest([]byte("two\nweights\n")) || got.WeightFile != "weight.dat" {
		t.Fatalf("manifest does not record staged input bytes: %+v", got)
	}
	if got := manifests[0].FieldWindow; !slices.Equal(got, []float64{3299, 3301, 3299, 3301, 3299, 3305}) {
		t.Fatalf("task 1 effective windows = %v", got)
	}
	if got := manifests[1].FieldWindow; !slices.Equal(got, []float64{3299, 3305}) {
		t.Fatalf("task 2 effective window = %v", got)
	}
	if err := SaveRunManifests(manifests, "failed", 7, startTime.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	labeled, err := ApplyLabel(nam, "sample")
	if err != nil {
		t.Fatal(err)
	}
	model := StartPath(nam.Tasks[1].Spectra[0], labeled.Tasks[1].Spectra[0], "sample", true)
	makeFile(t, dir, model, "an archived model")
	installed := map[string][sha256.Size]byte{model: sha256.Sum256([]byte("an archived model"))}
	if err := IndexRunManifests(dir, nam, labeled, manifests, installed); err == nil {
		t.Fatal("indexing a failed run succeeded")
	}
	if got := LoadRunManifest(dir, nam, "sample", 1, false); got != nil {
		t.Fatalf("failed run claimed an archived model: %+v", got)
	}
	// Publish a later job for the same task while the failed manifest remains.
	for i := range manifests {
		manifests[i].JobID = "later"
	}
	if err := SaveRunManifests(manifests, "complete", 0, startTime.Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := IndexRunManifests(dir, nam, labeled, manifests, installed); err != nil {
		t.Fatal(err)
	}
	if got := LoadRunManifest(dir, nam, "sample", 1, false); got == nil || got.Task != 1 || got.JobID != "later" ||
		!slices.Equal(got.FieldWindow, []float64{3299, 3305}) || got.Ranks != 2 || got.ExitCode != 0 {
		t.Fatalf("wrong second task manifest: %+v", got)
	}
	if got := LoadRunManifest(dir, nam, "sample", 0, false); got != nil {
		t.Fatalf("unpublished task inherited provenance: %+v", got)
	}
	cache, err = config.CacheDir()
	if err != nil {
		t.Fatal(err)
	}
	for _, job := range []string{"multi", "later"} {
		if _, err := os.Stat(filepath.Join(cache, "runs", job, "manifest.json")); err != nil {
			t.Fatal(err)
		}
	}
}
