package app

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func TestCheckWorkspaceFilesUsesDraftWithoutSaving(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "20%", "best")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	write := func(name string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte("unchanged"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"namODFR.nam", "replay.par", "res.par", "res.dat", "../exp.esr", "ODF.par", "ODFres.par"} {
		write(name)
	}
	spec := odfr.NamSpectrum{ParIn: "./replay.par", ParOut: filepath.Join(dir, "res.par"), SpecOut: "res.dat", SpecIn: "../exp.esr"}
	if runtime.GOOS == "windows" {
		spec.SpecIn = "..\\EXP.ESR"
		spec.ParIn = "./RePlay.PAR"
	}
	nam := odfr.NamFile{Path: workspace.CanonicalNam, Tasks: []odfr.NamTask{{
		OdfIn: "ODF.par", OdfOut: "ODFres.par", Spectra: []odfr.NamSpectrum{spec, {}},
	}}}
	svc := NewService(t.Context(), nil)
	check := func(want bool) {
		t.Helper()
		files := svc.CheckWorkspaceFiles(dir, nam)
		if len(files) != 10 {
			t.Fatalf("unexpected rows: %+v", files)
		}
		for _, file := range files {
			if file.Exists != (file.Spectrum == 0 || (file.Spectrum == 1 && want)) {
				t.Errorf("unexpected draft status: %+v", file)
			}
		}
	}
	check(true)
	nam.Tasks[0].Spectra[0] = odfr.NamSpectrum{ParIn: "missing.par", ParOut: "new.par", SpecOut: "new.dat", SpecIn: ".."}
	check(false)
	for _, name := range []string{"namODFR.nam", "replay.par", "res.par", "res.dat", "../exp.esr"} {
		if b, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(b) != "unchanged" {
			t.Fatalf("modified %s: %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "new.dat")); !os.IsNotExist(err) {
		t.Fatalf("draft created a result: %v", err)
	}
}
