package workspace_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func floatPtr(v float64) *float64 { return &v }

func writeTestFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func readTestFile(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestSavePreparedEsrNewModeWithoutNam(t *testing.T) {
	srcDir := t.TempDir()
	csvPath := filepath.Join(srcDir, "raw_sample.csv")
	csv := "# Frequency: 9.42 GHz\nField (mT);Signal\n330,0;1,5\n331,0;3,2\n332,0;-2,4\n333,0;-0,5\n334,0;0,2\n335,0;0,1\n"
	writeTestFile(t, csvPath, []byte(csv))

	wsDir := t.TempDir()
	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unlock() }()

	saved, err := workspace.SavePreparedEsr(wsDir, nil, workspace.SavePreparedEsrRequest{
		Dir:         wsDir,
		SourcePath:  csvPath,
		XCol:        -1,
		YCol:        -1,
		FreqGHz:     9.42,
		SaveMode:    "new",
		NewFilename: "imported.esr",
		AttachToNam: true, // safely ignored when nam == nil
		Options: odfr.EsrPrepOptions{
			FieldUnit:     "mT",
			BaselineOrder: 1,
			WingPercent:   50,
			SgWindow:      5,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if saved.Backup != "" || filepath.Base(saved.Filename) != "imported.esr" {
		t.Fatalf("unexpected saved result: %+v", saved)
	}

	esr, err := odfr.ReadESR(saved.Filename, 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(esr.Hexp) != 6 || esr.Hexp[0] != 3300 || esr.Hexp[5] != 3350 {
		t.Fatalf("unexpected saved ESR grid: %v", esr.Hexp)
	}
	if esr.Metadata["freq_ghz"] != 9.42 {
		t.Fatalf("freq_ghz = %v, want 9.42", esr.Metadata["freq_ghz"])
	}

	snap, err := workspace.Open(wsDir, "")
	if err != nil {
		t.Fatal(err)
	}
	if snap.Nam != nil || snap.Scan == nil || len(snap.Scan.Spectra) != 1 || snap.Scan.Spectra[0] != "imported.esr" {
		t.Fatalf("workspace scan did not discover imported.esr: %+v", snap.Scan)
	}
}

func TestSavePreparedEsrNewModeAttachToNamValidationAndRollback(t *testing.T) {
	wsDir := t.TempDir()
	snap, err := workspace.CreateBlankWorkspace(workspace.BlankWorkspaceRequest{
		Dir: wsDir, Preset: "singlet", FreqGHz: 9.4,
	})
	if err != nil {
		t.Fatal(err)
	}
	rawPath := filepath.Join(t.TempDir(), "ext.txt")
	writeTestFile(t, rawPath, []byte("3300 1\n3310 2\n3320 -1\n3330 0\n3340 0.5\n"))

	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unlock() }()

	// Invalid filenames and existing-file collision must be rejected.
	for _, badName := range []string{
		"", "synth.esr", "../escape.esr", "sub/a.esr", `sub\a.esr`,
		"noext", "wrong.dat", ".esr", "NUL.esr", "CON.esr", "..",
	} {
		_, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
			Dir: wsDir, SourcePath: rawPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
			SaveMode: "new", NewFilename: badName, AttachToNam: true,
			Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
		})
		if err == nil {
			t.Errorf("accepted invalid/colliding filename %q", badName)
		}
	}

	// Non-positive field must be rejected before creating any file.
	negPath := filepath.Join(t.TempDir(), "neg.txt")
	writeTestFile(t, negPath, []byte("-5 1\n0 2\n5 3\n10 4\n"))
	if _, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: negPath, XCol: 0, YCol: 1,
		SaveMode: "new", NewFilename: "never_created.esr",
		Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
	}); err == nil {
		t.Fatal("accepted non-positive field")
	}
	if _, err := os.Stat(filepath.Join(wsDir, "never_created.esr")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("must not create file when validation fails: %v", err)
	}

	// Rollback: if namODFR.nam changed externally after snapshot open, the new .esr must be rolled back.
	staleNam := *snap.Nam
	staleNam.Source = append([]byte(nil), snap.Nam.Source...)
	canonicalPath := filepath.Join(wsDir, workspace.CanonicalNam)
	originalNam := readTestFile(t, canonicalPath)
	modifiedNam := append(append([]byte(nil), originalNam...), []byte("! external edit\n")...)
	writeTestFile(t, canonicalPath, modifiedNam)

	if _, err := workspace.SavePreparedEsr(wsDir, &staleNam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: rawPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "new", NewFilename: "rolled_back.esr", AttachToNam: true,
		Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
	}); err == nil {
		t.Fatal("expected error when NAM changed on disk")
	}
	if _, err := os.Stat(filepath.Join(wsDir, "rolled_back.esr")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("new .esr was not rolled back on NAM failure: %v", err)
	}

	// Restore and test successful attachToNam.
	writeTestFile(t, canonicalPath, originalNam)
	saved, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: rawPath, XCol: 0, YCol: 1, FreqGHz: 9.55,
		SaveMode: "new", NewFilename: "attached.esr", AttachToNam: true,
		Options: odfr.EsrPrepOptions{FieldUnit: "G", Invert: true, BaselineOrder: -1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(saved.Filename) != "attached.esr" {
		t.Fatalf("saved = %+v", saved)
	}
	reopened, err := workspace.Open(wsDir, "")
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Nam.Tasks[0].Spectra[0].SpecIn != "attached.esr" {
		t.Fatalf("SpecIn = %q, want attached.esr", reopened.Nam.Tasks[0].Spectra[0].SpecIn)
	}
	esr, err := odfr.ReadESR(saved.Filename, 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if esr.Sexp[0] != -1 || esr.Sexp[1] != -2 {
		t.Fatalf("inversion not applied: %v", esr.Sexp)
	}
}

func TestSavePreparedEsrRecoversAbandonedSolverNam(t *testing.T) {
	wsDir := t.TempDir()
	_, err := workspace.CreateBlankWorkspace(workspace.BlankWorkspaceRequest{
		Dir: wsDir, Preset: "singlet", FreqGHz: 9.4,
	})
	if err != nil {
		t.Fatal(err)
	}
	stage := filepath.Join(wsDir, ".odfr-run-12345")
	if err := os.MkdirAll(stage, 0o755); err != nil {
		t.Fatal(err)
	}
	solverNam, err := workspace.BeginSolverNam(wsDir, stage)
	if err != nil {
		t.Fatal(err)
	}
	if err := solverNam.Write([]byte("temporary solver nam\n")); err != nil {
		t.Fatal(err)
	}

	rawPath := filepath.Join(t.TempDir(), "recovered_src.txt")
	writeTestFile(t, rawPath, []byte("3300 1\n3310 2\n3320 -1\n3330 0\n"))

	snap, err := workspace.Open(wsDir, "")
	if err != nil {
		t.Fatal(err)
	}
	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unlock() }()

	saved, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: rawPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "new", NewFilename: "recovered.esr", AttachToNam: true,
		Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(saved.Filename) != "recovered.esr" {
		t.Fatalf("unexpected filename: %+v", saved)
	}
	canonical := readTestFile(t, filepath.Join(wsDir, workspace.CanonicalNam))
	if bytes.Contains(canonical, []byte("temporary solver nam")) || !bytes.Contains(canonical, []byte("recovered.esr")) {
		t.Fatalf("canonical NAM was not recovered and updated: %s", canonical)
	}
}

