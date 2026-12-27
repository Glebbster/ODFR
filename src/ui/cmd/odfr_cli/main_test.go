package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/config"
)

func TestParseArgs(t *testing.T) {
	req, err := parseArgs([]string{"C:\\work folder", "--mpi", "2", "--nam=other.nam", "--steps", "--bin", "C:\\solver folder\\odfr.exe"})
	if err != nil || req.Dir != "C:\\work folder" || req.Ranks != 2 || req.NamPath != "other.nam" || !req.Steps ||
		req.Bin != "C:\\solver folder\\odfr.exe" || req.Mode != "native" {
		t.Fatalf("parseArgs returned %+v, %v", req, err)
	}
	for _, args := range [][]string{{"--mpi", "0"}, {"--mpi", "-2"}, {"--mpi"}, {"--nam", "--steps"}, {"--steps=no"}, {"--unknown"}, {"a", "b"}} {
		if _, err := parseArgs(args); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
}

func TestRunReportsNativeValidationOnStderr(t *testing.T) {
	dir := t.TempDir()
	settings := filepath.Join(dir, "settings.json")
	t.Setenv("ODFR_UI_CONFIG", settings)
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	const alternateNam = "user.nam"
	nam := "1\nODF.par,ODFres.par, 1\nstart.par,res.par,exp.esr,res.dat, 0\nend\n"
	if err := os.WriteFile(filepath.Join(dir, alternateNam), []byte(nam), 0o644); err != nil {
		t.Fatal(err)
	}
	var out, stderr bytes.Buffer
	code := run([]string{dir, "--nam", alternateNam}, &out, &stderr)
	want := "missing solver inputs: task 1 spectrum 1: parIn \"start.par\", task 1 spectrum 1: specIn \"exp.esr\"\n"
	if code != 1 || out.Len() != 0 || stderr.String() != want {
		t.Fatalf("exit=%d, stdout=%q, stderr=%q; want exit 1, empty stdout, stderr %q", code, &out, &stderr, want)
	}
	if _, err := os.Stat(settings); !os.IsNotExist(err) {
		t.Fatalf("native launch changed settings: %v", err)
	}
}

func TestRunHonorsConfiguredBinaryAndOverride(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(dir, "settings.json"))
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	configured, override := filepath.Join(dir, "configured.exe"), filepath.Join(dir, "override.exe")
	if err := config.Save(config.Settings{Serial: configured}); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{
		"namODFR.nam": "1\nODF.par,ODFres.par, 1\nstart.par,res.par,exp.esr,res.dat, 0\nend\n",
		"start.par":   "", // Native validation checks existence before binary resolution.
		"exp.esr":     "",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		args   []string
		binary string
	}{
		{[]string{dir}, configured},
		{[]string{dir, "--bin", override}, override},
	} {
		var out, stderr bytes.Buffer
		code := run(tc.args, &out, &stderr)
		if code != 1 || out.Len() != 0 || !strings.HasPrefix(stderr.String(), "find "+tc.binary+": ") {
			t.Fatalf("args=%q: exit=%d, stdout=%q, stderr=%q; expected error finding %s", tc.args, code, &out, &stderr, tc.binary)
		}
	}
}
