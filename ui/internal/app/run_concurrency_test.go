package app

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/workspace"
)

func TestRunSerializesWithConcurrentWorkspaceReads(t *testing.T) {
	dir := copyRunFixture(t)
	app := &Service{}
	original, err := app.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	saved, err := app.SaveWorkspace(fromSnapshot(t, original))
	if err != nil {
		t.Fatal(err)
	}
	nam := saved.Nam.Path

	// Hold a read like a refresh initiated directly after SaveWorkspace.
	_, release, err := app.openLockedWorkspace(dir, nam, true)
	if err != nil {
		t.Fatal(err)
	}
	releaseReader := sync.OnceFunc(release)
	defer releaseReader()
	started := make(chan error, 1)
	go func() { started <- app.RunSingleCalc(RunRequest{Dir: dir, NamPath: nam, Label: "concurrent"}) }()
	waitAppRun(t, app, true)
	select {
	case err := <-started:
		t.Fatalf("run returned while the local reader owned the workspace: %v", err)
	default:
	}

	read := func() error {
		if _, err := app.ListRuns(dir, nam, 0); err != nil {
			return err
		}
		if _, err := app.LoadRunResult(dir, nam, "", 0); err != nil {
			return err
		}
		if _, err := app.LoadSeriesView(dir, nam, "", 0); err != nil {
			return err
		}
		_, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir, NamPath: nam})
		return err
	}
	readers := make(chan error, 3)
	for range 3 {
		go func() { readers <- read() }()
	}
	releaseReader()
	select {
	case err := <-started:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("run did not obtain the released workspace")
	}
	for range 3 {
		select {
		case err := <-readers:
			if err != nil {
				t.Fatalf("concurrent read failed: %v", err)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("read blocked behind the entire solver run")
		}
	}
	waitAppRun(t, app, false)
	view, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir, NamPath: nam, Label: "concurrent"})
	if err != nil || view.Start == nil {
		t.Fatalf("solver did not publish the concurrent run's start: %v", err)
	}
}

func TestStopBeforeSolverStartupIsRemembered(t *testing.T) {
	dir := copyRunFixture(t)
	app := &Service{}
	_, release, err := app.openLockedWorkspace(dir, "", true)
	if err != nil {
		t.Fatal(err)
	}
	releaseReader := sync.OnceFunc(release)
	defer releaseReader()
	started := make(chan error, 1)
	go func() { started <- app.RunSingleCalc(RunRequest{Dir: dir, Label: "stop-early"}) }()
	waitAppRun(t, app, true)
	if err := app.StopRun(false); err != nil {
		t.Fatal(err)
	}
	releaseReader()
	select {
	case err := <-started:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("launch did not finish")
	}
	waitAppRun(t, app, false)
	if _, err := os.Stat(filepath.Join(dir, "stop-early_start.dat")); !os.IsNotExist(err) {
		t.Fatalf("a stop during preparation still published a curve: %v", err)
	}
}

func TestRunStillRejectsExternalWorkspaceLease(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	unlock, err := workspace.Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	app := &Service{}
	if err := app.RunSingleCalc(RunRequest{Dir: dir}); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("run under another holder's lease: %v", err)
	}
	waitAppRun(t, app, false)
}

func copyRunFixture(t *testing.T) string {
	t.Helper()
	fixtures := os.Getenv("ODFR_UI_FIXTURES")
	if fixtures == "" {
		fixtures = os.Getenv("ODFR_UI_TEST_FIXTURES")
	}
	solver := os.Getenv("ODFR_UI_SERIAL")
	if solvers := os.Getenv("ODFR_UI_TEST_SOLVERS"); solver == "" && solvers != "" {
		solver = filepath.Join(solvers, "ODFR5_serial")
		if runtime.GOOS == "windows" {
			solver += ".exe"
		}
	}
	if fixtures == "" || solver == "" {
		t.Skip("set the ODFR fixture and solver environment paths")
	}
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	if err := config.Save(config.Settings{Serial: solver}); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := copySet(filepath.Join(fixtures, "py40"), dir); err != nil {
		t.Fatal(err)
	}
	return dir
}

func waitAppRun(t *testing.T, app *Service, active bool) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if app.RunActive() == active {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("application run did not reach active=%t", active)
}
