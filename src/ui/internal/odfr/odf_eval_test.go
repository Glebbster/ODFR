package odfr

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func odfNear(t *testing.T, name string, got, want, tolerance float64) {
	t.Helper()
	if !finite(got) || math.Abs(got-want) > tolerance {
		t.Errorf("%s = %.17g, want %.17g ± %g", name, got, want, tolerance)
	}
}

func TestODFSmallDMatchesFortranPhase(t *testing.T) {
	const beta = 1.145
	d := smallDToZero(30, math.Cos(beta))
	// Wignermy.f from e2266a5, evaluated at this beta by a direct driver.
	want := []float64{
		-0.13743447391866739, 0.37971819417342317, 0.063684073500641619,
		-0.46143768095371862, 0.35970763278174017,
	}
	for m, value := range want {
		odfNear(t, "Fortran d^4", d[4][m], value, 2e-15)
	}
	odfNear(t, "Fortran d^30_(17,0)", d[30][17], 0.15873756308526155, 5e-10)
	norm := d[30][0] * d[30][0]
	for m := 1; m <= 30; m++ {
		norm += 2 * d[30][m] * d[30][m]
	}
	odfNear(t, "unitary d^30 column", norm, 1, 1e-14)
	pole := smallDToZero(30, -1)
	odfNear(t, "even pole", pole[30][0], 1, 1e-14)
	odfNear(t, "odd pole", pole[29][0], -1, 1e-14)
	odfNear(t, "higher order at the pole", pole[30][17], 0, 0)
}

func TestMacroODFControlsAndAliasKeys(t *testing.T) {
	variants := []struct {
		name             string
		control, odfType int
		rank2            []float64
		mode             string
		axial            bool
		wig1, wig2       float64
	}{
		{"orthorhombic", 0, 2, []float64{.5, .25}, "orthorhombic", false, 0, .25},
		{"odd-harmonics", 0, 3, []float64{.5, .4, .25}, "nonorthorhombic", false, .4, .25},
		{"axial-control", 1, 3, []float64{.5, .4, .25}, "axial", true, 0, 0},
		{"frozen", 2, 3, []float64{.5, .4, .25}, "nonorthorhombic", false, .4, .25},
		{"convert-even-to-full", 3, 3, []float64{.5, .25}, "nonorthorhombic", false, 0, .25},
		{"convert-full-to-even", 4, 2, []float64{.5, .4, .25}, "orthorhombic", false, 0, .25},
	}
	par := &ParFile{Sites: []SiteParams{{}, {}, {}}}
	for _, sample := range variants {
		t.Run(sample.name, func(t *testing.T) {
			site := func(base float64, key int) OdfSite {
				row := OdfRow{Rank: 2}
				for _, coefficient := range sample.rank2 {
					row.Coefficients = append(row.Coefficients, ParamVal{Value: coefficient, Flag: 1})
				}
				return OdfSite{Jmx: 2, KeyOdf: key, Rows: []OdfRow{
					{Rank: 0, Coefficients: []ParamVal{{Value: base}}},
					row,
				}}
			}
			file := &OdfFile{OdfType: sample.odfType, Control: sample.control, Knet: 3000,
				Sites: []OdfSite{site(2, 0), site(9, 2), site(-3, -1)},
			}
			data, err := MarshalOdf(file)
			if err != nil {
				t.Fatal(err)
			}
			odf, err := ParseOdf("control.par", data, file.OdfType, len(par.Sites))
			if err != nil {
				t.Fatal(err)
			}
			got, err := EvaluateODF(par, odf, 0)
			if err != nil {
				t.Fatal(err)
			}
			if got.Mode != sample.mode || got.Axial != sample.axial || got.MeanNormalized || !got.MomentsDefined {
				t.Fatalf("unexpected distribution metadata %+v", got)
			}
			// A000=2 stays in the plotted density. The moments divide by A000.
			odfNear(t, "raw pole scale", got.Values[0][0], 2.5, 2e-14)
			odfNear(t, "S2 under raw scale", got.S2, .05, 1e-15)
			odfNear(t, "S4", got.S4, 0, 1e-15)
			odfNear(t, "positive P has zero negative part", got.NegativeFraction, 0, 0)
			beta60 := 30
			d10 := -math.Sqrt(3.0/2) * math.Sqrt(3.0/4) / 2
			d20 := math.Sqrt(3.0/8) * 3.0 / 4
			expected := 2 + 0.5*(-0.125) + 2*sample.wig1*d10 + 2*sample.wig2*d20
			odfNear(t, "signed harmonic superposition", got.Values[0][beta60], expected, 1e-14)
			if sample.axial {
				if len(got.Alpha) != 1 || got.Alpha[0] != 0 {
					t.Fatalf("axial alpha: %v", got.Alpha)
				}
			} else {
				if len(got.Alpha) != 72 || got.Alpha[71] != 355 || len(got.Beta) != 91 || got.Beta[90] != 180 {
					t.Fatalf("unexpected display axes %v %v", got.Alpha, got.Beta)
				}
				odfNear(t, "odd term flips with alpha+180", got.Values[36][beta60], expected-4*sample.wig1*d10, 1e-14)
			}
			alias, err := EvaluateODF(par, odf, 1)
			if err != nil {
				t.Fatal(err)
			}
			odfNear(t, "keyODF 2 inherits site one", alias.Values[0][beta60], got.Values[0][beta60], 0)
			skipped, err := EvaluateODF(par, odf, 2)
			if err != nil || skipped.Mode != "isotropic" || skipped.Values[0][beta60] != 1 {
				t.Fatalf("negative keyODF uses uniform weighting: %+v %v", skipped, err)
			}
		})
	}
	mismatched := MinimalOdf(2, 1)
	mismatched.Control = 3
	if _, err := EvaluateODF(par, mismatched, 0); err == nil {
		t.Fatal("expected a mismatched conversion layout to be rejected")
	}
}

