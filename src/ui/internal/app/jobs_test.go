package app

import (
	"context"
	"errors"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func TestJobRegistryReservesTargetsAndStopsOnlySelectedJob(t *testing.T) {
	dir := t.TempDir()
	svc := &Service{}
	a, err := svc.beginJob(RunRequest{Dir: dir, Label: "first"}, runner.ModeCalc)
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.beginJob(RunRequest{Dir: dir, Label: "second"}, runner.ModeFit)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.beginJob(RunRequest{Dir: filepath.Join(dir, "."), NamPath: "namODFR.nam", Label: "first"}, runner.ModeCalc); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("same canonical publication target was accepted: %v", err)
	}
	if runtime.GOOS == "windows" {
		if _, err := svc.beginJob(RunRequest{Dir: dir, Label: "FIRST"}, runner.ModeFit); !errors.Is(err, workspace.ErrBusy) {
			t.Fatalf("case alias accepted: %v", err)
		}
	}
	list := svc.ListActiveJobs()
	if len(list) != 2 || list[0].JobID != a.JobID || list[1].JobID != b.JobID || !svc.RunActive() {
		t.Fatalf("jobs: %+v", list)
	}
	list[0].Label = "mutated copy"
	if svc.ListActiveJobs()[0].Label != "first" {
		t.Fatal("returned status aliases job storage")
	}
	if err := svc.StopJob(a.JobID, false); err != nil {
		t.Fatal(err)
	}
	list = svc.ListActiveJobs()
	if list[0].Status != "stopping" || list[1].Status != "preparing" {
		t.Fatalf("StopJob touched the wrong job: %+v", list)
	}
	if err := svc.StopRun(true); err != nil {
		t.Fatal(err)
	}
	if !svc.jobs[b.JobID].forceRequested || svc.jobs[a.JobID].forceRequested {
		t.Fatal("legacy StopRun did not target latest job only")
	}
	svc.clearJob(b.JobID)
	if !svc.RunActive() {
		t.Fatal("clearing one job hid the remaining job")
	}
	svc.clearJob(a.JobID)
	if svc.RunActive() || len(svc.ListActiveJobs()) != 0 {
		t.Fatal("jobs did not drain")
	}
	if err := svc.StopRun(false); err != nil {
		t.Fatal(err)
	}
	if err := svc.StopJob("missing", false); err == nil {
		t.Fatal("unknown explicit job should be reported")
	}
}

func TestNativeJobRetainsExclusiveWorkspaceContract(t *testing.T) {
	dir := t.TempDir()
	svc := &Service{}
	job, err := svc.beginJob(RunRequest{Dir: dir, Label: "native"}, runner.ModeNative)
	if err != nil {
		t.Fatal(err)
	}
	defer svc.clearJob(job.JobID)
	if _, err := svc.beginJob(RunRequest{Dir: dir, Label: "different"}, runner.ModeCalc); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("native overlap allowed: %v", err)
	}
	if _, err := svc.beginJob(RunRequest{Dir: t.TempDir(), Label: "different"}, runner.ModeCalc); err != nil {
		t.Fatal(err)
	}
}

func TestBeginJobHonorsClientJobIDAndRejectsInvalidOrDuplicate(t *testing.T) {
	dir := t.TempDir()
	svc := &Service{}
	const clientID = "client_job_0123456789abcdef"
	job, err := svc.beginJob(RunRequest{JobID: clientID, Dir: dir, Label: "same"}, runner.ModeCalc)
	if err != nil {
		t.Fatal(err)
	}
	defer svc.clearJob(job.JobID)
	if job.JobID != clientID {
		t.Fatalf("expected client jobId %q, got %q", clientID, job.JobID)
	}
	if _, err := svc.beginJob(RunRequest{JobID: clientID, Dir: t.TempDir(), Label: "other"}, runner.ModeCalc); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("duplicate client jobId was not rejected: %v", err)
	}
	if _, err := svc.beginJob(RunRequest{JobID: "../escape", Dir: dir, Label: "bad"}, runner.ModeCalc); err == nil {
		t.Fatal("invalid client jobId must be rejected")
	}
}

func TestStopJobDuringLockWaitReportsTerminatedOrStopped(t *testing.T) {
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "settings.json"))
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	for _, tc := range []struct {
		name       string
		force      bool
		wantStatus string
	}{
		{name: "force-stop", force: true, wantStatus: "terminated"},
		{name: "soft-stop", force: false, wantStatus: "stopped"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			finishedCh := make(chan map[string]any, 1)
			svc := NewService(context.Background(), func(name string, data any) {
				if name == "run:finished" {
					if m, ok := data.(map[string]any); ok {
						finishedCh <- m
					}
				}
			})
			dir := t.TempDir()
			snap, err := svc.CreateBlankWorkspace(BlankWorkspaceRequest{Dir: dir, Preset: "singlet"})
			if err != nil {
				t.Fatal(err)
			}
			// Hold workspace lock while launching the staged job directly via runDesktop so prepareStaged blocks on lockStagedWorkspace.
			unlock, err := workspace.Lock(dir)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = unlock() }()

			req := RunRequest{JobID: "lockwait_" + tc.name, Dir: dir, NamPath: snap.Nam.Path, Label: tc.name}
			job, err := svc.beginJob(req, runner.ModeCalc)
			if err != nil {
				t.Fatal(err)
			}
			go svc.runDesktop(runner.Request{
				JobID: job.JobID, Dir: snap.Dir, NamPath: snap.Nam.Path, Label: req.Label, Mode: runner.ModeCalc,
			}, snap)

			// Wait until runDesktop has attached cancel (entering blocked staging lock wait).
			deadline := time.Now().Add(2 * time.Second)
			for time.Now().Before(deadline) {
				svc.mu.Lock()
				hasCancel := svc.jobs[job.JobID] != nil && svc.jobs[job.JobID].cancel != nil
				svc.mu.Unlock()
				if hasCancel {
					break
				}
				time.Sleep(10 * time.Millisecond)
			}

			if err := svc.StopJob(job.JobID, tc.force); err != nil {
				t.Fatal(err)
			}

			select {
			case ev := <-finishedCh:
				if ev["jobId"] != job.JobID || ev["status"] != tc.wantStatus || ev["error"] != "" {
					t.Fatalf("unexpected run:finished payload: %+v (want status=%q error=%q)", ev, tc.wantStatus, "")
				}
			case <-time.After(5 * time.Second):
				t.Fatalf("StopJob(force=%v) did not abort lock-waiting job promptly", tc.force)
			}
		})
	}
}
