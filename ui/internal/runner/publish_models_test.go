package runner

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func TestGUIModelPublicationValidation(t *testing.T) {
	for _, test := range []struct {
		name           string
		invalidPAR     string
		resultODFSites int
		want           string
	}{
		{"overflow in a secondary PAR", "**************** -5 5", 1, "second.par:6:"},
		{"nonfinite in a secondary PAR", "NaN -5 5", 1, "second.par:6:"},
		{"extra site in the ODF", "", 2, "extra ODF site block 2; expected 1"},
		{"missing ODF site", "", 0, "expected 1 ODF site blocks"},
		{"valid alternate PAR and ODF layouts", "", 1, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := t.TempDir()
			stage := filepath.Join(dir, "stage")
			if err := os.Mkdir(stage, 0700); err != nil {
				t.Fatal(err)
			}
			write := func(name string, data []byte) {
				t.Helper()
				if err := os.WriteFile(workspace.Resolve(dir, name), data, 0600); err != nil {
					t.Fatal(err)
				}
			}
			par := &odfr.ParFile{Kcontrol: 2, Nfld: 16, B0: 3350, Sites: []odfr.SiteParams{{}}}
			parData, err := odfr.MarshalPar(par)
			if err != nil {
				t.Fatal(err)
			}
			write("a.par", parData)
			write("b.par", parData)
			write("stage/a.par", parData)
			write("stage/b.par", parData)
			odfData, err := odfr.MarshalOdf(odfr.MinimalOdf(2, test.resultODFSites))
			if err != nil {
				t.Fatal(err)
			}
			nam := &odfr.NamFile{Path: workspace.CanonicalNam, Tasks: []odfr.NamTask{{Index: 1,
				OdfIn: "odf-in.par", OdfOut: "odf-out.par", Spectra: []odfr.NamSpectrum{
					{ParIn: "a.par", ParOut: "first.par", SpecIn: "a.esr", SpecOut: "first.dat", OdfType: 2},
					{ParIn: "b.par", ParOut: "second.par", SpecIn: "b.esr", SpecOut: "second.dat", OdfType: 2},
				}}}}
			target, err := workspace.ResolveRunTarget(dir, nam, "")
			if err != nil {
				t.Fatal(err)
			}
			run, outputs, err := (runFiles{dir: dir, path: stage}).guiNam(nam, target, nam, true, false)
			if err != nil {
				t.Fatal(err)
			}
			task := run.Tasks[0]
			write(filepath.Join("stage", task.OdfOut), append(odfData, []byte("\n! *** explanatory comment\n Order parameters for macro ODF,site 1:\n ODFtype: 2 j,m - even\n 0 1.0\n")...))
			const dat = "ODFR5, sample.esr, sample.par, odf.par\nC SSE_W= 0 SSE_UNW= 1 RED_W= 0 RED_UNW= 1\nHexp, Sexp, Hmod, Smod\n1 2 1 0\n"
			write(filepath.Join("stage", task.Spectra[0].ParOut), parData)
			for _, spec := range task.Spectra {
				write(filepath.Join("stage", spec.SpecOut), []byte(dat))
			}
			secondary := strings.Split(string(parData), "\n")
			// Secondary legacy PAR files can omit KeyCov; stars in a comment are valid.
			secondary[0] = "2 0 ! no KeyCov ***"
			if test.invalidPAR != "" {
				secondary[5] = test.invalidPAR
			}
			write(filepath.Join("stage", task.Spectra[1].ParOut), []byte(strings.Join(secondary, "\n")))
			seed := []byte("previous output")
			for _, output := range outputs {
				if !output.optional {
					write(output.to, seed)
				}
			}
			err = publish(outputs)
			if test.want != "" && (err == nil || !strings.Contains(err.Error(), test.want)) {
				t.Errorf("expected %q publication error, got %v", test.want, err)
			} else if test.want == "" && err != nil {
				t.Errorf("valid publication rejected: %v", err)
			}
			for _, output := range outputs {
				if output.optional {
					continue
				}
				if unchanged := bytes.Equal(mustRead(t, output.to), seed); unchanged != (test.want != "") {
					t.Errorf("unexpected publication for %s", output.to)
				}
			}
		})
	}
}
