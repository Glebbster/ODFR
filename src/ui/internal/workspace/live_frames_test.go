package workspace

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestLiveFrameCacheIdentityAndInvalidation(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	nam := &odfr.NamFile{Path: "chosen.nam", Tasks: []odfr.NamTask{{Spectra: []odfr.NamSpectrum{
		{SpecOut: "a.dat"}, {SpecOut: "b.dat"},
	}}}}
	const label = "fit"
	task := nam.Tasks[0]
	resultPath := filepath.Join(dir, "a.dat")
	if err := os.WriteFile(resultPath, []byte("initial result"), 0600); err != nil {
		t.Fatal(err)
	}
	frame := LiveFrame{Iteration: 3, Spectra: []LiveCurve{
		{Hmod: []float64{3300}, SmodTotal: []float64{0.25}},
		{Hmod: []float64{3350, 3360}, SmodTotal: []float64{0.125, -0.75}},
	}}
	meta := fitMetadata{LossHistory: []LossPoint{{Iter: 3, SSEW: 0.1}}}
	if err := saveFitMetadata(dir, nam, task, label, 0, meta, []LiveFrame{frame}); err != nil {
		t.Fatal(err)
	}
	loaded := LoadLiveFrames(dir, nam, task, label, 0, 1)
	if len(loaded) != 1 || loaded[0].Iteration != 3 || !slices.Equal(loaded[0].Hmod, frame.Spectra[1].Hmod) ||
		!slices.Equal(loaded[0].SmodTotal, frame.Spectra[1].SmodTotal) {
		t.Fatalf("wrong model points for spectrum 2: %+v", loaded)
	}
	otherNam := *nam
	otherNam.Path = "other.nam"
	if len(LoadLiveFrames(dir, &otherNam, task, label, 0, 1)) != 0 ||
		len(LoadLiveFrames(dir, nam, task, "other", 0, 1)) != 0 ||
		len(LoadLiveFrames(dir, nam, task, label, 1, 1)) != 0 ||
		len(LoadLiveFrames(t.TempDir(), nam, task, label, 0, 1)) != 0 ||
		len(LoadLiveFrames(dir, nam, task, label, 0, 2)) != 0 {
		t.Fatal("cache entry leaked to another workspace, NAM, label, task or spectrum")
	}
	metaPath, err := runCachePath(dir, nam.Path, label, 0)
	if err != nil {
		t.Fatal(err)
	}
	path := liveFramesPath(metaPath)
	prior, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// A new fit under the same label can publish byte-identical result files.
	frame.Iteration = 9
	if err := saveFitMetadata(dir, nam, task, label, 0, meta, []LiveFrame{frame}); err != nil {
		t.Fatal(err)
	}
	if loaded := LoadLiveFrames(dir, nam, task, label, 0, 1); len(loaded) != 1 || loaded[0].Iteration != 9 {
		t.Fatalf("expected the new archive under the reused label, got %+v", loaded)
	}
	if err := os.WriteFile(path, prior, 0600); err != nil {
		t.Fatal(err)
	}
	if got := LoadLiveFrames(dir, nam, task, label, 0, 1); got != nil {
		t.Fatal("new metadata exposed the old live archive despite the new publication")
	}
	if err := saveFitMetadata(dir, nam, task, label, 0, meta, []LiveFrame{frame}); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(resultPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(resultPath, []byte("changed result"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(resultPath, before.ModTime(), before.ModTime()); err != nil {
		t.Fatal(err)
	}
	if got := LoadLiveFrames(dir, nam, task, label, 0, 1); got != nil {
		t.Fatal("edited result exposed a stale live archive")
	}
}
