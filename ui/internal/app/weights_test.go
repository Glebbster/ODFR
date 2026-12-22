package app

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"odfr-ui/internal/workspace"
)

func TestWeightEditorRespectsWorkspaceLock(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	unlock, err := workspace.Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	app := &Service{}
	if _, err := app.LoadWeights(dir, "", 0); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("load during active workspace lock: %v", err)
	}
	if _, err := app.SaveWeights(dir, "", 0, [][]float64{{3}}); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("save during active workspace lock: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "weight")); !os.IsNotExist(err) {
		t.Fatalf("blocked save created a weight file: %v", err)
	}
}
