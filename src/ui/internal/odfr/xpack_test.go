package odfr

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestXpackDeclaredAndEffective(t *testing.T) {
	first := &ParFile{B0: 3300, Nfld: 512, Sites: []SiteParams{
		{G: [3]ParamVal{{Flag: 6}, {Flag: 7}, {Flag: 8}}, W: [3]ParamVal{{}, {Flag: 5}, {}}, Phase: ParamVal{Flag: 11}},
		{SiteType: 1, G: [3]ParamVal{{Flag: 1}}, Content: ParamVal{Flag: 1},
			AddNuclei: []AddNucleus{{In2: 1, APr: ParamVal{Flag: 11}}, {In2: 1, APr: ParamVal{Flag: 11}, Eq: 1}}},
	}}
	later := &ParFile{B0: 3300, Nfld: 512, Sites: []SiteParams{
		{G: [3]ParamVal{{Flag: 0}, {Flag: 11}, {Flag: 12}}, W: [3]ParamVal{{}, {Flag: 15}}, Angles: [3]ParamVal{{}, {Value: 30}, {}}},
		{Phase: ParamVal{Flag: 11}},
	}}
	odf := MinimalOdf(2, 2)
	odf.Sites[0].Jmx = 2
	odf.Sites[0].Rows[0].Coefficients[0].Flag = 1
	odf.Sites[0].Rows = append(odf.Sites[0].Rows, OdfRow{Rank: 2, Coefficients: []ParamVal{{Flag: 1}, {Flag: 1}}})
	odf.Sites[1].KeyOdf = 1
	odf.Sites[1].Rows[0].Coefficients[0].Flag = 1
	odf.Control = 1
	pars := []*ParFile{first, later}
	got := RecomputeFileNprm(pars, odf)
	want := PackCounts{FileNprm: []int{6, 3}, EffectiveFileNprm: []int{5, 2}, Nprm4: 2, JVar: 9, Dependent: 2}
	if !reflect.DeepEqual(got, want) || first.FileNprm != 6 || later.FileNprm != 3 {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	inherited := ComputeInheritance(pars)
	for _, path := range []string{"shiftExp", "nfld", "sites.0.g.0.value", "sites.0.basis", "sites.0.angles.2.value"} {
		if !inherited[1][path] {
			t.Errorf("%s should be inherited", path)
		}
	}
	for _, path := range []string{"sites.0.angles.0.value", "sites.0.angles.1.value", "sites.0.g.1.value", "sites.0.g.2.value", "sites.0.w.1.value"} {
		if inherited[1][path] {
			t.Errorf("%s should remain editable", path)
		}
	}
	later.KeyIparm = 1
	inherited = ComputeInheritance(pars)
	if inherited[1]["nfld"] || inherited[1]["sites.0.basis"] || !inherited[1]["shiftExp"] {
		t.Errorf("unexpected inheritance with independent integers: %+v", inherited[1])
	}
}

func TestActiveVariablesMatchXpackOrder(t *testing.T) {
	first := &ParFile{Kcontrol: 2, Sites: []SiteParams{
		{
			Phase:     ParamVal{Value: 42, Flag: 11},
			G:         [3]ParamVal{{Value: 2.012, Flag: 2}, {Value: 2.011, Flag: 6}, {Value: 2.010, Flag: 7}},
			D:         [3]ParamVal{{}, {Value: 0.1, Flag: 2}},
			Angles:    [3]ParamVal{{}, {Value: 30, Flag: 1}},
			AddNuclei: []AddNucleus{{In2: 1, APl: ParamVal{Value: 5, Flag: 1}}, {In2: 1, APl: ParamVal{Value: 8, Flag: 1}, Eq: 1}},
		},
		{SiteType: 1, G: [3]ParamVal{{Value: 2.01, Flag: 2}}, Content: ParamVal{Value: .5, Flag: 1}},
	}}
	later := &ParFile{Sites: []SiteParams{
		{
			G:     [3]ParamVal{{Value: 2.020, Flag: 12}, {Value: 2.021, Flag: 10}, {Value: 2.022, Flag: 11}},
			Jumps: [3]ParamVal{{Value: 1e6, Flag: 12}},
		},
		{D: [3]ParamVal{{Value: 1234, Flag: 11}}},
	}}
	odf := MinimalOdf(2, 2)
	odf.Control = 4
	odf.Sites[0].Jmx = 2
	odf.Sites[0].Rows = append(odf.Sites[0].Rows, OdfRow{Rank: 2, Coefficients: []ParamVal{
		{Value: 5, Flag: 1}, {Value: 6, Flag: 1}, {Value: 7, Flag: 2},
	}})
	odf.Sites[1].KeyOdf = 1
	odf.Sites[1].Rows[0].Coefficients[0].Flag = 1
	got := ActiveVariables([]*ParFile{first, later}, odf)
	want := []struct {
		path, label, transform           string
		value, optimizer                 float64
		flag, sourceFlag, spectrum, site int
		generated                        bool
	}{
		{"pars.0.sites.0.g.0.value", "gxx", "g_milli", 2.012, 12, 2, 2, 1, 1, false},
		{"pars.0.sites.0.g.1.value", "gyy", "", 2.011, 2.011, 1, 6, 1, 1, false},
		{"pars.0.sites.0.g.2.value", "gzz", "", 2.010, 2.010, 1, 7, 1, 1, false},
		{"pars.0.sites.0.d.1.value", "Dy", "log10", 0.1, 0, 2, 2, 1, 1, false},
		{"pars.0.sites.0.angles.1.value", "psi", "", 30, 0, 1, 1, 1, 1, false},
		{"pars.0.sites.0.addNuclei.0.aPar.value", "A∥ (nucleus 1)", "", 5, 5, 1, 1, 1, 1, false},
		{"pars.0.sites.1.content.value", "Content", "", .5, .5, 1, 1, 1, 2, false},
		{"pars.0.sites.0.phase.value", "Phase", "", 42, 42, 11, 11, 1, 1, false},
		{"pars.1.sites.0.g.0.value", "gxx", "g_milli", 2.020, 20, 12, 12, 2, 1, false},
		{"pars.1.sites.0.g.1.value", "gyy", "", 2.021, 2.021, 11, 10, 2, 1, true},
		{"pars.1.sites.0.jumps.0.value", "djf", "log10", 1e6, 6, 12, 12, 2, 1, false},
		{"pars.1.sites.1.d.0.value", "Dx", "", 1234, 1234, 11, 11, 2, 2, false},
		{"odf.sites.0.rows.1.coefficients.0.value", "ODF A2,0", "", 5, 5, 1, 1, 1, 1, false},
		{"odf.sites.0.rows.1.coefficients.2.value", "ODF A2,2", "", 7, 7, 2, 2, 1, 1, false},
	}
	if len(got) != len(want) {
		t.Fatalf("got %d variables, expected %d: %+v", len(got), len(want), got)
	}
	for i, varInfo := range got {
		v := want[i]
		if varInfo.Index != i+1 || varInfo.Path != v.path || varInfo.Label != v.label ||
			varInfo.Transform != v.transform || varInfo.Value != v.value || math.Abs(varInfo.OptimizerValue-v.optimizer) > 1e-12 ||
			varInfo.Flag != v.flag || varInfo.SourceFlag != v.sourceFlag || varInfo.Spectrum != v.spectrum ||
			varInfo.Site != v.site || varInfo.Generated != v.generated {
			t.Errorf("xfit index %d: got %+v, want %+v", i+1, varInfo, v)
		}
	}
}

func TestActiveVariablesPy40Golden(t *testing.T) {
	root := os.Getenv("ODFR_GOLDEN_DIR")
	if root == "" {
		t.Skip("set ODFR_GOLDEN_DIR to run the real ODFR5 fixtures")
	}
	dir := filepath.Join(root, "test-runs", "v2-a-xpack-py40")
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		t.Skip("optional direct v2 xpack solver run unavailable")
	}
	par, err := ReadPar(filepath.Join(dir, "start.par"))
	if err != nil {
		t.Fatal(err)
	}
	odf, err := ReadOdf(filepath.Join(dir, "ODF.par"), 0, len(par.Sites))
	if err != nil {
		t.Fatal(err)
	}
	got := ActiveVariables([]*ParFile{par}, odf)
	step, err := ReadOptimizationStep(filepath.Join(dir, "optimization_steps", "fit_000001", "step_000000.dat"))
	if err != nil {
		t.Fatal(err)
	}
	want, ok := step.Metadata["x_optimizer"].([]float64)
	if !ok || len(got) != len(want) || len(want) != 18 {
		t.Fatalf("unexpected optimizer lengths: model %d, step %d", len(got), len(want))
	}
	for i, varInfo := range got {
		if math.Abs(varInfo.OptimizerValue-want[i]) > 1e-12*math.Max(1, math.Abs(want[i])) {
			t.Errorf("xfit %d (%s): Go %.16g, Fortran %.16g", i+1, varInfo.Path, varInfo.OptimizerValue, want[i])
		}
	}
}

