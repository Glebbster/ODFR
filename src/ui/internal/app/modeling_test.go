package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

var (
	fakeModelingSolverOnce sync.Once
	fakeModelingSolverPath string
	fakeModelingSolverErr  error
)

// compileFakeModelingSolver builds a tiny deterministic Go fake solver that parses
// namODFR.nam in its working directory, reads each task's PAR/ESR, and writes
// SpecOut, ParOut, OdfOut, and auxiliary G1<OdfOut> files so tests run quickly
// and unconditionally without requiring Fortran binaries.
func compileFakeModelingSolver(t *testing.T) string {
	t.Helper()
	fakeModelingSolverOnce.Do(func() {
		dir, err := os.MkdirTemp("", "odfr-fake-solver-*")
		if err != nil {
			fakeModelingSolverErr = err
			return
		}
		src := filepath.Join(dir, "main.go")
		code := `package main

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func extractQuoted(line string) []string {
	var out []string
	for {
		i := strings.IndexByte(line, '\'')
		if i < 0 {
			break
		}
		rest := line[i+1:]
		j := strings.IndexByte(rest, '\'')
		if j < 0 {
			break
		}
		out = append(out, rest[:j])
		line = rest[j+1:]
	}
	return out
}

func main() {
	data, err := os.ReadFile("namODFR.nam")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	sc := bufio.NewScanner(strings.NewReader(string(data)))
	var curOdfIn, curOdfOut string
	flushOdf := func() {
		if curOdfOut == "" {
			return
		}
		if odfBytes, err := os.ReadFile(curOdfIn); err == nil {
			_ = os.WriteFile(curOdfOut, odfBytes, 0o644)
		} else {
			_ = os.WriteFile(curOdfOut, []byte(" 1 1 0\n 0  1.000000\n"), 0o644)
		}
		// Write G1 auxiliary ODF output just like Fortran ODFwrite does.
		_ = os.WriteFile("G1"+curOdfOut, []byte("aux-g1-odf\n"), 0o644)
		curOdfIn, curOdfOut = "", ""
	}
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "!") {
			continue
		}
		quoted := extractQuoted(line)
		if len(quoted) == 2 {
			flushOdf()
			curOdfIn, curOdfOut = quoted[0], quoted[1]
			continue
		}
		if len(quoted) >= 4 {
			parIn, parOut, specIn, specOut := quoted[0], quoted[1], quoted[2], quoted[3]
			parBytes, err := os.ReadFile(parIn)
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(2)
			}
			if parOut != "" {
				_ = os.MkdirAll(filepath.Dir(parOut), 0o755)
				if err := os.WriteFile(parOut, parBytes, 0o644); err != nil {
					fmt.Fprintln(os.Stderr, err)
					os.Exit(3)
				}
			}
			var sum int
			for _, b := range parBytes {
				sum += int(b)
			}
			sse := 0.125 + float64(sum%97)*0.001
			if specOut != "" {
				_ = os.MkdirAll(filepath.Dir(specOut), 0o755)
				dat := fmt.Sprintf(" ODFR5, %-15s, %-15s, %-15s\nC SSE_W= %.6E SSE_UNW= %.6E RED_W= 1.0 RED_UNW= 1.0\nHexp, Sexp, Hmod, Smod\n3300.0 0.10 3300.0 0.09\n3350.0 0.50 3350.0 0.48\n3400.0 -0.40 3400.0 -0.39\n",
					specIn, parIn, curOdfIn, sse, sse*1.1)
				if err := os.WriteFile(specOut, []byte(dat), 0o644); err != nil {
					fmt.Fprintln(os.Stderr, err)
					os.Exit(4)
				}
			}
		}
	}
	flushOdf()
}
`
		if err := os.WriteFile(src, []byte(code), 0o644); err != nil {
			fakeModelingSolverErr = err
			return
		}
		bin := filepath.Join(dir, "fake_odfr")
		if runtime.GOOS == "windows" {
			bin += ".exe"
		}
		cmd := exec.Command("go", "build", "-o", bin, src)
		if out, err := cmd.CombinedOutput(); err != nil {
			fakeModelingSolverErr = fmt.Errorf("build fake solver: %v: %s", err, string(out))
			return
		}
		fakeModelingSolverPath = bin
	})
	if fakeModelingSolverErr != nil {
		t.Fatalf("fake solver setup failed: %v", fakeModelingSolverErr)
	}
	return fakeModelingSolverPath
}

