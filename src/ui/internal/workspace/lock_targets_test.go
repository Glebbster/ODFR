package workspace

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"
)

func TestOutputTargetsCrossProcess(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	path := filepath.Join(dir, "pending", "result.dat")
	key, err := CanonicalPath(path)
	if err != nil {
		t.Fatal(err)
	}
	unlock, err := LockOutputTargets([]string{key})
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		path = filepath.Join(dir, "PENDING", "RESULT.DAT")
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestOutputTargetLockHelper$")
	cmd.Env = append(os.Environ(), "ODFR_TEST_HELD_OUTPUT="+path)
	output, childErr := cmd.CombinedOutput()
	if err := unlock(); err != nil {
		t.Fatal(err)
	}
	if childErr != nil {
		t.Fatalf("cross-process reservation was not enforced: %v\n%s", childErr, output)
	}
	unlock, err = LockOutputTargets([]string{key})
	if err != nil {
		t.Fatal(err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}
}

func TestOutputTargetLockHelper(t *testing.T) {
	path := os.Getenv("ODFR_TEST_HELD_OUTPUT")
	if path == "" {
		return
	}
	key, err := CanonicalPath(path)
	if err != nil {
		t.Fatal(err)
	}
	if unlock, err := LockOutputTargets([]string{key}); !errors.Is(err, ErrBusy) {
		if unlock != nil {
			_ = unlock()
		}
		t.Fatalf("expected another process to hold %s, got %v", key, err)
	}
}

func TestOutputTargetsResolveAliasWithMissingParents(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	real := filepath.Join(dir, "real")
	if err := os.Mkdir(real, 0o700); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(dir, "alias")
	if err := os.Symlink(real, alias); err != nil {
		const privilegeNotHeld = syscall.Errno(1314)
		if runtime.GOOS != "windows" || !errors.Is(err, privilegeNotHeld) {
			t.Fatal(err)
		}
		// Directory junctions use the same path resolution without requiring
		// Windows Developer Mode or the create-symlink privilege.
		if out, err := exec.Command("cmd.exe", "/c", "mklink", "/J", alias, real).CombinedOutput(); err != nil {
			t.Fatalf("create test directory junction: %v\n%s", err, out)
		}
	}
	realKey, err := CanonicalPath(filepath.Join(real, "pending", "nested", "result.dat"))
	if err != nil {
		t.Fatal(err)
	}
	aliasKey, err := CanonicalPath(filepath.Join(alias, "pending", "nested", "result.dat"))
	if err != nil {
		t.Fatal(err)
	}
	if realKey != aliasKey {
		t.Fatalf("different keys for alias paths %s and %s", realKey, aliasKey)
	}
	unlock, err := LockOutputTargets([]string{realKey})
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	if unlock, err := LockOutputTargets([]string{aliasKey}); !errors.Is(err, ErrBusy) {
		if unlock != nil {
			_ = unlock()
		}
		t.Fatalf("expected alias position to be reserved, got %v", err)
	}
}
