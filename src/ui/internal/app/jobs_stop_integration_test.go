package app

import (
	"context"
	"sync"
	"testing"
	"time"

	"odfr-ui/internal/runner"
)

func TestStopJobCancelsOnlySelectedRealSolverJob(t *testing.T) {
	dir := copyRunFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	const selected, survivor = "selected-stop", "selected-survivor"
	selectedGate, survivorGate := make(chan struct{}), make(chan struct{})
	releaseSelected := sync.OnceFunc(func() { close(selectedGate) })
	releaseSurvivor := sync.OnceFunc(func() { close(survivorGate) })
	started := make(chan runner.Event, 2)
	finished := make(chan map[string]any, 2)
	svc := NewService(ctx, func(name string, data any) {
		switch name {
		case "run:started":
			event := data.(runner.Event)
			started <- event
			// The runner emits started after staging, before launching the
			// solver. Gate both jobs so a fast calculation cannot win the
			// race against the explicit stop request.
			if event.Label == selected {
				<-selectedGate
			} else {
				<-survivorGate
			}
		case "run:finished":
			finished <- data.(map[string]any)
		}
	})
	t.Cleanup(func() {
		cancel()
		releaseSelected()
		releaseSurvivor()
		waitAppRun(t, svc, false)
	})

	for _, label := range []string{selected, survivor} {
		if err := svc.RunSingleCalc(RunRequest{Dir: dir, Label: label}); err != nil {
			t.Fatal(err)
		}
	}
	ids := make(map[string]string, 2)
	for range 2 {
		select {
		case event := <-started:
			if event.JobID == "" || (event.Label != selected && event.Label != survivor) || ids[event.Label] != "" {
				t.Fatalf("unexpected start event: %+v", event)
			}
			ids[event.Label] = event.JobID
		case event := <-finished:
			t.Fatalf("job exited before the start barrier: %+v", event)
		case <-ctx.Done():
			t.Fatal("both jobs did not reach the start barrier")
		}
	}
	jobs := svc.ListActiveJobs()
	if len(jobs) != 2 || ids[selected] == ids[survivor] ||
		jobs[0].JobID != ids[selected] || jobs[0].Status != "running" ||
		jobs[1].JobID != ids[survivor] || jobs[1].Status != "running" {
		t.Fatalf("job registry does not match the two start events: %+v", jobs)
	}

	if err := svc.StopJob(ids[selected], false); err != nil {
		t.Fatal(err)
	}
	jobs = svc.ListActiveJobs()
	if len(jobs) != 2 || jobs[0].Status != "stopping" || jobs[1].Status != "running" {
		t.Fatalf("unexpected job status after StopJob: %+v", jobs)
	}
	expectFinished := func(label, status string) {
		t.Helper()
		select {
		case event := <-finished:
			if event["label"] != label || event["jobId"] != ids[label] ||
				event["status"] != status || event["exitCode"] != 0 || event["error"] != "" {
				t.Fatalf("unexpected completion for %s: %+v", label, event)
			}
		case <-ctx.Done():
			t.Fatalf("%s did not finish", label)
		}
	}
	releaseSelected()
	expectFinished(selected, "stopped")
	jobs = svc.ListActiveJobs()
	if len(jobs) != 1 || jobs[0].JobID != ids[survivor] || jobs[0].Status != "running" {
		t.Fatalf("surviving job lost after selected job stopped: %+v", jobs)
	}
	releaseSurvivor()
	expectFinished(survivor, "complete")
	if svc.RunActive() || len(svc.ListActiveJobs()) != 0 {
		t.Fatal("finished jobs remain in the active registry")
	}

	stopped, err := svc.LoadRunResult(dir, "", selected, 0)
	if err != nil || stopped.Summary.HasStart || stopped.Summary.HasFinish {
		t.Fatalf("stopped job result: %+v, %v", stopped, err)
	}
	completed, err := svc.LoadRunResult(dir, "", survivor, 0)
	if err != nil || !completed.Summary.HasStart {
		t.Fatalf("surviving job failed to publish a start spectrum: %+v, %v", completed, err)
	}
}