func TestActiveVariableLibrationAgainstFortran(t *testing.T) {
	// Reference values are printed with ES24.16E3 by a driver linked to
	// librat.for from e2266a5. The angles exercise all axes and frames.
	want := [4][6]float64{
		{2.0064434116442347, 2.0054723206718683, 2.0089842676838967, 12.100196028455958, 7.563692039836645, 24.3361119317074},
		{2.0027148895431588, 2.0066818918568075, 2.0115032186000334, 5.279860689637551, 5.367647642704719, 33.35249166765774},
		{2.0026308610409194, 2.0067904823026597, 2.0114786566564216, 5.163613856957148, 5.767011724386844, 33.06937441865602},
		{2.0027240977702228, 2.0066729228816507, 2.0115029793481263, 5.307401053463218, 5.341537805905539, 33.351061140631245},
	}
	for i, reference := range want {
		par := &ParFile{Sites: []SiteParams{{
			KeyLib: i + 1, In2: 2,
			G:    [3]ParamVal{{Value: 2.0023, Flag: 2}, {Value: 2.0069, Flag: 2}, {Value: 2.0117, Flag: 2}},
			A:    [3]ParamVal{{Value: 4.7, Flag: 1}, {Value: 5.3, Flag: 1}, {Value: 34, Flag: 1}},
			Lib1: [3]ParamVal{{Value: 5}, {Value: 14}, {Value: 23}},
			Lib2: [3]ParamVal{{Value: 17}, {Value: 29}, {Value: 51}},
		}}}
		got := ActiveVariables([]*ParFile{par}, nil)
		if len(got) != len(reference) {
			t.Fatalf("libration mode %d: unexpected variable count %d", i+1, len(got))
		}
		for k, variable := range got {
			optimizer := reference[k]
			if k < 3 {
				optimizer = (optimizer - 2) * 1000
			}
			if math.Abs(variable.Value-reference[k]) > 5e-14 || math.Abs(variable.OptimizerValue-optimizer) > 5e-12 {
				t.Errorf("libration mode %d, xfit %d: got %+v, want %g / %g", i+1, k+1, variable, reference[k], optimizer)
			}
		}
	}
}

