package runner

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublishInvalidSpectrumKeepsPreviousOutputs(t *testing.T) {
	root := t.TempDir()
	write := func(name, contents string) string {
		t.Helper()
		path := filepath.Join(root, name)
		if err := os.WriteFile(path, []byte(contents), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}

	const table = "Hexp, Sexp, Hmod, Smod\n1 2 1 0\n"
	const provenance = "ODFR5, sample.esr, sample.par, odf.par\n"
	valid := provenance + "C SSE_W= 0 SSE_UNW= 1 RED_W= 0 RED_UNW= 1\n" + table
	invalid := provenance + "C SSE_W= NaN SSE_UNW= 1 RED_W= NaN RED_UNW= 1\n" + table
	startOut := write("start.dat", valid)
	finalOut := write("final.dat", valid)
	paramOut := write("final.par", "previous PAR")
	stagedStart := write("stage-start.dat", valid)
	stagedFinal := write("stage-final.dat", invalid)

	outputs := []publication{
		{from: stagedStart, to: startOut, format: outputSpectrum},
		{from: write("stage-final.par", "updated PAR"), to: paramOut},
		{from: stagedFinal, to: finalOut, format: outputSpectrum},
	}
	err := publish(outputs)
	if err == nil || !strings.Contains(err.Error(), finalOut) || !strings.Contains(err.Error(), "SSE_W") {
		t.Fatalf("expected a numeric publication error for final.dat SSE_W, got %v", err)
	}
	for path, want := range map[string]string{
		startOut: valid, finalOut: valid, paramOut: "previous PAR", stagedFinal: invalid,
	} {
		if actual := string(mustRead(t, path)); actual != want {
			t.Fatalf("%s changed after rejected publication: %q", path, actual)
		}
	}

	replacement := strings.ReplaceAll(valid, "sample.esr", "repeat.esr")
	write("stage-final.dat", replacement)
	if err := publish(outputs); err != nil {
		t.Fatalf("valid repeat failed: %v", err)
	}
	if actual := string(mustRead(t, finalOut)); actual != replacement {
		t.Fatalf("valid repeat was not published: %q", actual)
	}
}