func sha256File(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func snapshotRootHashes(t *testing.T, dir string) map[string]string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	hashes := make(map[string]string)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		hashes[entry.Name()] = sha256File(t, filepath.Join(dir, entry.Name()))
	}
	return hashes
}

func assertRootUnchanged(t *testing.T, dir string, before map[string]string) {
	t.Helper()
	after := snapshotRootHashes(t, dir)
	if len(after) != len(before) {
		t.Fatalf("root file set changed!\nbefore: %v\nafter:  %v", before, after)
	}
	for name, want := range before {
		if got := after[name]; got != want {
			t.Fatalf("root file %q changed (before=%s after=%s)", name, want, got)
		}
	}
}

func waitFinished(t *testing.T, ch <-chan map[string]any) map[string]any {
	t.Helper()
	select {
	case ev := <-ch:
		return ev
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for run:finished")
		return nil
	}
}

func TestModelingCreateOpenSaveAndRootImmutability(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	dir := t.TempDir()
	svc := NewService(t.Context(), nil)
	base, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}
	// Seed root artifacts that must remain byte-for-byte untouched.
	for name, content := range map[string]string{
		"res.par":  "existing root res.par\n",
		"res.dat":  "existing root res.dat\n",
		"weight":   "1.0\n",
		"history":  "legacy history\n",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	base, err = svc.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	rootBefore := snapshotRootHashes(t, dir)

	// Modify draft PAR in memory (without saving to root!) and create managed modeling hyp1.
	draftPar := *base.Tasks[0].Pars[0]
	draftPar.Sites = append([]odfr.SiteParams(nil), draftPar.Sites...)
	draftPar.Sites[0].G[0].Value = 2.01234
	draftPar.Sites[0].G[0].Flag = 1

	created, err := svc.CreateModeling(CreateModelingRequest{
		Dir:         dir,
		NamPath:     base.Nam.Path,
		Name:        "hyp1",
		SourceLabel: "",
		OriginKind:  "draft",
		Revision:    base.Revision,
		Tasks:       []TaskInputs{{Pars: []*odfr.ParFile{&draftPar}, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatalf("CreateModeling: %v", err)
	}
	if !created.ActiveManaged || created.ActiveLabel != "hyp1" || created.ActiveModelID == "" {
		t.Fatalf("unexpected created modeling snapshot metadata: %+v", created)
	}
	if created.Tasks[0].Pars[0].Sites[0].G[0].Value != 2.01234 {
		t.Fatalf("created modeling did not persist draft g_xx: %v", created.Tasks[0].Pars[0].Sites[0].G[0].Value)
	}
	assertRootUnchanged(t, dir, rootBefore)

	// Duplicate creation fails with coded modeling_exists.
	_, err = svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "hyp1", Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&draftPar}, Odf: base.Tasks[0].Odf}},
	})
	if details := ErrorDetails(err); details == nil || details.Code != "modeling_exists" {
		t.Fatalf("duplicate CreateModeling error = %v (%+v), want modeling_exists", err, details)
	}

	// Opening nonexistent modeling fails with coded modeling_not_found.
	_, err = svc.OpenModeling(dir, base.Nam.Path, "does-not-exist")
	if details := ErrorDetails(err); details == nil || details.Code != "modeling_not_found" {
		t.Fatalf("missing OpenModeling error = %v (%+v), want modeling_not_found", err, details)
	}

	// Stale revision fails with coded revision_conflict.
	_, err = svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "hyp_stale", Revision: "stale-rev",
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&draftPar}, Odf: base.Tasks[0].Odf}},
	})
	if details := ErrorDetails(err); details == nil || details.Code != "revision_conflict" {
		t.Fatalf("stale CreateModeling error = %v (%+v), want revision_conflict", err, details)
	}

	// Saving edits to hyp1 updates runs/hyp1/start.par only and leaves root untouched.
	editedPar := *created.Tasks[0].Pars[0]
	editedPar.Sites = append([]odfr.SiteParams(nil), editedPar.Sites...)
	editedPar.Sites[0].G[0].Value = 2.04567
	saved, err := svc.SaveWorkspace(SaveRequest{
		Dir:      dir,
		Label:    "hyp1",
		Nam:      created.Nam,
		Revision: created.Revision,
		Tasks:    []TaskInputs{{Pars: []*odfr.ParFile{&editedPar}, Odf: created.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatalf("SaveWorkspace(hyp1): %v", err)
	}
	if !saved.ActiveManaged || saved.ActiveLabel != "hyp1" || saved.Tasks[0].Pars[0].Sites[0].G[0].Value != 2.04567 {
		t.Fatalf("SaveWorkspace(hyp1) returned unexpected snapshot: %+v", saved)
	}
	assertRootUnchanged(t, dir, rootBefore)

	// Clearing cache entirely must still allow discovering & reopening hyp1 from runs/hyp1/odfr-modeling.json.
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	reopened, err := svc.OpenModeling(dir, base.Nam.Path, "hyp1")
	if err != nil {
		t.Fatalf("OpenModeling after cache clear: %v", err)
	}
	if reopened.ActiveModelID != created.ActiveModelID || reopened.Tasks[0].Pars[0].Sites[0].G[0].Value != 2.04567 {
		t.Fatalf("reopened modeling mismatch: %+v", reopened)
	}
	if !slices.Contains(reopened.Labels, "hyp1") {
		t.Fatalf("reopened.Labels missing hyp1: %v", reopened.Labels)
	}
}

func TestModelingConflictingSharedInputEditAtomicRollback(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	svc := NewService(t.Context(), nil)
	base, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}
	// Duplicate spectrum entry pointing to the SAME physical start.par.
	nam := *base.Nam
	nam.Tasks = append([]odfr.NamTask(nil), base.Nam.Tasks...)
	nam.Tasks[0].Spectra = append([]odfr.NamSpectrum(nil), base.Nam.Tasks[0].Spectra...)
	sp2 := nam.Tasks[0].Spectra[0]
	sp2.ParOut = "res2.par"
	sp2.SpecOut = "res2.dat"
	nam.Tasks[0].Spectra = append(nam.Tasks[0].Spectra, sp2)
	namBytes, err := odfr.MarshalNam(&nam)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base.Nam.Path, namBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	snap, err := svc.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	p1 := *snap.Tasks[0].Pars[0]
	p2 := *snap.Tasks[0].Pars[1]
	p1.Sites = append([]odfr.SiteParams(nil), p1.Sites...)
	p2.Sites = append([]odfr.SiteParams(nil), p2.Sites...)
	p1.Sites[0].G[0].Value = 2.01
	p2.Sites[0].G[0].Value = 2.02 // Conflicting edit to the same physical file!
	_, err = svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: snap.Nam.Path, Name: "conflict_hyp", Revision: snap.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&p1, &p2}, Odf: snap.Tasks[0].Odf}},
	})
	if err == nil || !strings.Contains(err.Error(), "conflicting edits") {
		t.Fatalf("expected conflicting edits error, got %v", err)
	}
	// Ensure zero leftover staging or target directories exist under runs/.
	if entries, err := os.ReadDir(filepath.Join(dir, workspace.ManagedRunsDir)); err == nil && len(entries) > 0 {
		t.Fatalf("leftover entries after rollback: %+v", entries)
	}
}

