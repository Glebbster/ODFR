package workspace

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestWeightsUseEffectiveNFLDInSpectrumOrder(t *testing.T) {
	dir := t.TempDir()
	nam := weightNam(t, dir, []int{2, 1, 3}, []int{0, 0, 1})
	data := "! Fortran reads the first value of each nonblank record\n\n1.5D0\n2, 999\n,\n4 ! inline\n-.5\n6\n7\n"
	makeFile(t, dir, "weight", data)
	makeFile(t, dir, "weight.dat", strings.Repeat("3\n", 7))
	state, err := LoadWeights(dir, nam, 0)
	if err != nil {
		t.Fatal(err)
	}
	want := [][]float64{{1.5, 2}, {1, 4}, {-0.5, 6, 7}}
	if !state.Valid || !state.Exists || state.ExpectedPoints != 7 || state.ActualPoints != 7 ||
		filepath.Base(state.Path) != "weight" || !reflect.DeepEqual(state.Spectra, want) {
		t.Fatalf("unexpected weight state %+v", state)
	}
}

func TestWeightsMissingAndInvalidUseDefaultWithoutFallingThrough(t *testing.T) {
	dir := t.TempDir()
	nam := weightNam(t, dir, []int{2, 3}, []int{0, 1})
	missing, err := LoadWeights(dir, nam, 0)
	if err != nil {
		t.Fatal(err)
	}
	defaults := [][]float64{{1, 1}, {1, 1, 1}}
	if missing.Exists || missing.Valid || !reflect.DeepEqual(missing.Spectra, defaults) {
		t.Fatalf("missing weights: %+v", missing)
	}
	makeFile(t, dir, "weight.dat", "2\n3\n4\n5\n6\n")
	fallback, err := LoadWeights(dir, nam, 0)
	if err != nil || !fallback.Valid || filepath.Base(fallback.Path) != "weight.dat" {
		t.Fatalf("weight.dat fallback: %+v, %v", fallback, err)
	}
	for _, contents := range []string{"2\n3\n", "2\n3\n4\n5\n6\n7\n", "2\n3\nNaN\n5\n6\n"} {
		makeFile(t, dir, "weight", contents)
		invalid, err := LoadWeights(dir, nam, 0)
		if err != nil || !invalid.Exists || invalid.Valid || len(invalid.Issues) == 0 ||
			filepath.Base(invalid.Path) != "weight" || !reflect.DeepEqual(invalid.Spectra, defaults) {
			t.Fatalf("invalid weight used fallback file: %+v, %v", invalid, err)
		}
	}
}

func TestSaveWeightsUsesExistingNameAndRejectsInvalidEdits(t *testing.T) {
	dir := t.TempDir()
	nam := weightNam(t, dir, []int{2, 3}, []int{0, 1})
	makeFile(t, dir, "weight.dat", "1\n1\n1\n1\n1\n")
	weights := [][]float64{{0, 0.125}, {4, 2.5, -1}}
	saved, err := SaveWeights(dir, nam, 0, weights)
	if err != nil || saved.Path != Resolve(dir, "weight.dat") || !saved.Valid || saved.ActualPoints != 5 {
		t.Fatalf("save fallback file: %+v, %v", saved, err)
	}
	if _, err := os.Stat(Resolve(dir, "weight")); !os.IsNotExist(err) {
		t.Fatalf("unexpected new primary weight file: %v", err)
	}
	const serialized = "0\n0.125\n4\n2.5\n-1\n"
	for _, invalid := range [][][]float64{{{1, 1, 1}, {1, 1}}, {{1}, {1, 1, 1}}, {{1, 1}}, {{1, 1}, {1, math.NaN(), 1}}} {
		if _, err := SaveWeights(dir, nam, 0, invalid); err == nil {
			t.Fatalf("accepted invalid weights: %v", invalid)
		}
		data, err := os.ReadFile(Resolve(dir, "weight.dat"))
		if err != nil || string(data) != serialized {
			t.Fatalf("invalid edit changed the file: %q, %v", data, err)
		}
	}
	reloaded, err := LoadWeights(dir, nam, 0)
	if err != nil || !reloaded.Valid || !reflect.DeepEqual(reloaded.Spectra, weights) {
		t.Fatalf("reopened weights: %+v, %v", reloaded, err)
	}
}

func TestWeightsClampNFLDLikeSolver(t *testing.T) {
	dir := t.TempDir()
	nam := weightNam(t, dir, []int{5500, 2}, []int{0, 0})
	state, err := LoadWeights(dir, nam, 0)
	if err != nil || state.ExpectedPoints != 8192 || len(state.Spectra[0]) != 4096 || len(state.Spectra[1]) != 4096 {
		t.Fatalf("clamped weights: %+v, %v", state, err)
	}
}

func TestWeightsReadRealAngularDeck(t *testing.T) {
	fixtures := os.Getenv("ODFR_UI_TEST_FIXTURES")
	if fixtures == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES to exercise the angular deck")
	}
	dir := filepath.Join(fixtures, "lc-fl")
	nam, err := odfr.ReadNam(filepath.Join(dir, CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	state, err := LoadWeights(dir, nam, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !state.Valid || state.ActualPoints != 14*1024 || len(state.Spectra) != 14 {
		t.Fatalf("LC FL weight count = %d, want 14336; issues: %v", state.ActualPoints, state.Issues)
	}
}

func weightNam(t *testing.T, dir string, nfld, inheritance []int) *odfr.NamFile {
	t.Helper()
	task := odfr.NamTask{}
	for i, count := range nfld {
		path := filepath.Join("pars", string(rune('a'+i))+".par")
		par := &odfr.ParFile{Path: path, Kcontrol: 2, Nfld: count, KeyIparm: inheritance[i],
			Sites: []odfr.SiteParams{{Nort: 1}}}
		data, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		makeFile(t, dir, path, string(data))
		task.Spectra = append(task.Spectra, odfr.NamSpectrum{ParIn: path})
	}
	return &odfr.NamFile{Path: CanonicalNam, Tasks: []odfr.NamTask{task}}
}
