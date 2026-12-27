package app

import (
	"os"
	"path/filepath"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestDraftCacheRoundTripStaysOutsideWorkspace(t *testing.T) {
	cacheDir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", cacheDir)

	workDir := t.TempDir()
	svc := NewService(nil, nil)
	nam := &odfr.NamFile{
		Path: "namODFR.nam",
		Tasks: []odfr.NamTask{{
			Index: 1,
			OdfIn: "ODF.par",
			Spectra: []odfr.NamSpectrum{{
				ParIn: "start.par", SpecIn: "hgo.esr", ParOut: "res.par", SpecOut: "res.dat",
			}},
		}},
	}
	par := &odfr.ParFile{Path: "start.par", Kcontrol: 3, Nfld: 1024, B0: 3355.5}
	odf := &odfr.OdfFile{Path: "ODF.par", OdfType: 0}
	tasks := []TaskInputs{{Pars: []*odfr.ParFile{par}, Odf: odf}}

	gotEmpty, err := svc.LoadDraftCache(workDir, "namODFR.nam")
	if err != nil || gotEmpty != nil {
		t.Fatalf("expected nil draft before save, got (%v, %v)", gotEmpty, err)
	}

	if err := svc.SaveDraftCache(SaveDraftRequest{
		Dir:       workDir,
		NamPath:   "namODFR.nam",
		Revision:  "rev-1",
		StepCount: 3,
		LastLabel: "Shift · Сайт 1",
		Nam:       nam,
		Tasks:     tasks,
	}); err != nil {
		t.Fatalf("SaveDraftCache: %v", err)
	}

	// Verify ZERO files or hidden folders were created inside the user's workspace directory!
	entries, err := os.ReadDir(workDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("workspace directory must remain completely untouched, found %d entries", len(entries))
	}

	loaded, err := svc.LoadDraftCache(workDir, "namODFR.nam")
	if err != nil || loaded == nil {
		t.Fatalf("LoadDraftCache: (%v, %v)", loaded, err)
	}
	if loaded.Revision != "rev-1" || loaded.StepCount != 3 || loaded.LastLabel != "Shift · Сайт 1" {
		t.Fatalf("unexpected draft metadata: %+v", loaded)
	}
	if len(loaded.Tasks) != 1 || len(loaded.Tasks[0].Pars) != 1 || loaded.Tasks[0].Pars[0].B0 != 3355.5 {
		t.Fatalf("unexpected draft tasks: %+v", loaded.Tasks)
	}

	// Verify corrupt file degrades gracefully to (nil, nil)
	draftFiles, err := filepath.Glob(filepath.Join(cacheDir, "ODFR5-UI", "drafts", "*.json"))
	if err != nil || len(draftFiles) != 1 {
		t.Fatalf("expected 1 draft file in cache, got %v (%v)", draftFiles, err)
	}
	if err := os.WriteFile(draftFiles[0], []byte("{corrupt"), 0o600); err != nil {
		t.Fatal(err)
	}
	if corrupt, err := svc.LoadDraftCache(workDir, "namODFR.nam"); err != nil || corrupt != nil {
		t.Fatalf("expected corrupt draft to return (nil, nil), got (%v, %v)", corrupt, err)
	}

	// Clear removes cleanly and is idempotent
	if err := svc.ClearDraftCache(workDir, "namODFR.nam"); err != nil {
		t.Fatalf("ClearDraftCache: %v", err)
	}
	if err := svc.ClearDraftCache(workDir, "namODFR.nam"); err != nil {
		t.Fatalf("second ClearDraftCache should be idempotent: %v", err)
	}
}

func TestBuildNamWorkspacePreservesPendingRecoveryDraft(t *testing.T) {
	cacheDir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", cacheDir)

	workDir := t.TempDir()
	svc := NewService(nil, nil)
	if _, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: workDir, Preset: "singlet", FreqGHz: 9.42}); err != nil {
		t.Fatalf("CreateBlankWorkspace: %v", err)
	}
	opened, err := svc.OpenWorkspace(workDir, "")
	if err != nil || opened.Nam == nil {
		t.Fatalf("OpenWorkspace: (%v, %v)", opened, err)
	}

	// Simulate an unreviewed pending recovery draft A stored in CacheDir before opening Task Builder.
	draftTasks := make([]TaskInputs, len(opened.Tasks))
	for i, tk := range opened.Tasks {
		draftTasks[i] = TaskInputs{Pars: tk.Pars, Odf: tk.Odf}
	}
	if err := svc.SaveDraftCache(SaveDraftRequest{
		Dir:       workDir,
		NamPath:   opened.Nam.Path,
		Revision:  opened.Revision,
		StepCount: 2,
		LastLabel: "pending-recovery-A",
		Nam:       opened.Nam,
		Tasks:     draftTasks,
	}); err != nil {
		t.Fatalf("SaveDraftCache: %v", err)
	}

	// Update NAM through BuildNamWorkspace (B1): must NOT silently delete cached draft A.
	updatedNam := *opened.Nam
	updatedNam.Tasks = append([]odfr.NamTask(nil), opened.Nam.Tasks...)
	updatedNam.Tasks[0].OdfOut = "ODFres_updated.par"
	if _, err := svc.BuildNamWorkspace(BuildNamRequest{
		Dir:           workDir,
		NamFilename:   "namODFR.nam",
		OverwriteNam:  true,
		CreateBackup:  true,
		Nam:           updatedNam,
		ParSourceMode: "none",
	}); err != nil {
		t.Fatalf("BuildNamWorkspace: %v", err)
	}

	stillCached, err := svc.LoadDraftCache(workDir, opened.Nam.Path)
	if err != nil {
		t.Fatalf("LoadDraftCache: %v", err)
	}
	if stillCached == nil || stillCached.LastLabel != "pending-recovery-A" {
		t.Fatalf("B1: BuildNamWorkspace must preserve unreviewed pending recovery draft, got %+v", stillCached)
	}
}