func TestModelingDraftCacheAndWatcherIsolation(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	svc := NewService(t.Context(), nil)
	base, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}
	hyp1, err := svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "hyp1", Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: base.Tasks[0].Pars, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}
	hyp2, err := svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "hyp2", Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: base.Tasks[0].Pars, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}

	// Independent draft caches across base, hyp1, and hyp2.
	for _, item := range []struct {
		modelID string
		label   string
		rev     string
	}{
		{"", "", "rev-base"},
		{hyp1.ActiveModelID, "hyp1", "rev-hyp1"},
		{hyp2.ActiveModelID, "hyp2", "rev-hyp2"},
	} {
		if err := svc.SaveDraftCache(SaveDraftRequest{
			Dir: dir, NamPath: base.Nam.Path, ModelID: item.modelID, ModelingLabel: item.label,
			Revision: item.rev, Nam: base.Nam,
			Tasks: []TaskInputs{{Pars: base.Tasks[0].Pars, Odf: base.Tasks[0].Odf}},
		}); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := svc.LoadModelingDraftCache(dir, base.Nam.Path, ""); err != nil || got == nil || got.Revision != "rev-base" {
		t.Fatalf("base draft cache mismatch: %+v %v", got, err)
	}
	if got, err := svc.LoadModelingDraftCache(dir, base.Nam.Path, hyp1.ActiveModelID); err != nil || got == nil || got.Revision != "rev-hyp1" {
		t.Fatalf("hyp1 draft cache mismatch: %+v %v", got, err)
	}
	if err := svc.ClearModelingDraftCache(dir, base.Nam.Path, hyp1.ActiveModelID); err != nil {
		t.Fatal(err)
	}
	if got, err := svc.LoadModelingDraftCache(dir, base.Nam.Path, hyp1.ActiveModelID); err != nil || got != nil {
		t.Fatalf("hyp1 draft cache not cleared: %+v %v", got, err)
	}
	if got, err := svc.LoadModelingDraftCache(dir, base.Nam.Path, hyp2.ActiveModelID); err != nil || got == nil || got.Revision != "rev-hyp2" {
		t.Fatalf("clearing hyp1 corrupted hyp2 cache: %+v %v", got, err)
	}

	// Watcher isolation: own save on hyp1 is NOT an external change.
	edited := *hyp1.Tasks[0].Pars[0]
	edited.Sites = append([]odfr.SiteParams(nil), edited.Sites...)
	edited.Sites[0].G[0].Value = 2.09
	hyp1Saved, err := svc.SaveWorkspace(SaveRequest{
		Dir: dir, Label: "hyp1", Nam: hyp1.Nam, Revision: hyp1.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&edited}, Odf: hyp1.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if status, err := svc.CheckExternalChangesForModeling(dir, base.Nam.Path, "hyp1", hyp1Saved.WatchRevision); err != nil || status.Changed {
		t.Fatalf("own save on hyp1 reported external change: %+v %v", status, err)
	}
	// Base watcher must NOT falsely report hyp1's own edits.
	if status, err := svc.CheckExternalChanges(dir, base.Nam.Path, base.WatchRevision); err != nil || status.Changed {
		t.Fatalf("hyp1 save leaked into base watcher: %+v %v", status, err)
	}
	// External edit to runs/hyp1/start.par IS detected by hyp1 watcher, NOT base watcher.
	hyp1Par := filepath.Join(dir, "runs", "hyp1", "start.par")
	if err := os.WriteFile(hyp1Par, []byte("external edit\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	st1, err := svc.CheckExternalChangesForModeling(dir, base.Nam.Path, "hyp1", hyp1Saved.WatchRevision)
	if err != nil || !st1.Changed || !slices.Contains(st1.ChangedFiles, "runs/hyp1/start.par") {
		t.Fatalf("hyp1 watcher missed external PAR edit: %+v %v", st1, err)
	}
	if baseSt, err := svc.CheckExternalChanges(dir, base.Nam.Path, base.WatchRevision); err != nil || baseSt.Changed {
		t.Fatalf("base watcher falsely triggered on runs/hyp1/start.par: %+v %v", baseSt, err)
	}
	// External edit to shared weight IS detected by hyp1 watcher.
	if err := os.WriteFile(filepath.Join(dir, "weight"), []byte("1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	st2, err := svc.CheckExternalChangesForModeling(dir, base.Nam.Path, "hyp1", st1.CurrentRevision)
	if err != nil || !st2.Changed || !slices.Contains(st2.ChangedFiles, "weight") {
		t.Fatalf("hyp1 watcher missed shared weight edit: %+v %v", st2, err)
	}
	// External deletion of runs/hyp1/odfr-modeling.json IS detected by hyp1 watcher.
	if err := os.Remove(workspace.ModelingDescriptorPath(dir, "hyp1")); err != nil {
		t.Fatal(err)
	}
	st3, err := svc.CheckExternalChangesForModeling(dir, base.Nam.Path, "hyp1", st2.CurrentRevision)
	if err != nil || !st3.Changed || !slices.Contains(st3.ChangedFiles, "runs/hyp1/odfr-modeling.json") {
		t.Fatalf("hyp1 watcher missed deleted descriptor: %+v %v", st3, err)
	}
}

func TestModelingStagedCalcFitCompareAndAuxFiles(t *testing.T) {
	solver := compileFakeModelingSolver(t)
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	if err := config.Save(config.Settings{Serial: solver}); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	finished := make(chan map[string]any, 8)
	svc := NewService(t.Context(), func(name string, data any) {
		if name == "run:finished" {
			finished <- data.(map[string]any)
		}
	})
	base, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}
	// Set Kcontrol=3 so Fit is valid, and set a valid ODF output.
	basePar := *base.Tasks[0].Pars[0]
	basePar.Kcontrol = 3
	base, err = svc.SaveWorkspace(SaveRequest{
		Dir: dir, Nam: base.Nam, Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&basePar}, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}
	// Run Fit on base ("") so we have a real base result + manifest to compare against.
	if err := svc.RunFit(RunRequest{Dir: dir, NamPath: base.Nam.Path, Label: "", ExpectedRevision: base.Revision}); err != nil {
		t.Fatal(err)
	}
	if ev := waitFinished(t, finished); ev["status"] != "complete" {
		t.Fatalf("base fit failed: %+v", ev)
	}
	// Also run a legacy labeled calc ("legacy1") to verify cross-compatibility.
	if err := svc.RunSingleCalc(RunRequest{Dir: dir, NamPath: base.Nam.Path, Label: "legacy1"}); err != nil {
		t.Fatal(err)
	}
	if ev := waitFinished(t, finished); ev["status"] != "complete" {
		t.Fatalf("legacy1 calc failed: %+v", ev)
	}

	rootBefore := snapshotRootHashes(t, dir)

	// Create managed modeling hyp1 with distinct g-factor & field window.
	hypPar := *base.Tasks[0].Pars[0]
	hypPar.Sites = append([]odfr.SiteParams(nil), hypPar.Sites...)
	hypPar.Sites[0].G[0].Value = 2.025
	hyp1, err := svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "hyp1", OriginKind: "draft", Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&hypPar}, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}

	// Stale ExpectedRevision must be rejected BEFORE staging with coded revision_conflict.
	if err := svc.RunSingleCalc(RunRequest{
		Dir: dir, NamPath: base.Nam.Path, Label: "hyp1", ExpectedRevision: "wrong-revision",
	}); err != nil {
		t.Fatal(err)
	}
	ev := waitFinished(t, finished)
	coded, _ := ev["codedError"].(*CodedError)
	if ev["status"] != "failed" || coded == nil || coded.Code != "revision_conflict" {
		t.Fatalf("stale ExpectedRevision got %+v (coded=%+v), want revision_conflict", ev, coded)
	}

	// Valid ExpectedRevision runs Calc and Fit inside runs/hyp1/.
	if err := svc.RunSingleCalc(RunRequest{
		Dir: dir, NamPath: base.Nam.Path, Label: "hyp1", ExpectedRevision: hyp1.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	if ev := waitFinished(t, finished); ev["status"] != "complete" {
		t.Fatalf("hyp1 calc failed: %+v", ev)
	}
	if _, err := os.Stat(filepath.Join(dir, "runs", "hyp1", "res_start.dat")); err != nil {
		t.Fatalf("missing runs/hyp1/res_start.dat: %v", err)
	}
	if err := svc.RunFit(RunRequest{
		Dir: dir, NamPath: base.Nam.Path, Label: "hyp1", ExpectedRevision: hyp1.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	if ev := waitFinished(t, finished); ev["status"] != "complete" {
		t.Fatalf("hyp1 fit failed: %+v", ev)
	}
	for _, rel := range []string{
		"runs/hyp1/res_start.dat",
		"runs/hyp1/res.dat",
		"runs/hyp1/res.par",
		"runs/hyp1/ODFres.par",
		"runs/hyp1/G1ODFres.par",
	} {
		if _, err := os.Stat(filepath.Join(dir, filepath.FromSlash(rel))); err != nil {
			t.Fatalf("expected published managed file %s: %v", rel, err)
		}
	}
	// Root directory MUST be 100% untouched (no stray G1runs/... or modified root files!).
	assertRootUnchanged(t, dir, rootBefore)
	if _, err := os.Stat(filepath.Join(dir, "G1runs")); !os.IsNotExist(err) {
		t.Fatalf("auxiliary ODF leaked to G1runs in root")
	}

	// Own solver publication on hyp1 must NOT trigger external changes on hyp1 watcher.
	if st, err := svc.CheckExternalChangesForModeling(dir, base.Nam.Path, "hyp1", hyp1.WatchRevision); err != nil || st.Changed {
		t.Fatalf("own solver run triggered external change on hyp1: %+v %v", st, err)
	}

	// LoadSpectrumView and LoadSeriesView resolve managed paths & curves cleanly.
	view, err := svc.LoadSpectrumView(SpectrumViewRequest{Dir: dir, NamPath: base.Nam.Path, Label: "hyp1", Task: 0, Spectrum: 0})
	if err != nil || view.Start == nil || view.Finish == nil || view.ResultPar == nil {
		t.Fatalf("LoadSpectrumView(hyp1) incomplete: %+v %v", view, err)
	}
	series, err := svc.LoadSeriesView(dir, base.Nam.Path, "hyp1", 0)
	if err != nil || len(series.Spectra) != 1 || series.Spectra[0].Finish == nil || series.Spectra[0].ParIn != "runs/hyp1/start.par" {
		t.Fatalf("LoadSeriesView(hyp1) unexpected: %+v %v", series, err)
	}

	// CompareRuns: base "" vs managed "hyp1" should match conditions and show g_xx diff!
	cmpBaseHyp, err := svc.CompareRuns(CompareRunsRequest{
		Dir: dir, NamPath: base.Nam.Path, Task: 0, Spectrum: 0, LabelA: "", LabelB: "hyp1",
	})
	if err != nil {
		t.Fatalf("CompareRuns('', 'hyp1'): %v", err)
	}
	if cmpBaseHyp.Conditions == nil || cmpBaseHyp.Conditions.Status != "match" {
		t.Fatalf("CompareRuns conditions = %+v, want match", cmpBaseHyp.Conditions)
	}
	if !cmpBaseHyp.HasParComparison || len(cmpBaseHyp.ParamDiffs) == 0 {
		t.Fatalf("CompareRuns missing parameter diff between base and hyp1: %+v", cmpBaseHyp)
	}
	// CompareRuns: managed "hyp1" vs legacy "legacy1" works cleanly.
	if _, err := svc.CompareRuns(CompareRunsRequest{
		Dir: dir, NamPath: base.Nam.Path, Task: 0, Spectrum: 0, LabelA: "hyp1", LabelB: "legacy1",
	}); err != nil {
		t.Fatalf("CompareRuns('hyp1', 'legacy1'): %v", err)
	}

	// StartStale flips true on hyp1 after editing runs/hyp1/start.par without re-running.
	runsBefore, err := svc.ListRuns(dir, base.Nam.Path, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range runsBefore {
		if r.Label == "hyp1" && r.StartStale {
			t.Fatalf("hyp1 should not be StartStale immediately after fit: %+v", r)
		}
	}
	editedHyp := *hyp1.Tasks[0].Pars[0]
	editedHyp.Sites = append([]odfr.SiteParams(nil), editedHyp.Sites...)
	editedHyp.Sites[0].G[0].Value = 2.099
	if _, err := svc.SaveWorkspace(SaveRequest{
		Dir: dir, Label: "hyp1", Nam: hyp1.Nam, Revision: hyp1.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&editedHyp}, Odf: hyp1.Tasks[0].Odf}},
	}); err != nil {
		t.Fatal(err)
	}
	runsAfter, err := svc.ListRuns(dir, base.Nam.Path, 0)
	if err != nil {
		t.Fatal(err)
	}
	var hypStale, baseStale bool
	for _, r := range runsAfter {
		if r.Label == "hyp1" {
			hypStale = r.StartStale
		}
		if r.Label == "" {
			baseStale = r.StartStale
		}
	}
	if !hypStale || baseStale {
		t.Fatalf("expected hyp1 StartStale=true and base StartStale=false, got hyp=%v base=%v", hypStale, baseStale)
	}
	assertRootUnchanged(t, dir, rootBefore)
}

func TestModelingRealSolverEndToEnd(t *testing.T) {
	dir := copyRunFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan map[string]any, 4)
	svc := NewService(ctx, func(name string, data any) {
		if name == "run:finished" {
			finished <- data.(map[string]any)
		}
	})
	base, err := svc.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	// Remove pre-existing fixture finish DAT/PAR outputs so base and hyp_real both compare fresh single-calc manifests.
	for _, sp := range base.Nam.Tasks[0].Spectra {
		if sp.SpecOut != "" {
			_ = os.Remove(workspace.Resolve(dir, sp.SpecOut))
		}
		if sp.ParOut != "" {
			_ = os.Remove(workspace.Resolve(dir, sp.ParOut))
		}
	}
	// Run a base single calc first so base has a manifest + start curve.
	if err := svc.RunSingleCalc(RunRequest{Dir: dir, NamPath: base.Nam.Path, Label: "", ExpectedRevision: base.Revision}); err != nil {
		t.Fatal(err)
	}
	if ev := waitFinished(t, finished); ev["status"] != "complete" {
		t.Fatalf("base calc failed: %+v", ev)
	}
	rootBefore := snapshotRootHashes(t, dir)

	// Create managed branch hyp_real with shifted g_xx.
	par := *base.Tasks[0].Pars[0]
	par.Sites = append([]odfr.SiteParams(nil), par.Sites...)
	par.Sites[0].G[0].Value += 0.0015
	hyp, err := svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "hyp_real", OriginKind: "draft", Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: []*odfr.ParFile{&par}, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RunSingleCalc(RunRequest{Dir: dir, NamPath: base.Nam.Path, Label: "hyp_real", ExpectedRevision: hyp.Revision}); err != nil {
		t.Fatal(err)
	}
	if ev := waitFinished(t, finished); ev["status"] != "complete" {
		t.Fatalf("hyp_real calc failed: %+v", ev)
	}
	assertRootUnchanged(t, dir, rootBefore)

	cmp, err := svc.CompareRuns(CompareRunsRequest{
		Dir: dir, NamPath: base.Nam.Path, Task: 0, Spectrum: 0, LabelA: "", LabelB: "hyp_real",
	})
	if err != nil {
		t.Fatalf("CompareRuns real solver: %v", err)
	}
	if cmp.Conditions == nil || cmp.Conditions.Status != "match" {
		t.Fatalf("real solver CompareRuns conditions = %+v, want match", cmp.Conditions)
	}
	if cmp.DeltaSSEW == nil || *cmp.DeltaSSEW == 0 {
		t.Fatalf("expected non-zero DeltaSSEW after changing g_xx in hyp_real: %+v", cmp)
	}
}