func TestODFZeroAndNegativeMass(t *testing.T) {
	file := MinimalOdf(2, 1)
	model := &ParFile{Sites: []SiteParams{{}}}
	param := &file.Sites[0]
	param.Rows[0].Coefficients[0].Value = 0
	zero, err := EvaluateODF(model, file, 0)
	if err != nil || zero.MomentsDefined || zero.MeanNormalized || zero.Values[0][0] != 0 ||
		zero.S2 != 0 || zero.S4 != 0 || zero.NegativeFraction != 0 {
		t.Fatalf("zero density should be finite with undefined moments: %+v %v", zero, err)
	}
	if _, err := json.Marshal(zero); err != nil {
		t.Fatal(err)
	}
	param.Jmx = 2
	param.Rows = append(param.Rows, OdfRow{Rank: 2, Coefficients: []ParamVal{{Value: -2}, {}}})
	signed, err := EvaluateODF(model, file, 0)
	if err != nil {
		t.Fatal(err)
	}
	if signed.MomentsDefined || signed.MeanNormalized || signed.Values[0][0] != -2 {
		t.Fatalf("zero signed mean should preserve sign and scale: %+v", signed)
	}
	odfNear(t, "half of absolute mass is negative", signed.NegativeFraction, .5, 1e-14)
	param.Rows[0].Coefficients[0].Value = -3
	negative, err := EvaluateODF(model, file, 0)
	if err != nil {
		t.Fatal(err)
	}
	if negative.MeanNormalized {
		t.Fatal("negative A000 must never invert the plotted density")
	}
	odfNear(t, "all-negative P", negative.NegativeFraction, 1, 1e-14)
	odfNear(t, "raw all-negative pole", negative.Values[0][0], -5, 1e-14)
}

func TestPotentialODFMatchesFortran(t *testing.T) {
	par := &ParFile{Sites: []SiteParams{
		{
			Pot1: [3]ParamVal{{Value: 1}, {Value: .6}, {Value: .2}},
			Pot2: [3]ParamVal{{Value: .1}, {Value: -.5}, {Value: 2.5}},
		},
		{SiteType: 1},
	}}
	local, err := EvaluateODF(par, MinimalOdf(0, 2), 1)
	if err != nil {
		t.Fatal(err)
	}
	// OrdParPot linked directly against e2266a5 ODFint.for and INKOR
	// with knet=100000. Its integration error sets the comparison budget.
	if local.Mode != "potential" || local.Axial || local.PotentialKind != "local" || !local.MeanNormalized {
		t.Fatalf("unexpected type-0 molecular potential %+v", local)
	}
	odfNear(t, "Fortran local S2", local.S2, .20934406431008171, 2e-5)
	odfNear(t, "Fortran local S4", local.S4, .057198896661214783, 2e-5)
	odfNear(t, "Fortran local Z as spherical mean", local.Values[0][0], math.Exp(1.2)/1.1981167698378008, 7e-5)
	director, err := EvaluateODF(par, MinimalOdf(1, 2), 0)
	if err != nil {
		t.Fatal(err)
	}
	if director.Mode != "potential" || !director.Axial || director.PotentialKind != "dlam" || len(director.Alpha) != 1 {
		t.Fatalf("unexpected type-1 director potential %+v", director)
	}
	odfNear(t, "Fortran type-1 S2", director.S2, .53020104970320292, 2e-5)
	odfNear(t, "Fortran type-1 S4", director.S4, .18568253820466485, 2e-5)
	odfNear(t, "Fortran type-1 density at the pole", director.Values[0][0], math.Exp(2.5)/1.9805695752674362, 7e-5)
	odfNear(t, "potential has no negative mass", director.NegativeFraction, 0, 0)
	par.Sites[0].Pot2[2].Value = 0
	fallback, err := EvaluateODF(par, MinimalOdf(1, 2), 0)
	if err != nil || fallback.PotentialKind != "local" || fallback.S2 != local.S2 {
		t.Fatalf("zero dlam should allow visualization of the local potential: %+v %v", fallback, err)
	}
}

