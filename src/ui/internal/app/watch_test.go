package app

import (
	"crypto/sha256"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func watchFixture(t *testing.T) (*Service, *WorkspaceSnapshot) {
	t.Helper()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	svc := &Service{}
	snapshot, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: t.TempDir(), Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.WatchRevision == "" || snapshot.WatchRevision == snapshot.Revision {
		t.Fatalf("invalid watcher token %q for editor revision %q", snapshot.WatchRevision, snapshot.Revision)
	}
	return svc, snapshot
}

func writeWatchFixture(t *testing.T, dir, name string, data []byte) string {
	t.Helper()
	path := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func checkWatchFiles(t *testing.T, svc *Service, s *WorkspaceSnapshot, revision string, names ...string) *ExternalChangeStatus {
	t.Helper()
	status, err := svc.CheckExternalChanges(s.Dir, s.Nam.Path, revision)
	if err != nil || status.Changed != (len(names) != 0) || status.CurrentRevision == "" || !slices.Equal(status.ChangedFiles, names) {
		t.Fatalf("check from %q = %+v, %v, want %v", revision, status, err, names)
	}
	return status
}

func TestExternalChangesTracksInputsAndOutputLifecycles(t *testing.T) {
	svc, s := watchFixture(t)
	checkWatchFiles(t, svc, s, s.WatchRevision)
	checkWatchFiles(t, svc, s, s.Revision)
	writeWatchFixture(t, s.Dir, "start.par", []byte("damaged PAR"))
	writeWatchFixture(t, s.Dir, "synth.esr", []byte("external ESR"))
	writeWatchFixture(t, s.Dir, "weight", []byte("1\n"))
	writeWatchFixture(t, s.Dir, "weight.dat", []byte("2\n"))
	first := checkWatchFiles(t, svc, s, s.Revision, "start.par", "synth.esr", "weight", "weight.dat")
	// A repeated check must see the same changes until it advances its token.
	checkWatchFiles(t, svc, s, s.Revision, "start.par", "synth.esr", "weight", "weight.dat")
	checkWatchFiles(t, svc, s, first.CurrentRevision)
	writeWatchFixture(t, s.Dir, "res.dat", []byte("model"))
	writeWatchFixture(t, s.Dir, "label_start.dat", []byte("start"))
	writeWatchFixture(t, s.Dir, "par-only_res.par", []byte("params"))
	writeWatchFixture(t, s.Dir, "temp 1.dat", []byte("ignored"))
	startFile := filepath.Join(s.Dir, "synth.esr")
	if err := os.Remove(startFile); err != nil {
		t.Fatal(err)
	}
	second := checkWatchFiles(t, svc, s, first.CurrentRevision, "label_start.dat", "par-only_res.par", "res.dat", "synth.esr")
	if err := os.Remove(filepath.Join(s.Dir, "par-only_res.par")); err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, second.CurrentRevision, "par-only_res.par")
}

func TestExternalChangesHashesContentWithSameSizeAndMtime(t *testing.T) {
	svc, s := watchFixture(t)
	path := writeWatchFixture(t, s.Dir, "weight.dat", []byte("1\n"))
	first := checkWatchFiles(t, svc, s, s.WatchRevision, "weight.dat")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	writeWatchFixture(t, s.Dir, "weight.dat", []byte("2\n"))
	if err := os.Chtimes(path, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, first.CurrentRevision, "weight.dat")
}

func TestExternalChangesHandlesMalformedAndDeletedNam(t *testing.T) {
	svc, s := watchFixture(t)
	writeWatchFixture(t, s.Dir, "namODFR.nam", []byte("broken NAM"))
	writeWatchFixture(t, s.Dir, "ODF.par", []byte("changed ODF"))
	changed := checkWatchFiles(t, svc, s, s.WatchRevision, "ODF.par", "namODFR.nam")
	if err := os.Remove(s.Nam.Path); err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, changed.CurrentRevision, "namODFR.nam")
}

func TestExternalChangesSaveConfirmsOnlyOwnWrites(t *testing.T) {
	svc, s := watchFixture(t)
	req := fromSnapshot(t, s)
	req.Tasks[0].Pars[0].Sites[0].Content.Value += 0.125
	writeWatchFixture(t, s.Dir, "synth.esr", []byte("external ESR"))
	saved, err := svc.SaveWorkspace(req)
	if err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision, "synth.esr")
	checkWatchFiles(t, svc, saved, saved.WatchRevision, "synth.esr")
	req.Revision = saved.WatchRevision
	if _, err := svc.SaveWorkspace(req); ErrorDetails(err) == nil || ErrorDetails(err).Code != "revision_conflict" {
		t.Fatalf("watcher token used for an editor save: %v", err)
	}
}

