package app

import (
	"context"
	"crypto/sha256"
	"os"
	"sync"
	"testing"
	"time"

	"odfr-ui/internal/runner"
)

func TestConcurrentServiceJobsKeepWorkspaceAndProvenance(t *testing.T) {
	dir := copyRunFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := make(chan runner.Event, 2)
	finished := make(chan map[string]any, 2)
	release := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	defer unblock()
	svc := NewService(ctx, func(name string, data any) {
		switch name {
		case "run:started":
			started <- data.(runner.Event)
			<-release
		case "run:finished":
			finished <- data.(map[string]any)
		}
	})
	baseline, err := svc.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	nam := baseline.Nam.Path
	before, err := os.ReadFile(nam)
	if err != nil {
		t.Fatal(err)
	}
	beforeInfo, err := os.Stat(nam)
	if err != nil {
		t.Fatal(err)
	}
	for _, label := range []string{"parallel-a", "parallel-b"} {
		if err := svc.RunSingleCalc(RunRequest{Dir: dir, NamPath: nam, Label: label}); err != nil {
			t.Fatal(err)
		}
	}
	ids := make(map[string]bool)
	for range 2 {
		select {
		case event := <-started:
			if event.JobID == "" || ids[event.JobID] || event.SourceDir == dir || event.SourceNam == nil {
				t.Fatalf("invalid staged event %+v", event)
			}
			ids[event.JobID] = true
		case fail := <-finished:
			t.Fatalf("job failed before start: %+v", fail)
		case <-time.After(15 * time.Second):
			t.Fatal("both jobs did not reach independent started states")
		}
	}
	if jobs := svc.ListActiveJobs(); len(jobs) != 2 {
		t.Fatalf("expected two live jobs: %+v", jobs)
	}
	if err := svc.RunSingleCalc(RunRequest{Dir: dir, NamPath: nam, Label: "parallel-a"}); ErrorDetails(err) == nil || ErrorDetails(err).Code != "workspace_busy" {
		t.Fatalf("duplicate label: %v", err)
	}
	checkNam := func() {
		t.Helper()
		current, err := os.ReadFile(nam)
		if err != nil {
			t.Fatal(err)
		}
		info, err := os.Stat(nam)
		if err != nil {
			t.Fatal(err)
		}
		if sha256.Sum256(current) != sha256.Sum256(before) || !info.ModTime().Equal(beforeInfo.ModTime()) {
			t.Fatal("NAM bytes or modification time changed")
		}
	}
	checkNam()
	state, err := svc.CheckExternalChanges(dir, nam, baseline.WatchRevision)
	if err != nil || state.Changed {
		t.Fatalf("staging appeared as external change: %+v %v", state, err)
	}
	unblock()
	for range 2 {
		select {
		case event := <-finished:
			if event["status"] != "complete" || event["exitCode"] != 0 || !ids[event["jobId"].(string)] {
				t.Fatalf("finished: %+v", event)
			}
		case <-time.After(30 * time.Second):
			t.Fatal("parallel jobs did not finish")
		}
	}
	if svc.RunActive() || len(svc.ListActiveJobs()) != 0 {
		t.Fatal("completed jobs retained in active registry")
	}
	checkNam()
	for _, label := range []string{"parallel-a", "parallel-b"} {
		run, err := svc.LoadRunResult(dir, nam, label, 0)
		if err != nil || !run.Summary.HasStart {
			t.Fatalf("published %s unavailable: %+v %v", label, run, err)
		}
	}
	comparison, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, NamPath: nam, LabelA: "parallel-a", LabelB: "parallel-b"})
	if err != nil || comparison.Conditions == nil || comparison.Conditions.Status != "match" {
		t.Fatalf("parallel provenance: %+v %v", comparison, err)
	}
	state, err = svc.CheckExternalChanges(dir, nam, baseline.WatchRevision)
	if err != nil || state.Changed {
		t.Fatalf("own publication appeared external: %+v %v", state, err)
	}
}
