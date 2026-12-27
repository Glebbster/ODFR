package app

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func TestResultOdfSiteCountDiagnostics(t *testing.T) {
	for _, tc := range []struct {
		name        string
		odfType     int
		archivedPAR int
		archivedODF int
		want        string
	}{
		{"exact with report tail", 2, 2, 2, ""},
		{"extra with same control", 2, 2, 3, "extra ODF site block 3; expected 2"},
		{"missing macro site", 2, 2, 1, "expected 2 ODF site blocks"},
		{"missing isotropic block", 0, 2, 1, "expected 2 ODF site blocks"},
		{"valid isotropic output", 0, 2, 2, ""},
		{"valid archive after input site count changed", 2, 3, 3, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			write := func(name string, data []byte, err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
					t.Fatal(err)
				}
			}
			par := &odfr.ParFile{Kcontrol: 3, Nfld: 32, Sites: make([]odfr.SiteParams, 2)}
			parData, err := odfr.MarshalPar(par)
			write("start.par", parData, err)
			par.Sites = make([]odfr.SiteParams, tc.archivedPAR)
			parData, err = odfr.MarshalPar(par)
			write("result.par", parData, err)
			write("exp.esr", []byte("sample\nSpectr:\n100 1\n101 2\n102 0\n"), nil)
			nam := &odfr.NamFile{Tasks: []odfr.NamTask{{Index: 1, OdfIn: "odf.par", OdfOut: "odf-result.par", Spectra: []odfr.NamSpectrum{
				{ParIn: "start.par", ParOut: "result.par", SpecIn: "exp.esr", OdfType: tc.odfType},
			}}}}
			namData, err := odfr.MarshalNam(nam)
			write(workspace.CanonicalNam, namData, err)
			input := odfr.MinimalOdf(tc.odfType, 2)
			input.Control = 1
			inputData, err := odfr.MarshalOdf(input)
			if tc.odfType < 2 {
				// The Fortran input reader uses only the header in this mode.
				inputData = []byte("1\n0 0 3000\n")
			}
			write("odf.par", inputData, err)
			result := odfr.MinimalOdf(tc.odfType, tc.archivedODF)
			result.Control = input.Control
			resultData, err := odfr.MarshalOdf(result)
			resultData = append(resultData, []byte("\n! ODF with neg.part is the site heading\n Order parameters for macro ODF,site 1:\n ODFtype: 2 j,m - even\n 0 1.0000\n")...)
			write("odf-result.par", resultData, err)

			app := &Service{}
			snapshot, err := app.OpenWorkspace(dir, "")
			if err != nil || snapshot.Tasks[0].Odf == nil {
				t.Fatalf("expected the input ODF to load: %v", err)
			}
			view, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir})
			if err != nil {
				t.Fatal(err)
			}
			archive, err := app.LoadRunResult(dir, workspace.CanonicalNam, "", 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, got := range []struct {
				name   string
				odf    *odfr.OdfFile
				issues []string
			}{{"spectrum", view.ResultOdf, view.Issues}, {"run", archive.ResultOdf, archive.Issues}} {
				if tc.want == "" {
					if got.odf == nil || len(got.odf.Sites) != tc.archivedODF || !bytes.Equal(got.odf.Source, resultData) {
						t.Errorf("%s: expected %d sites and unchanged report tail, got %v", got.name, tc.archivedODF, got.issues)
					}
				} else if got.odf != nil || !strings.Contains(strings.Join(got.issues, "\n"), tc.want) {
					t.Errorf("%s: expected unavailable result and %q diagnostic, got result=%t issues=%v", got.name, tc.want, got.odf != nil, got.issues)
				}
			}
			if tc.want == "" && view.ResultOdfIssue != "" || tc.want != "" && !strings.Contains(view.ResultOdfIssue, tc.want) {
				t.Errorf("unexpected ODF plot diagnostic: %q, want %q", view.ResultOdfIssue, tc.want)
			}
		})
	}
}

func TestSpectrumViewOmitsOnlyModeSpecificPlaceholder(t *testing.T) {
	dir := t.TempDir()
	if err := copySet(filepath.Join(fixtureDir(t), "py40"), dir); err != nil {
		t.Fatal(err)
	}
	app := &Service{}
	snapshot, err := app.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	original := snapshot.Nam.Tasks[0].Spectra[0]
	dummy := []byte("Does not complete")
	nativeDat, err := os.ReadFile(filepath.Join(dir, original.SpecOut))
	if err != nil || !bytes.Contains(nativeDat, dummy) {
		t.Fatalf("expected legacy placeholder in fixture: %v", err)
	}
	write := func(t *testing.T, path string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, path), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	const diagnostic = "Too many function evaluations"
	for _, test := range []struct {
		label         string
		resultControl int
		line          string
		want          string
	}{
		{"nl2sol", 3, string(dummy), ""},
		{"calc", 2, string(dummy), ""},
		{"minpack", 0, string(dummy), string(dummy)},
		{"diagnostic", 0, diagnostic, diagnostic},
		{"unknown", -1, string(dummy), string(dummy)},
	} {
		t.Run(test.label, func(t *testing.T) {
			labeled, err := workspace.ApplyLabel(snapshot.Nam, test.label)
			if err != nil {
				t.Fatal(err)
			}
			spec := labeled.Tasks[0].Spectra[0]
			write(t, spec.SpecOut, bytes.Replace(nativeDat, dummy, []byte(test.line), 1))
			write(t, workspace.StartPath(original, spec, test.label, false), nativeDat)
			if test.resultControl >= 0 {
				result, err := odfr.ReadPar(filepath.Join(dir, original.ParOut))
				if err != nil {
					t.Fatal(err)
				}
				result.Kcontrol = test.resultControl
				contents, err := odfr.MarshalPar(result)
				if err != nil {
					t.Fatal(err)
				}
				write(t, spec.ParOut, contents)
			}
			view, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir, Label: test.label})
			if err != nil || view.Finish == nil || view.Start == nil {
				t.Fatalf("expected start and finish views: %v", err)
			}
			if status, _ := view.Finish.Metadata["fit_status"].(string); status != test.want {
				t.Errorf("finish status = %q, want %q", status, test.want)
			}
			if status, present := view.Start.Metadata["fit_status"]; present {
				t.Errorf("start status = %q, want no solver status on calculation", status)
			}
		})
	}
}