func TestSavePreparedEsrReplaceModeNumberedBackupsAndSourceIdentityGuard(t *testing.T) {
	wsDir := t.TempDir()
	snap, err := workspace.CreateBlankWorkspace(workspace.BlankWorkspaceRequest{
		Dir: wsDir, Preset: "singlet", FreqGHz: 9.4,
	})
	if err != nil {
		t.Fatal(err)
	}
	specInPath := filepath.Join(wsDir, "synth.esr")
	v0 := []byte("# Original spectrum\nFreq. = 9.4\nSpectr:\n3300 1\n3310 2\n3320 -3\n3330 4\n")
	writeTestFile(t, specInPath, v0)

	// Different file with identical contents must still be rejected by replace mode!
	otherPath := filepath.Join(wsDir, "clone.esr")
	writeTestFile(t, otherPath, v0)

	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unlock() }()

	if _, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: otherPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "replace", Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
	}); err == nil {
		t.Fatal("replace mode accepted a file different from current SpecIn")
	}
	if _, err := os.Stat(specInPath + ".bak"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("rejected replace must not create backup: %v", err)
	}

	// Replace #1 -> creates synth.esr.bak
	r1, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: "synth.esr", XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "replace", Options: odfr.EsrPrepOptions{FieldUnit: "G", Invert: true, BaselineOrder: -1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(r1.Backup, "synth.esr.bak") {
		t.Fatalf("first backup = %q, want *.bak", r1.Backup)
	}
	if !bytes.Equal(readTestFile(t, r1.Backup), v0) {
		t.Fatal("first backup does not match original v0")
	}
	v1 := readTestFile(t, specInPath)

	// Replace #2 -> preserves .bak, creates .bak.1
	r2, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: specInPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "replace", Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: 0, WingPercent: 50},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(r2.Backup, "synth.esr.bak.1") {
		t.Fatalf("second backup = %q, want *.bak.1", r2.Backup)
	}
	if !bytes.Equal(readTestFile(t, r1.Backup), v0) || !bytes.Equal(readTestFile(t, r2.Backup), v1) {
		t.Fatal("second replace corrupted prior backup or saved wrong content")
	}
	v2 := readTestFile(t, specInPath)

	// Replace #3 -> preserves .bak and .bak.1, creates .bak.2
	r3, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: specInPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "replace", Options: odfr.EsrPrepOptions{FieldUnit: "G", Invert: true, BaselineOrder: -1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(r3.Backup, "synth.esr.bak.2") {
		t.Fatalf("third backup = %q, want *.bak.2", r3.Backup)
	}
	if !bytes.Equal(readTestFile(t, r1.Backup), v0) ||
		!bytes.Equal(readTestFile(t, r2.Backup), v1) ||
		!bytes.Equal(readTestFile(t, r3.Backup), v2) {
		t.Fatal("third replace corrupted existing backups")
	}
}

