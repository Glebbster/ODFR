package app

import (
	"testing"
)

func TestManagedSaveRefusesChangesToSharedNAM(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	dir := t.TempDir()
	svc := NewService(t.Context(), nil)
	base, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := svc.CreateModeling(CreateModelingRequest{
		Dir: dir, NamPath: base.Nam.Path, Name: "trial", Revision: base.Revision,
		Tasks: []TaskInputs{{Pars: base.Tasks[0].Pars, Odf: base.Tasks[0].Odf}},
	})
	if err != nil {
		t.Fatal(err)
	}
	par := m.Tasks[0].Pars[0]
	before := sha256File(t, par.Path)
	par.Sites[0].Shift.Value = 11.125
	sp := &m.Nam.Tasks[0].Spectra[0]
	original := *sp
	for _, kind := range []string{"odfType", "specIn"} {
		*sp = original
		if kind == "odfType" {
			sp.OdfType = 2
		} else {
			sp.SpecIn = "other.esr"
		}
		_, err = svc.SaveWorkspace(SaveRequest{Dir: dir, Nam: m.Nam, Label: "trial", Revision: m.Revision,
			Tasks: []TaskInputs{{Pars: m.Tasks[0].Pars, Odf: m.Tasks[0].Odf}}})
		if err == nil {
			t.Errorf("ignored %s change on shared NAM", kind)
		}
		if sha256File(t, par.Path) != before {
			t.Errorf("%s changed PAR before validating NAM", kind)
		}
	}
}