func TestODFStableIsotropicAndConcentratedPotentials(t *testing.T) {
	par := &ParFile{Sites: []SiteParams{{Pot2: [3]ParamVal{{}, {}, {Value: 1000}}}}}
	isotropic, err := EvaluateODF(par, MinimalOdf(0, 1), 0)
	if err != nil || isotropic.Mode != "isotropic" || !isotropic.MeanNormalized || isotropic.Values[0][0] != 1 ||
		isotropic.S2 != 0 || isotropic.S4 != 0 {
		t.Fatalf("ODFtype 0 ignores unused dlam: %+v %v", isotropic, err)
	}
	large, err := EvaluateODF(par, MinimalOdf(1, 1), 0)
	if err != nil {
		t.Fatal(err)
	}
	if !finite(large.Values[0][0]) || large.Values[0][0] < 1000 || large.S2 < 0.99 || large.S4 < 0.99 {
		t.Fatalf("would overflow directly exponentiating dlam: %+v", large)
	}
	par.Sites[0].Pot2[2].Value = -4
	negative, err := EvaluateODF(par, MinimalOdf(1, 1), 0)
	if err != nil || !(negative.S2 < 0 && negative.Values[0][45] > negative.Values[0][0]) {
		t.Fatalf("negative dlam favors the equator: %+v %v", negative, err)
	}
}

func TestODFEvaluateLCFLGolden(t *testing.T) {
	root := os.Getenv("ODFR_GOLDEN_DIR")
	if root == "" {
		root = os.Getenv("ODF_GOLDEN_DIR")
	}
	if root == "" {
		t.Skip("set ODFR_GOLDEN_DIR to run with the LC FL ODF5 result")
	}
	dir := filepath.Join(root, "test-runs", "reference-lc-fl", "outputs")
	par, err := ReadPar(filepath.Join(dir, "000.par"))
	if err != nil {
		t.Fatal(err)
	}
	odf, err := ReadOdf(filepath.Join(dir, "odf.par"), 2, len(par.Sites))
	if err != nil {
		t.Fatal(err)
	}
	one, err := EvaluateODF(par, odf, 0)
	if err != nil {
		t.Fatal(err)
	}
	two, err := EvaluateODF(par, odf, 1)
	if err != nil {
		t.Fatal(err)
	}
	if one.Mode != "axial" || two.Mode != "axial" || !one.MeanNormalized || !two.MeanNormalized {
		t.Fatalf("LC FL outputs should be normalized and axial (control 1): %s/%s", one.Mode, two.Mode)
	}
	// ODFwrite prints A[J,m] at five significant digits. The negative
	// fraction was integrated by INKOR on the original coefficients.
	odfNear(t, "LC FL site one S2", one.S2, .69460, 1e-5)
	odfNear(t, "LC FL site one S4", one.S4, .32480, 1e-5)
	odfNear(t, "LC FL site one no negative part", one.NegativeFraction, 0, 1e-8)
	odfNear(t, "LC FL site two S2", two.S2, -.35982, 1e-6)
	odfNear(t, "LC FL site two negative part", two.NegativeFraction, .05552223560994881, 5e-6)
	odfNear(t, "LC FL site two negative pole", two.Values[0][0], -.7991, 1e-10)
	odfNear(t, "LC FL site two positive equator", two.Values[0][45], 1.89955, 1e-10)
	t.Logf("LC FL site two negative fraction %.12f, ODFwrite %.12f", two.NegativeFraction, .05552223560994881)
}