func TestSavePreparedEsrOver4096PointsAllowed(t *testing.T) {
	srcDir := t.TempDir()
	txtPath := filepath.Join(srcDir, "dense.txt")
	var buf bytes.Buffer
	for i := range 4200 {
		h := 3200.0 + float64(i)*0.05
		y := math.Sin(float64(i) * 0.02)
		fmt.Fprintf(&buf, "%.6f %.8f\n", h, y)
	}
	writeTestFile(t, txtPath, buf.Bytes())

	wsDir := t.TempDir()
	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unlock() }()

	saved, err := workspace.SavePreparedEsr(wsDir, nil, workspace.SavePreparedEsrRequest{
		Dir: wsDir, SourcePath: txtPath, XCol: 0, YCol: 1, FreqGHz: 9.4,
		SaveMode: "new", NewFilename: "dense.esr",
		Options: odfr.EsrPrepOptions{FieldUnit: "G", BaselineOrder: -1},
	})
	if err != nil {
		t.Fatalf("expected >4096-point ESR save to succeed with warning only, got: %v", err)
	}
	esr, err := odfr.ReadESR(saved.Filename, 0, 1)
	if err != nil || len(esr.Hexp) < 4 {
		t.Fatalf("ReadESR on saved >4096 file failed: %+v, %v", esr, err)
	}
}

