package main

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"odfr-ui/internal/app"
	"odfr-ui/internal/runner"
)

func TestAppStartupAfterFirstBindingCall(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", filepath.Join(dir, "cache"))
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(dir, "settings.json"))

	adapter := &App{}
	if _, err := adapter.GetSettings(); err != nil {
		t.Fatal(err)
	}
	service := adapter.appService()
	snapshot, err := service.CreateBlankWorkspace(app.BlankWorkspaceRequest{Dir: t.TempDir(), Preset: "singlet"})
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		for range 64 {
			_ = adapter.runtimeContext()
		}
	}()
	adapter.startup(ctx)
	<-readDone

	if adapter.runtimeContext() != ctx || adapter.appService() != service {
		t.Fatal("startup did not attach the runtime context to the existing adapter")
	}
	// A canceled service context must reach the native runner before it
	// launches this harmless executable.
	probe := "false"
	if runtime.GOOS == "windows" {
		probe = "where.exe"
	}
	bin, err := exec.LookPath(probe)
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.RunNative(nil, runner.Request{Dir: snapshot.Dir, Bin: bin}, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("the service did not use the installed context: %v", err)
	}
}
