package main

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"odfr-ui/internal/app"
	"odfr-ui/internal/workspace"
)

func TestZeroValueAdapterKeepsWorkspaceAndErrorContracts(t *testing.T) {
	root := t.TempDir()
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(root, "settings.json"))
	t.Setenv("ODFR_UI_CACHE", filepath.Join(root, "cache"))
	adapter := &App{}
	created, err := adapter.CreateBlankWorkspace(app.BlankWorkspaceRequest{
		Dir: t.TempDir(), Preset: "singlet", FreqGHz: 9.4,
	})
	if err != nil {
		t.Fatal(err)
	}
	opened, err := adapter.OpenWorkspace(created.Dir, created.Nam.Path)
	if err != nil {
		t.Fatal(err)
	}
	if opened.Revision != created.Revision || len(opened.Tasks) != 1 || len(opened.Tasks[0].Pars) != 1 {
		t.Fatalf("adapter lost the workspace snapshot: %+v", opened)
	}
	_, err = adapter.ApplyRunLabel(opened.Dir, opened.Nam.Path, "../invalid")
	if err == nil {
		t.Fatal("adapter accepted an invalid run label")
	}
	details := adapter.ParseErrorCode(err.Error())
	if details == nil || details.Code != "invalid_label" || details.Params["label"] != "../invalid" {
		t.Fatalf("adapter lost the structured label error: %v, %+v", err, details)
	}
	if _, rejected := any(details).(error); rejected {
		t.Fatalf("Wails would reject the parsed DTO instead of resolving it: %T", details)
	}
	const diagnostic = `invalid run label "../invalid"`
	underlying := app.ErrorDetails(err)
	if underlying == nil || underlying.Message != diagnostic || details.Message != diagnostic || !strings.HasSuffix(err.Error(), "] "+diagnostic) {
		t.Fatalf("adapter changed the readable error: %v, %+v", err, underlying)
	}

	lease, err := workspace.Acquire(opened.Dir)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close()
	err = adapter.RunSingleCalc(app.RunRequest{Dir: opened.Dir})
	if !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("adapter lost the original workspace lock error: %v", err)
	}
	details = adapter.ParseErrorCode(err.Error())
	if details == nil || details.Code != "workspace_busy" || details.Params["dir"] != opened.Dir {
		t.Fatalf("adapter lost the structured run error: %v, %+v", err, details)
	}
	_, err = adapter.SaveWorkspace(app.SaveRequest{})
	if err == nil || err.Error() != "missing open workspace revision" || adapter.ParseErrorCode(err.Error()) != nil {
		t.Fatalf("adapter changed an ordinary validation error: %v", err)
	}

	if adapter.beforeClose(nil) {
		t.Fatal("an idle, saved workspace should allow closing")
	}
}