func TestRealSolverPreparedEsrFromBES3TModeCalc(t *testing.T) {
	solvers := os.Getenv("ODFR_UI_TEST_SOLVERS")
	if solvers == "" {
		t.Skip("set ODFR_UI_TEST_SOLVERS to run real solver integration")
	}
	name := "ODFR5_serial"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	bin := filepath.Join(solvers, name)
	t.Setenv("ODFR_UI_CACHE", t.TempDir())

	// Create a synthetic Bruker BES3T (.DTA/.DSC) file in mT with baseline drift & small noise.
	bes3tDir := t.TempDir()
	const nPts = 256
	const xminMT = 330.0
	const xwidMT = 10.0 // 330..340 mT = 3300..3400 G
	dsc := strings.Join([]string{
		"#DESC 1.2 *",
		"BSEQ LIT",
		"IKKF REAL",
		"IRFMT D",
		"XTYP IDX",
		"XPTS 256",
		"XMIN 330.0",
		"XWID 10.0",
		"XUNI 'mT'",
		"#SPL",
		"MWFQ 9.400000e+09",
	}, "\n")
	var dta bytes.Buffer
	for i := range nPts {
		hG := (xminMT + xwidMT*float64(i)/float64(nPts-1)) * 10.0
		d := (hG - 3350.0) / 5.0
		lorentz := -2.0 * d / ((1 + d*d) * (1 + d*d))
		u := 2.0*float64(i)/float64(nPts-1) - 1.0
		y := 100.0*lorentz + (5.0 - 2.0*u) + 0.2*math.Sin(float64(i)*1.3)
		if err := binary.Write(&dta, binary.LittleEndian, y); err != nil {
			t.Fatal(err)
		}
	}
	dtaPath := filepath.Join(bes3tDir, "sample.DTA")
	writeTestFile(t, filepath.Join(bes3tDir, "sample.DSC"), []byte(dsc))
	writeTestFile(t, dtaPath, dta.Bytes())

	raw, err := odfr.InspectRawSpectrumFile(dtaPath, -1, -1)
	if err != nil {
		t.Fatal(err)
	}

	// Step 1: Import BES3T into a fresh folder WITHOUT namODFR.nam.
	wsDir := t.TempDir()
	unlock, err := workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := workspace.SavePreparedEsr(wsDir, nil, workspace.SavePreparedEsrRequest{
		Dir:         wsDir,
		SourcePath:  dtaPath,
		XCol:        -1,
		YCol:        -1,
		FreqGHz:     raw.FreqGHz,
		SaveMode:    "new",
		NewFilename: "from_bes3t.esr",
		Options: odfr.EsrPrepOptions{
			FieldUnit:     raw.DetectedUnit,
			CropMin:       floatPtr(3305),
			CropMax:       floatPtr(3395),
			BaselineOrder: 1,
			WingPercent:   15,
			SgWindow:      7,
		},
	})
	if err != nil {
		_ = unlock()
		t.Fatal(err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}

	savedESR, err := odfr.ReadESR(saved.Filename, 0, 1)
	if err != nil {
		t.Fatal(err)
	}

	// Step 2: Generate starter PAR & namODFR.nam from the newly saved .esr.
	snap, err := workspace.GenerateStarterPar(workspace.StarterParRequest{
		Dir: wsDir, Preset: "singlet",
	})
	if err != nil {
		t.Fatal(err)
	}
	if snap.Nam.Tasks[0].Spectra[0].SpecIn != "from_bes3t.esr" {
		t.Fatalf("starter NAM SpecIn = %q, want from_bes3t.esr", snap.Nam.Tasks[0].Spectra[0].SpecIn)
	}

	// Step 3: Run real ODFR5_serial.exe ModeCalc against the prepared .esr.
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	var manager runner.Manager
	runCalc := func(label string) *odfr.Spectrum {
		t.Helper()
		var logs []string
		res, err := manager.Run(ctx, runner.Request{
			Dir: wsDir, Bin: bin, Mode: runner.ModeCalc, Label: label,
		}, func(e runner.Event) {
			if e.Kind == "log" {
				logs = append(logs, e.Line)
			}
		})
		if err != nil || res.Status != "complete" || res.ExitCode != 0 {
			t.Fatalf("ModeCalc %s failed: %+v, %v\n%s", label, res, err, strings.Join(logs, "\n"))
		}
		curve, err := odfr.ReadODFRDat(filepath.Join(wsDir, label+"_start.dat"))
		if err != nil {
			t.Fatal(err)
		}
		return curve
	}

	dat1 := runCalc("bes3t-calc")
	if len(dat1.Hexp) != len(savedESR.Hexp) {
		t.Fatalf("Fortran read %d experimental points, want %d", len(dat1.Hexp), len(savedESR.Hexp))
	}
	if _, ok := dat1.Metadata["sse_w"].(float64); !ok {
		t.Fatalf("missing SSE_W in solver output: %+v", dat1.Metadata)
	}

	// Step 4: Replace the workspace SpecIn in-place (creating .bak) and verify ModeCalc again.
	unlock, err = workspace.Lock(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	replaced, err := workspace.SavePreparedEsr(wsDir, snap.Nam, workspace.SavePreparedEsrRequest{
		Dir:        wsDir,
		SourcePath: saved.Filename,
		XCol:       0,
		YCol:       1,
		FreqGHz:    raw.FreqGHz,
		SaveMode:   "replace",
		Options: odfr.EsrPrepOptions{
			FieldUnit:     "G",
			Invert:        true,
			BaselineOrder: 0,
			WingPercent:   50,
			SgWindow:      5,
		},
	})
	if err != nil {
		_ = unlock()
		t.Fatal(err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(replaced.Backup, "from_bes3t.esr.bak") {
		t.Fatalf("expected backup *.bak, got %q", replaced.Backup)
	}

	dat2 := runCalc("bes3t-replaced")
	if len(dat2.Hexp) != len(savedESR.Hexp) {
		t.Fatalf("Fortran read %d points after replace, want %d", len(dat2.Hexp), len(savedESR.Hexp))
	}
	t.Logf("BES3T -> ESR -> ODFR5_serial ModeCalc verified: %d points, SSE_W(1)=%v, SSE_W(2)=%v",
		len(dat1.Hexp), dat1.Metadata["sse_w"], dat2.Metadata["sse_w"])
}
