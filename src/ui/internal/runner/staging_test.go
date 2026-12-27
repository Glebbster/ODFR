package runner

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"odfr-ui/internal/workspace"
)

type observableGate struct {
	sync.Mutex
	once     sync.Once
	acquired chan struct{}
}

func (g *observableGate) Lock() {
	g.Mutex.Lock()
	g.once.Do(func() { close(g.acquired) })
}

func TestStagedWorkspaceWaitReleasesLocalGate(t *testing.T) {
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	held, other := t.TempDir(), t.TempDir()
	release, err := workspace.Lock(held)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	gate := &observableGate{acquired: make(chan struct{})}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	wait := func(dir string) <-chan error {
		done := make(chan error, 1)
		go func() {
			unlock, err := lockStagedWorkspace(ctx, dir, gate)
			if err == nil {
				err = unlock()
			}
			done <- err
		}()
		return done
	}
	blocked := wait(held)
	select {
	case <-gate.acquired:
	case <-time.After(5 * time.Second):
		t.Fatal("held workspace did not attempt to acquire the gate")
	}
	select {
	case err := <-wait(other):
		if err != nil {
			t.Fatalf("available workspace could not acquire the gate: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("waiting for the held workspace blocked the local gate")
	}
	cancel()
	select {
	case err := <-blocked:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("held workspace did not honor cancellation: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("held workspace did not stop waiting after cancellation")
	}
}
