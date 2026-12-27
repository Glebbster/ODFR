package config

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestBundledAndLegacySolvers(t *testing.T) {
	for _, name := range []string{"ODFR_serial", "ODFR_mpi"} {
		dir, external := t.TempDir(), t.TempDir()
		t.Setenv("PATH", external)
		launcher := filepath.Join(dir, "ODFR")
		put := func(root, n string) string {
			if runtime.GOOS == "windows" {
				n += ".exe"
			}
			file := filepath.Join(root, n)
			if err := os.WriteFile(file, []byte("fixture"), 0755); err != nil {
				t.Fatal(err)
			}
			return file
		}
		check := func(pin, want string) {
			t.Helper()
			got, err := resolveAt(pin, name, launcher)
			if err != nil || got != want {
				t.Fatalf("%s: %q, %v, want %q", name, got, err, want)
			}
		}
		custom := put(external, name)
		check("", custom)
		legacy := put(dir, strings.Replace(name, "ODFR_", "ODFR5_", 1))
		check("", legacy)
		current := put(dir, name)
		check("", current)
		check(custom, custom)
		if _, err := resolveAt(filepath.Join(external, "missing"), name, launcher); err == nil {
			t.Fatal("ignored explicit path")
		}
	}
}