func TestSpectrumViewUsesSavedNaverForFinishResidual(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	par := &odfr.ParFile{Kcontrol: 2, Naver: 1, KeySpExp: 1, Sites: make([]odfr.SiteParams, 1)}
	input, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	write("input.par", input)
	par.Naver = 2
	result, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	write("result.par", result)
	write(workspace.CanonicalNam, []byte("1\nodf.par,odf-out.par, 1\ninput.par,result.par,exp.esr,result.dat, 0\nend\n"))
	write("exp.esr", []byte("Spectr:\n100 0\n101 1\n102 4\n103 9\n104 16\n105 25\n"))
	const dat = "Hexp, Sexp, Hmod, Smod\n100 0 102.5 1\n101 1\n102 4\n103 9\n104 16\n105 25\n"
	write("result.dat", []byte(dat))
	write("result_start.dat", []byte(dat))

	app := &Service{}
	view, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir})
	if err != nil {
		t.Fatal(err)
	}
	if view.Naver != 1 || len(view.ResidualStart) != 1 || view.ResidualStart[0] != 5.5 {
		t.Errorf("expected current Naver in start residual, got %v", view.ResidualStart)
	}
	if len(view.ResidualFinish) != 1 || view.ResidualFinish[0] != 6.5 {
		t.Errorf("expected archived Naver in finish residual, got %v", view.ResidualFinish)
	}
	if err := os.Remove(filepath.Join(dir, "result.par")); err != nil {
		t.Fatal(err)
	}
	view, err = app.LoadSpectrumView(SpectrumViewRequest{Dir: dir})
	if err != nil {
		t.Fatal(err)
	}
	if len(view.ResidualFinish) != 1 || view.ResidualFinish[0] != 5.5 {
		t.Errorf("expected fallback to current Naver without a result PAR, got %v", view.ResidualFinish)
	}
}

func TestSpectrumViewFractionsUseInheritedSiteCount(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	write := func(t *testing.T, name string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	nam := &odfr.NamFile{Tasks: []odfr.NamTask{{Index: 1, OdfIn: "odf.par", Spectra: []odfr.NamSpectrum{
		{ParIn: "first.par", SpecIn: "exp.esr", SpecOut: "first.dat"},
		{ParIn: "second.par", SpecIn: "exp.esr", SpecOut: "second.dat"},
	}}}}
	namData, err := odfr.MarshalNam(nam)
	if err != nil {
		t.Fatal(err)
	}
	write(t, workspace.CanonicalNam, namData)
	write(t, "odf.par", []byte("1\n0 0 3000\n"))
	write(t, "exp.esr", []byte("Spectr:\n3300 0\n3301 1\n"))
	writePar := func(t *testing.T, name string, siteCount int) {
		t.Helper()
		par := &odfr.ParFile{Kcontrol: 3, KeyIparm: 0, KeySpExp: 1, Nfld: 32, Sites: make([]odfr.SiteParams, siteCount)}
		parData, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		write(t, name, parData)
	}
	writePar(t, "first.par", 2)
	writePar(t, "second.par", 1)
	data := []byte("Hexp , Sexp , Hmod , Smod\n3300 0 3300 0 0 0\n3301 1 3301 4 1 3\n")
	write(t, "second_start.dat", data)
	write(t, "second.dat", data)

	service := &Service{}
	checkFractions := func(t *testing.T, want []float64) {
		t.Helper()
		view, err := service.LoadSpectrumView(SpectrumViewRequest{Dir: dir, Spectrum: 1})
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(view.StartFractions, want) || !slices.Equal(view.FinishFractions, want) {
			t.Errorf("fractions: start %v, finish %v, want %v", view.StartFractions, view.FinishFractions, want)
		}
	}
	t.Run("explicit components with inherited sites", func(t *testing.T) {
		checkFractions(t, []float64{25, 75})
	})
	t.Run("explicit components after the input site count changes", func(t *testing.T) {
		writePar(t, "first.par", 1)
		checkFractions(t, []float64{25, 75})
	})
	t.Run("total-only curve with inherited single site", func(t *testing.T) {
		writePar(t, "first.par", 1)
		writePar(t, "second.par", 2)
		total := []byte("Hexp , Sexp , Hmod , Smod\n3300 0 3300 0\n3301 1 3301 4\n")
		write(t, "second_start.dat", total)
		write(t, "second.dat", total)
		checkFractions(t, []float64{100})
	})
}