func TestXpackValidationAndSymmetry(t *testing.T) {
	site := SiteParams{In2: 2, Shift: ParamVal{Flag: 1},
		G: [3]ParamVal{{Flag: 1}, {Flag: 2}, {Flag: 1}}, A: [3]ParamVal{{Flag: 12}}, D: [3]ParamVal{{Flag: 95}}}
	par := &ParFile{Sites: []SiteParams{site, {G: [3]ParamVal{{Flag: 91}}, D: [3]ParamVal{{Flag: 91}}}}}
	diagnostics := ValidateTask([]*ParFile{par}, nil)
	severity := make(map[string]string)
	for _, entry := range diagnostics {
		severity[entry.Path] = entry.Severity
	}
	for _, path := range []string{"pars.0.b0", "pars.0.nfld", "pars.0.sites.0.shift.flag", "pars.0.sites.0.a.0.flag", "pars.0.sites.0.d.0.flag", "pars.0.sites.1.d.0.flag"} {
		if severity[path] != "error" {
			t.Errorf("expected error at %s, got %+v", path, diagnostics)
		}
	}
	if severity["pars.0.sites.0.basis"] != "warning" {
		t.Errorf("expected basis warning, got %+v", diagnostics)
	}
	for _, test := range []struct {
		kind, mode string
		flag       int
		want       [3]int
	}{
		{"g", "iso", 1, [3]int{1, 5, 5}},
		{"A", "axial", 1, [3]int{1, 4, 1}},
		{"w", "axial", 11, [3]int{11, 15, 11}},
		{"d", "rhombic", 12, [3]int{12, 12, 12}},
	} {
		flags, err := ApplyTensorSymmetry(test.kind, test.mode, test.flag)
		if err != nil || flags != test.want {
			t.Errorf("%s/%s flags %v, want %v (%v)", test.kind, test.mode, flags, test.want, err)
		}
	}
}
