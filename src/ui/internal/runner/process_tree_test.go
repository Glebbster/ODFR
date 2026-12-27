package runner

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestForcedStopKillsProcessTree(t *testing.T) {
	dir := t.TempDir()
	cmd := exec.Command(os.Args[0], "-test.run=^TestProcessTreeHelper$")
	cmd.Env = append(os.Environ(), "ODFR_TEST_TREE_HELPER=parent", "ODFR_TEST_TREE_DIR="+dir)
	tree, err := startProcess(cmd)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	defer tree.close()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(dir, "child-started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("test descendant did not start")
		}
		time.Sleep(15 * time.Millisecond)
	}
	if err := tree.kill(); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("test parent exited cleanly")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("test parent was not killed")
	}
	time.Sleep(1100 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(dir, "child-survived")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("test descendant survived: %v", err)
	}
}

func TestProcessTreeHelper(t *testing.T) {
	if os.Getenv("ODFR_TEST_TREE_HELPER") == "" {
		return
	}
	dir := os.Getenv("ODFR_TEST_TREE_DIR")
	if os.Getenv("ODFR_TEST_TREE_HELPER") == "child" {
		if err := os.WriteFile(filepath.Join(dir, "child-started"), nil, 0o644); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		if err := os.WriteFile(filepath.Join(dir, "child-survived"), nil, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestProcessTreeHelper$")
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "ODFR_TEST_TREE_HELPER=") {
			cmd.Env = append(cmd.Env, entry)
		}
	}
	cmd.Env = append(cmd.Env, "ODFR_TEST_TREE_HELPER=child")
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
}
