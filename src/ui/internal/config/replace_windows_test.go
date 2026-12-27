package config

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func openWindowsFile(t *testing.T, path string, access, share uint32) *os.File {
	t.Helper()
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	handle, err := syscall.CreateFile(name, access, share,
		nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatal(err)
	}
	file := os.NewFile(uintptr(handle), path)
	t.Cleanup(func() { _ = file.Close() })
	return file
}

func TestRetryRenameReplacesTargetAfterWindowsReaderCloses(t *testing.T) {
	dir := t.TempDir()
	from, target := filepath.Join(dir, "staged"), filepath.Join(dir, "weight")
	if err := os.WriteFile(from, []byte("5\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte("2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	reader := openWindowsFile(t, target, syscall.GENERIC_READ, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE)
	attempts := 0
	err := retryRename(func() error {
		attempts++
		err := os.Rename(from, target)
		if attempts == 1 {
			// Close only after proving Windows refused the first real rename.
			var errno syscall.Errno
			if !errors.As(err, &errno) || (errno != syscall.ERROR_ACCESS_DENIED && errno != 32) {
				t.Fatalf("expected Windows to block the first rename: %v", err)
			}
			t.Logf("first rename blocked by reader: errno=%d (%v)", errno, err)
			if err := reader.Close(); err != nil {
				t.Fatal(err)
			}
		}
		return err
	})
	if err != nil || attempts < 2 {
		t.Fatalf("reader is closed, but replacement failed after %d attempts: %v", attempts, err)
	}
	data, err := os.ReadFile(target)
	if err != nil || string(data) != "5\n" {
		t.Fatalf("target = %q, %v; want staged bytes", data, err)
	}
}

func TestAtomicWriteCleansUpAfterPersistentWindowsRenameFailure(t *testing.T) {
	for _, test := range []struct {
		name     string
		readOnly bool
	}{
		{"reader still open", false},
		{"read-only target", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := t.TempDir()
			target := filepath.Join(dir, "weight")
			const original = "2\r\n2\n"
			if err := os.WriteFile(target, []byte(original), 0o600); err != nil {
				t.Fatal(err)
			}
			mode := os.FileMode(0o600)
			if test.readOnly {
				mode = 0o444
				if err := os.Chmod(target, mode); err != nil {
					t.Fatal(err)
				}
			} else {
				openWindowsFile(t, target, syscall.GENERIC_READ, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE)
			}

			started := time.Now()
			err := AtomicWrite(target, []byte("5\n"), mode)
			var link *os.LinkError
			if !errors.As(err, &link) || link.Op != "rename" || link.New != target {
				t.Fatalf("expected original rename failure for %s: %v", target, err)
			}
			if elapsed := time.Since(started); elapsed > 2*time.Second {
				t.Fatalf("replacement took too long to report failure: %v", elapsed)
			}
			data, err := os.ReadFile(target)
			if err != nil || string(data) != original {
				t.Fatalf("blocked write changed original bytes: %q, %v", data, err)
			}
			info, err := os.Stat(target)
			if err != nil || (info.Mode().Perm()&0o200 == 0) != test.readOnly {
				t.Fatalf("blocked write changed the target's read-only status: %v, %v", info, err)
			}
			staging, err := filepath.Glob(filepath.Join(dir, ".odfr-write-*"))
			if err != nil || len(staging) != 0 {
				t.Fatalf("staging files after rename failure: %v, %v", staging, err)
			}
		})
	}
}

func TestRetryRenameReturnsMissingFileErrorImmediately(t *testing.T) {
	dir := t.TempDir()
	attempts := 0
	err := retryRename(func() error {
		attempts++
		return os.Rename(filepath.Join(dir, "missing"), filepath.Join(dir, "weight"))
	})
	if !errors.Is(err, os.ErrNotExist) || attempts != 1 {
		t.Fatalf("missing source returned %v after %d attempts", err, attempts)
	}
}
