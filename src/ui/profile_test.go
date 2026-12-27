package main

import (
	"path/filepath"
	"testing"
)

func TestUpgradeProfile(t *testing.T) {
	root := t.TempDir()
	if got := webviewProfile("", root); got != filepath.Join(root, "ODFR5-UI.exe") {
		t.Fatal(got)
	}
	for _, bad := range []string{"", "relative"} {
		if got := webviewProfile("", bad); got != "" {
			t.Fatal(got)
		}
	}
	cache := filepath.Join(root, "qa")
	if got := webviewProfile(cache, root); got != filepath.Join(cache, "webview") {
		t.Fatal(got)
	}
}
