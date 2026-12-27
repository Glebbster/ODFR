package runner

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestStopCheckpointSeparatesAcceptedMultiSpectrumFromRaw(t *testing.T) {
	dir := t.TempDir()
	write := func(basename, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, basename), []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var accepted Event
	watcher := newStepWatcher(dir, false, []int{2}, func(event Event) { accepted = event })
	watcher.logLine("Simulation 1:")
	first := []string{makeTempDat(1, 3, 5, 6, 3, 0.1), makeTempDat(2, 3, 5, 6, 3, 0.2)}
	for i, contents := range first {
		write(tempDatName(i+1), contents)
	}
	watcher.poll()
	if accepted.Step == nil || len(accepted.Step.Spectra) != 2 {
		t.Fatal("expected a complete two-spectrum step")
	}
	// An in-flight solver evaluation can replace the same names without
	// delivering another step before the stop.
	later := []string{makeTempDat(1, 3, 3, 4, 3, 0.3), makeTempDat(2, 3, 3, 4, 3, 0.4)}
	for i, contents := range later {
		write(tempDatName(i+1), contents)
	}
	diagnostic := readCheckpoint(dir, nil)
	checkpoint, saved, err := preserveCheckpoint(dir, accepted.StepPath, diagnostic, accepted.stepFiles)
	if err != nil || saved != filepath.Join(checkpoint, "accepted", "temp 1.dat") {
		t.Fatalf("expected immutable recovery path, got %q: %v", saved, err)
	}
	recovered := recoveredStep(accepted, saved)
	for i, contents := range first {
		name := tempDatName(i + 1)
		path := filepath.Join(filepath.Dir(saved), name)
		if !bytes.Equal(mustRead(t, path), []byte(contents)) || !bytes.Equal(mustRead(t, filepath.Join(checkpoint, name)), []byte(later[i])) {
			t.Fatalf("accepted and raw bytes were mixed for %s", name)
		}
		curve, err := odfr.ReadODFRDat(path)
		if err != nil || !slices.Equal(curve.SmodTotal, recovered.Step.Spectra[i].SmodTotal) || recovered.Step.Spectra[i].Path != path {
			t.Fatalf("recovered event and file disagree for %s: %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "optimization_steps")); !os.IsNotExist(err) {
		t.Fatalf("default recovery requires no optimization_steps: %v", err)
	}

	// A failed write of any member must not mark a partial snapshot as verified.
	accepted.stepFiles[filepath.Join("missing-directory", "temp 2.dat")] = []byte(first[1])
	checkpoint, saved, err = preserveCheckpoint(dir, accepted.StepPath, diagnostic, accepted.stepFiles)
	if err == nil || saved != "" || !bytes.Equal(mustRead(t, filepath.Join(checkpoint, "temp 1.dat")), []byte(later[0])) {
		t.Fatalf("failed accepted write exposed a verified path or lost raw diagnostics: %q, %v", saved, err)
	}
	frame := recoveredStep(accepted, saved)
	if frame.StepPath != "" || frame.Step.Path != "" || frame.Step.Spectra[0].Path != "" || accepted.Step.Spectra[0].Path == "" {
		t.Fatal("failed accepted write exposed a raw path or changed the original event")
	}
}