func TestExternalChangesOwnNamEditTracksNewInputsAndNestedOutputs(t *testing.T) {
	svc, s := watchFixture(t)
	req := fromSnapshot(t, s)
	writeWatchFixture(t, s.Dir, "attached.esr", []byte("first version"))
	req.Nam.Tasks[0].Spectra[0].SpecIn = "attached.esr"
	req.Nam.Tasks[0].Spectra[0].SpecOut = "models/res.dat"
	req.Nam.Tasks[0].Spectra[0].ParOut = "models/res.par"
	req.Nam.Tasks[0].OdfOut = "models/ODFres.par"
	saved, err := svc.SaveWorkspace(req)
	if err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision)
	checkWatchFiles(t, svc, saved, saved.WatchRevision)
	writeWatchFixture(t, s.Dir, "attached.esr", []byte("external edit"))
	writeWatchFixture(t, s.Dir, "models/new-label/res.par", []byte("external result"))
	checkWatchFiles(t, svc, saved, saved.WatchRevision, "attached.esr", "models/new-label/res.par")
}

func TestExternalChangesUsesExactOwnPublicationBytes(t *testing.T) {
	svc, s := watchFixture(t)
	own := []byte("published model")
	path := writeWatchFixture(t, s.Dir, "new-label_res.dat", own)
	svc.ioMu.Lock()
	svc.watcher.acknowledge(watchFingerprints{path: sha256.Sum256(own)})
	svc.ioMu.Unlock()
	checkWatchFiles(t, svc, s, s.WatchRevision)

	path = writeWatchFixture(t, s.Dir, "other-label_res.dat", []byte("external replacement"))
	svc.ioMu.Lock()
	svc.watcher.acknowledge(watchFingerprints{path: sha256.Sum256(own)})
	svc.ioMu.Unlock()
	checkWatchFiles(t, svc, s, s.WatchRevision, "other-label_res.dat")

	path = writeWatchFixture(t, s.Dir, "deleted-label_res.dat", own)
	svc.ioMu.Lock()
	svc.watcher.acknowledge(watchFingerprints{path: sha256.Sum256(own)})
	svc.ioMu.Unlock()
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision, "deleted-label_res.dat", "other-label_res.dat")
}

func TestExternalChangesWithoutBaselineUsesNoInventedPaths(t *testing.T) {
	_, s := watchFixture(t)
	svc := &Service{}
	status, err := svc.CheckExternalChanges(s.Dir, s.Nam.Path, s.WatchRevision)
	if err != nil || !status.Changed || len(status.ChangedFiles) != 0 || status.CurrentRevision == "" {
		t.Fatalf("unknown revision: %+v, %v", status, err)
	}
	checkWatchFiles(t, svc, s, status.CurrentRevision)
}

func TestExternalChangesInspectsDuringWorkspaceLease(t *testing.T) {
	svc, s := watchFixture(t)
	unlock, err := workspace.Lock(s.Dir)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	writeWatchFixture(t, s.Dir, "weight", []byte("3\n"))
	type watchResult struct {
		status *ExternalChangeStatus
		err    error
	}
	done := make(chan watchResult, 1)
	go func() {
		status, err := svc.CheckExternalChanges(s.Dir, s.Nam.Path, s.WatchRevision)
		done <- watchResult{status, err}
	}()
	select {
	case result := <-done:
		if result.err != nil || result.status == nil || !slices.Equal(result.status.ChangedFiles, []string{"weight"}) {
			t.Fatalf("check during workspace lease: %+v, %v", result.status, result.err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("external check waited for the workspace lease")
	}
}

func TestExternalChangesAcknowledgesWeightAndGenericExport(t *testing.T) {
	svc, s := watchFixture(t)
	weights := make([]float64, s.Tasks[0].Pars[0].Nfld)
	if _, err := svc.SaveWeights(s.Dir, s.Nam.Path, 0, [][]float64{weights}); err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision)
	writeWatchFixture(t, s.Dir, "weight.dat", []byte("external weight"))
	if _, err := svc.SaveExport("exported DAT", false, func() (string, error) {
		return filepath.Join(s.Dir, "new-label_res.dat"), nil
	}); err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision, "weight.dat")
}

func TestExternalChangesAcknowledgesPreparedEsrAndOwnNam(t *testing.T) {
	svc, s := watchFixture(t)
	raw := writeWatchFixture(t, t.TempDir(), "raw.txt", []byte("3300 1\n3310 2\n3320 -1\n3330 0.5\n"))
	writeWatchFixture(t, s.Dir, "weight.dat", []byte("external weight"))
	req := SavePreparedEsrRequest{
		Dir: s.Dir, NamPath: s.Nam.Path, SourcePath: raw, YCol: 1,
		SaveMode: "new", NewFilename: "prepared.esr", AttachToNam: true,
		Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
	}
	prepared, err := svc.SavePreparedEsr(req)
	if err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision, "weight.dat")
	checkWatchFiles(t, svc, prepared.Workspace, prepared.Workspace.WatchRevision, "weight.dat")
	req.SaveMode, req.SourcePath, req.Options.Invert = "replace", prepared.Filename, true
	replaced, err := svc.SavePreparedEsr(req)
	if err != nil {
		t.Fatal(err)
	}
	checkWatchFiles(t, svc, s, s.WatchRevision, "weight.dat")
	checkWatchFiles(t, svc, replaced.Workspace, replaced.Workspace.WatchRevision, "weight.dat")
}
