package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestLabelPathsAndDiscovery(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", dir)
	nam := &odfr.NamFile{Tasks: []odfr.NamTask{{Index: 1, OdfOut: "Result_ODF/ODFres.par", Spectra: []odfr.NamSpectrum{
		{ParOut: "Result_params/000.par", SpecOut: "Result_data/000.dat"},
		{ParOut: "090.par", SpecOut: "090.dat"},
	}}}}
	labeled, err := ApplyLabel(nam, "углеродник")
	if err != nil {
		t.Fatal(err)
	}
	task := labeled.Tasks[0]
	if task.OdfOut != "Result_ODF/углеродник/ODFres.par" || task.Spectra[0].ParOut != "Result_params/углеродник/000.par" ||
		task.Spectra[0].SpecOut != "Result_data/углеродник/000.dat" || task.Spectra[1].SpecOut != "углеродник_090_res.dat" {
		t.Fatalf("unexpected branded outputs: %+v", task)
	}
	start0 := StartPath(nam.Tasks[0].Spectra[0], task.Spectra[0], "углеродник", true)
	start1 := StartPath(nam.Tasks[0].Spectra[1], task.Spectra[1], "углеродник", true)
	if start0 != "Result_data/углеродник/000_start.dat" || start1 != "углеродник_090_start.dat" {
		t.Fatalf("unexpected starts: %q, %q", start0, start1)
	}
	makeFile(t, dir, start0, "data")
	makeFile(t, dir, start1, "data")
	makeFile(t, dir, "Result_data/unrelated/raw.dat", "data")
	if got := Labels(dir, nam); !reflect.DeepEqual(got, []string{"углеродник"}) {
		t.Fatalf("discovered labels: %v", got)
	}
	if nam.Tasks[0].Spectra[0].SpecOut != "Result_data/000.dat" {
		t.Fatal("the input NAM was modified")
	}
	for _, invalid := range []string{" a", "a.", "..", "foo/bar", "foo\\bar", "COM1", "x:y"} {
		if err := ValidateLabel(invalid); err == nil {
			t.Errorf("accepted invalid label %q", invalid)
		}
	}
	emptyOutNam := &odfr.NamFile{Tasks: []odfr.NamTask{{Index: 1, OdfOut: "", Spectra: []odfr.NamSpectrum{
		{ParIn: "start.par", SpecIn: "hgo-040.esr", ParOut: "", SpecOut: ""},
	}}}}
	emptyLabeled, err := ApplyLabel(emptyOutNam, "углеродник")
	if err != nil {
		t.Fatal(err)
	}
	if emptyLabeled.Tasks[0].OdfOut != "" || emptyLabeled.Tasks[0].Spectra[0].ParOut != "" || emptyLabeled.Tasks[0].Spectra[0].SpecOut != "" {
		t.Fatalf("empty output paths must stay empty after ApplyLabel: %+v", emptyLabeled.Tasks[0])
	}
	if got := StartPath(emptyOutNam.Tasks[0].Spectra[0], emptyLabeled.Tasks[0].Spectra[0], "углеродник", false); got != "углеродник_start.dat" {
		t.Fatalf("unexpected fallback start path with label: %q", got)
	}
	if got := StartPath(emptyOutNam.Tasks[0].Spectra[0], emptyOutNam.Tasks[0].Spectra[0], "", false); got != "hgo-040_start.dat" {
		t.Fatalf("unexpected fallback start path without label: %q", got)
	}
}

func TestScanAndChooseNam(t *testing.T) {
	dir := t.TempDir()
	makeFile(t, dir, "Init_data/090.esr", "experiment")
	makeFile(t, dir, "Init_params/090.par", "parameters")
	makeFile(t, dir, "data/000.esr", "experiment")
	makeFile(t, dir, "params/000.par", "parameters")
	makeFile(t, dir, "Result_params/result.par", "result")
	makeFile(t, dir, "weight.dat", "1")
	open, err := Open(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := open.Scan.Draft.Tasks[0].Spectra; len(got) != 2 || got[0].ParIn != "Init_params/090.par" || got[1].ParIn != "params/000.par" {
		t.Fatalf("scan draft: %+v", got)
	}
	const input = "1\nODF.par, ODFres.par, 1\n'params/000.par', result.par, 'data/000.esr', res.dat, 0\nend\n"
	makeFile(t, dir, "other.nam", input)
	makeFile(t, dir, CanonicalNam, input)
	open, err = Open(dir, "")
	if err != nil || filepath.Base(open.Nam.Path) != CanonicalNam || len(open.NamFiles) != 2 {
		t.Fatalf("open canonical NAM: %+v, %v", open, err)
	}
	open, err = Open(filepath.Join(dir, "other.nam"), "")
	if err != nil || filepath.Base(open.Nam.Path) != "other.nam" || len(open.Files) != 7 {
		t.Fatalf("open alternate NAM: %+v, %v", open, err)
	}
}

func TestWorkspaceLock(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	unlock, err := Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	duplicate, err := Lock(dir)
	if duplicate != nil {
		_ = duplicate()
	}
	if !errors.Is(err, ErrBusy) {
		t.Fatalf("second lock returned %v", err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}
	unlock, err = Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}
}

func makeFile(t *testing.T, dir, name, data string) {
	t.Helper()
	path := Resolve(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(data), 0o644); err != nil {
		t.Fatal(err)
	}
}
