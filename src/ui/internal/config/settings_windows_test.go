package config

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func testSettingsFile(t *testing.T) (string, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "settings.json")
	t.Setenv("ODFR_UI_CONFIG", path)
	const contents = `{"serial":"custom-solver.exe","language":"en"}`
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
	return path, contents
}

func TestReadSettingsRetriesWhenWindowsWriterReleasesSharing(t *testing.T) {
	path, contents := testSettingsFile(t)
	writer := openWindowsFile(t, path, syscall.GENERIC_WRITE, syscall.FILE_SHARE_WRITE|syscall.FILE_SHARE_DELETE)
	attempts := 0
	data, err := readFileWithSharingRetry(func() ([]byte, error) {
		attempts++
		data, err := os.ReadFile(path)
		if attempts == 1 {
			var errno syscall.Errno
			if !errors.As(err, &errno) || errno != 32 {
				t.Fatalf("expected ERROR_SHARING_VIOLATION from the first read: %v", err)
			}
			t.Logf("first open blocked by writer: errno=%d (%v)", errno, err)
			if err := writer.Close(); err != nil {
				t.Fatal(err)
			}
		}
		return data, err
	})
	if err != nil || string(data) != contents || attempts < 2 {
		t.Fatalf("expected saved settings after the writer closed, got %q after %d attempts: %v", data, attempts, err)
	}
	settings, err := Load()
	if err != nil || settings.Serial != "custom-solver.exe" || settings.Language != "en" {
		t.Fatalf("expected configured solver and language: %+v, %v", settings, err)
	}
}

func TestLoadReturnsSharingErrorIfWindowsWriterStaysOpen(t *testing.T) {
	path, _ := testSettingsFile(t)
	openWindowsFile(t, path, syscall.GENERIC_WRITE, syscall.FILE_SHARE_WRITE|syscall.FILE_SHARE_DELETE)
	started := time.Now()
	settings, err := Load()
	var openErr *os.PathError
	if settings != nil || !errors.As(err, &openErr) || openErr.Op != "open" ||
		openErr.Path != path || !errors.Is(err, syscall.Errno(32)) {
		t.Fatalf("expected the original sharing error instead of defaults: %+v, %v", settings, err)
	}
	if elapsed := time.Since(started); elapsed > 2*time.Second {
		t.Fatalf("persistent sharing failure took too long to report: %v", elapsed)
	}
}

func TestSettingsReadDoesNotRetryNonSharingErrors(t *testing.T) {
	for _, errno := range []syscall.Errno{syscall.ERROR_FILE_NOT_FOUND, syscall.ERROR_ACCESS_DENIED} {
		attempts := 0
		_, err := readFileWithSharingRetry(func() ([]byte, error) {
			attempts++
			return nil, &os.PathError{Op: "open", Path: "settings.json", Err: errno}
		})
		if !errors.Is(err, errno) || attempts != 1 {
			t.Fatalf("settings open returned %v after %d attempts; want %v on first attempt", err, attempts, errno)
		}
	}
}
