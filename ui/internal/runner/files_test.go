package runner

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestValidateFitOutputs(t *testing.T) {
	valid := &odfr.NamFile{
		Tasks: []odfr.NamTask{{
			Index:  1,
			OdfIn:  "ODF.par",
			OdfOut: "ODFres.par",
			Spectra: []odfr.NamSpectrum{{
				ParIn: "start.par", ParOut: "res.par", SpecIn: "exp.esr", SpecOut: "res.dat", OdfType: 0,
			}},
		}},
	}
	if err := validateFitOutputs(valid); err != nil {
		t.Fatalf("expected valid NAM to pass, got %v", err)
	}

	isoNoOdfOut := &odfr.NamFile{
		Tasks: []odfr.NamTask{{
			Index:  1,
			OdfIn:  "ODF.par",
			OdfOut: "",
			Spectra: []odfr.NamSpectrum{{
				ParIn: "start.par", ParOut: "res.par", SpecIn: "exp.esr", SpecOut: "res.dat", OdfType: 0,
			}},
		}},
	}
	if err := validateFitOutputs(isoNoOdfOut); err != nil {
		t.Fatalf("expected isotropic NAM with empty OdfOut to pass, got %v", err)
	}

	odfFitNoOdfOut := &odfr.NamFile{
		Tasks: []odfr.NamTask{{
			Index:  1,
			OdfIn:  "ODF.par",
			OdfOut: "  ",
			Spectra: []odfr.NamSpectrum{{
				ParIn: "start.par", ParOut: "res.par", SpecIn: "exp.esr", SpecOut: "res.dat", OdfType: 2,
			}},
		}},
	}
	err := validateFitOutputs(odfFitNoOdfOut)
	var validation *ValidationError
	if !errors.As(err, &validation) || validation.Kind != ValidationEmptyOutputs || validation.Task != 1 ||
		validation.Spectrum != 0 || validation.OutputKind != "OdfOut" || !strings.Contains(err.Error(), "OdfOut") {
		t.Fatalf("expected task-wide OdfOut error for OdfType=2, got %+v (%v)", validation, err)
	}

	for _, tc := range []struct {
		name    string
		parOut  string
		specOut string
		kind    string
	}{
		{name: "both empty", parOut: "", specOut: "", kind: "ParOut/SpecOut"},
		{name: "parOut empty", parOut: " ", specOut: "res.dat", kind: "ParOut"},
		{name: "specOut empty", parOut: "res.par", specOut: "", kind: "SpecOut"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			nam := &odfr.NamFile{
				Tasks: []odfr.NamTask{{
					Index:  1,
					OdfIn:  "ODF.par",
					OdfOut: "ODFres.par",
					Spectra: []odfr.NamSpectrum{{
						ParIn: "start.par", ParOut: tc.parOut, SpecIn: "exp.esr", SpecOut: tc.specOut, OdfType: 0,
					}},
				}},
			}
			err := validateFitOutputs(nam)
			var validation *ValidationError
			if !errors.As(err, &validation) || validation.Kind != ValidationEmptyOutputs || validation.Task != 1 ||
				validation.Spectrum != 1 || validation.OutputKind != tc.kind || !strings.Contains(err.Error(), "ParOut/SpecOut") {
				t.Fatalf("expected %s output error, got %+v (%v)", tc.kind, validation, err)
			}
		})
	}
}

func TestModeFitRejectsEmptyOutputPaths(t *testing.T) {
	dir := t.TempDir()
	nam := "1\nODF.par,ODFres.par, 1\nstart.par,'',exp.esr,'', 0\nend\n"
	esr := "Spectr:\n3300.0 0.1\n3310.0 0.2\n"
	odf := " 2\n 0 0.0 10\n"
	par := " 3 0 3\n 0 1\n 2 1\n 1 10\n 0.0 1.0 0\n 3305.0 -5.0 5.0\n 1e-5 1e-5 1e-6\n 0 0.0\n 0\n 1 0\n 0 0\n 0 0\n 1e-6 0\n 40 21 20 8 0\n 0 0 0\n flag\n 0 0 0 0 1 0\n 1 0 0 0 0 0 0 0\n 1 0 1 0 1 0 0 0\n 2.005 0 2.005 0 2.005 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 1e5 0 1e5 0 1e5 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n"
	for name, content := range map[string]string{
		"namODFR.nam": nam,
		"ODF.par":     odf,
		"start.par":   par,
		"exp.esr":     esr,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	selfExe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	var manager Manager
	result, err := manager.Run(context.Background(), Request{
		Dir:  dir,
		Bin:  selfExe,
		Mode: ModeFit,
	}, nil)
	if err == nil || !strings.Contains(err.Error(), "ParOut/SpecOut") {
		t.Fatalf("expected ModeFit to reject empty output paths before running solver, got result=%+v err=%v", result, err)
	}
	if result.Status != "failed" {
		t.Fatalf("expected failed status, got %+v", result)
	}
}

func TestGuiModesRejectDescendingExperimentalFieldBeforeStartingSolver(t *testing.T) {
	dir := t.TempDir()
	par, err := odfr.MarshalPar(&odfr.ParFile{
		Kcontrol: 3, Naver: 1, KeySpExp: 1, ShiftExp: 5, Sites: make([]odfr.SiteParams, 1),
	})
	if err != nil {
		t.Fatal(err)
	}
	const esr = "Spectr:\n3310 2\n3300 1\n3290 -1\n"
	for name, content := range map[string][]byte{
		"namODFR.nam": []byte("1\nodf.par,odf-out.par, 1\nstart.par,final.par,down.esr,final.dat, 0\nend\n"),
		"start.par":   par,
		"down.esr":    []byte(esr),
	} {
		if err := os.WriteFile(filepath.Join(dir, name), content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, mode := range []string{ModeCalc, ModeFit} {
		t.Run(mode, func(t *testing.T) {
			var manager Manager
			result, err := manager.Run(context.Background(), Request{
				Dir: dir, Mode: mode, Bin: filepath.Join(dir, "solver-not-installed"),
			}, func(event Event) {
				if event.Kind == "started" {
					t.Error("unsafe spectrum should be detected before starting")
				}
			})
			if err == nil || !strings.Contains(err.Error(), `task 1 spectrum 1: down.esr: experimental field must increase`) {
				t.Fatalf("expected a field-order diagnostic, got result=%+v err=%v", result, err)
			}
			if result.Status != "failed" {
				t.Fatalf("expected failed status, got %+v", result)
			}
			remaining, err := os.ReadFile(filepath.Join(dir, "down.esr"))
			if err != nil || string(remaining) != esr {
				t.Fatalf("input changed: %q, err=%v", remaining, err)
			}
			if staged, err := filepath.Glob(filepath.Join(dir, ".odfr-run-*")); err != nil || len(staged) != 0 {
				t.Fatalf("unexpected staged files: %v, err=%v", staged, err)
			}
		})
	}
}
