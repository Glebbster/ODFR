package app

import (
	"bytes"
	"encoding/binary"
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func TestAppInspectRawSpectrumFormats(t *testing.T) {
	app := &Service{}
	dir := t.TempDir()

	// 1) BES3T .DTA + .DSC
	dsc := "BSEQ LIT\nIKKF REAL\nIRFMT D\nXTYP IDX\nXPTS 4\nXMIN 330\nXWID 15\nXUNI 'mT'\nMWFQ 9.41e+09\n"
	var dta bytes.Buffer
	for _, v := range []float64{1.0, 2.5, -1.5, 0.25} {
		if err := binary.Write(&dta, binary.LittleEndian, v); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "exp.DSC"), []byte(dsc), 0o644); err != nil {
		t.Fatal(err)
	}
	dtaPath := filepath.Join(dir, "exp.DTA")
	if err := os.WriteFile(dtaPath, dta.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	inspected, err := app.InspectRawSpectrum(InspectSpectrumRequest{Path: dtaPath, XCol: -1, YCol: -1})
	if err != nil {
		t.Fatal(err)
	}
	if inspected.Format != "bes3t" || inspected.DetectedUnit != "mT" || math.Abs(inspected.FreqGHz-9.41) > 1e-9 {
		t.Fatalf("unexpected BES3T inspect result: %+v", inspected)
	}
	if inspected.Path != dtaPath || !slices.Equal(inspected.Y, []float64{1.0, 2.5, -1.5, 0.25}) {
		t.Fatalf("unexpected BES3T path/Y: %+v", inspected)
	}

	// 2) Relative path inside Dir for ASCII CSV
	csvName := "table.csv"
	if err := os.WriteFile(filepath.Join(dir, csvName), []byte("H (mT);S1;S2\n330,0;1,0;5,0\n331,0;2,0;6,0\n332,0;3,0;7,0\n333,0;4,0;8,0\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	inspectedCSV, err := app.InspectRawSpectrum(InspectSpectrumRequest{Dir: dir, Path: csvName, XCol: 0, YCol: 2})
	if err != nil {
		t.Fatal(err)
	}
	if inspectedCSV.Format != "ascii" || inspectedCSV.DetectedUnit != "mT" || !slices.Equal(inspectedCSV.Y, []float64{5, 6, 7, 8}) {
		t.Fatalf("unexpected ASCII inspect result: %+v", inspectedCSV)
	}

	// 3) Empty path rejected
	if _, err := app.InspectRawSpectrum(InspectSpectrumRequest{}); err == nil {
		t.Fatal("expected error for empty path")
	}
}

func TestAppSavePreparedEsrWithoutNamAndWithNamAndReplace(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	app := &Service{}

	// Case 1: Empty folder WITHOUT namODFR.nam
	emptyDir := t.TempDir()
	extSrc := filepath.Join(t.TempDir(), "raw.txt")
	if err := os.WriteFile(extSrc, []byte("Field (mT)\tSignal\n330.0\t1.0\n331.0\t2.0\n332.0\t-1.0\n333.0\t0.5\n334.0\t0.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	resNoNam, err := app.SavePreparedEsr(SavePreparedEsrRequest{
		Dir:         emptyDir,
		SourcePath:  extSrc,
		XCol:        -1,
		YCol:        -1,
		FreqGHz:     9.42,
		SaveMode:    "new",
		NewFilename: "imported_no_nam.esr",
		AttachToNam: true,
		Options: odfr.EsrPrepOptions{
			FieldUnit:     "mT",
			BaselineOrder: 0,
			WingPercent:   50,
			SgWindow:      0,
		},
	})
	if err != nil {
		t.Fatalf("SavePreparedEsr without NAM failed: %v", err)
	}
	if resNoNam.Backup != "" || filepath.Base(resNoNam.Filename) != "imported_no_nam.esr" {
		t.Fatalf("unexpected result without NAM: %+v", resNoNam)
	}
	if resNoNam.Workspace == nil || resNoNam.Workspace.Nam != nil || resNoNam.Workspace.Scan == nil ||
		!slices.Contains(resNoNam.Workspace.Scan.Spectra, "imported_no_nam.esr") {
		t.Fatalf("workspace snapshot did not refresh Scan without NAM: %+v", resNoNam.Workspace)
	}

	// Case 2: Workspace WITH namODFR.nam -> save new + attachToNam + verify SpectrumView
	wsDir := t.TempDir()
	before, err := app.CreateBlankWorkspace(workspace.BlankWorkspaceRequest{
		Dir: wsDir, Preset: "singlet", FreqGHz: 9.4,
	})
	if err != nil {
		t.Fatal(err)
	}

	resNew, err := app.SavePreparedEsr(SavePreparedEsrRequest{
		Dir:         wsDir,
		NamPath:     workspace.CanonicalNam,
		Task:        0,
		Spectrum:    0,
		SourcePath:  extSrc,
		XCol:        0,
		YCol:        1,
		FreqGHz:     9.45,
		SaveMode:    "new",
		NewFilename: "prep_attached.esr",
		AttachToNam: true,
		Options: odfr.EsrPrepOptions{
			FieldUnit:     "mT",
			Invert:        true,
			BaselineOrder: -1,
		},
	})
	if err != nil {
		t.Fatalf("SavePreparedEsr new+attach failed: %v", err)
	}
	if resNew.Workspace == nil || resNew.Workspace.Nam == nil ||
		resNew.Workspace.Nam.Tasks[0].Spectra[0].SpecIn != "prep_attached.esr" ||
		resNew.Workspace.Revision == before.Revision {
		t.Fatalf("workspace snapshot did not attach new ESR: %+v", resNew.Workspace)
	}
	view, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: wsDir, Task: 0, Spectrum: 0})
	if err != nil || view.Experiment == nil || !slices.Equal(view.Experiment.Hexp, []float64{3300, 3310, 3320, 3330, 3340}) ||
		!slices.Equal(view.Experiment.Sexp, []float64{-1, -2, 1, -0.5, 0}) {
		t.Fatalf("LoadSpectrumView did not load attached ESR: %+v, %v", view, err)
	}

	// Case 3: Replace current SpecIn -> creates .bak, then .bak.1
	resRep1, err := app.SavePreparedEsr(SavePreparedEsrRequest{
		Dir:        wsDir,
		Task:       0,
		Spectrum:   0,
		SourcePath: "prep_attached.esr",
		XCol:       0,
		YCol:       1,
		FreqGHz:    9.45,
		SaveMode:   "replace",
		Options: odfr.EsrPrepOptions{
			FieldUnit:     "G",
			Invert:        true,
			BaselineOrder: -1,
		},
	})
	if err != nil {
		t.Fatalf("SavePreparedEsr replace #1 failed: %v", err)
	}
	if !strings.HasSuffix(resRep1.Backup, "prep_attached.esr.bak") {
		t.Fatalf("expected .bak backup, got %q", resRep1.Backup)
	}
	viewAfter, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: wsDir, Task: 0, Spectrum: 0})
	if err != nil || viewAfter.Experiment == nil || !slices.Equal(viewAfter.Experiment.Sexp, []float64{1, 2, -1, 0.5, 0}) {
		t.Fatalf("replace did not invert signal back: %+v, %v", viewAfter, err)
	}

	// Case 4: Respects cross-process workspace lock
	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unlock() }()

	if _, err := app.SavePreparedEsr(SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: extSrc, XCol: 0, YCol: 1,
		SaveMode: "new", NewFilename: "blocked.esr",
		Options: odfr.EsrPrepOptions{FieldUnit: "mT", BaselineOrder: -1},
	}); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("expected ErrBusy while workspace locked, got %v", err)
	}
}
