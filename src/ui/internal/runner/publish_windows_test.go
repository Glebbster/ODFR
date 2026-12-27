package runner

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestPublishRollsBackInstalledFilesOnFailure(t *testing.T) {
	dir := t.TempDir()
	path := func(name string) string { return filepath.Join(dir, name) }
	for name, contents := range map[string]string{
		"start.dat": "old start", "final.dat": "old final",
		"new-start.dat": "new start", "new-final.dat": "new final",
	} {
		if err := os.WriteFile(path(name), []byte(contents), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	target, err := syscall.UTF16PtrFromString(path("final.dat"))
	if err != nil {
		t.Fatal(err)
	}
	handle, err := syscall.CreateFile(target, syscall.GENERIC_READ, syscall.FILE_SHARE_READ,
		nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(handle)
	err = publish([]publication{
		{from: path("new-start.dat"), to: path("start.dat")},
		{from: path("new-final.dat"), to: path("final.dat")},
	})
	if err == nil {
		t.Fatal("a file without delete sharing was unexpectedly replaced")
	}
	if got := string(mustRead(t, path("start.dat"))); got != "old start" {
		t.Fatalf("the first file was not rolled back: %q", got)
	}
	if got := string(mustRead(t, path("final.dat"))); got != "old final" {
		t.Fatalf("the locked file changed: %q", got)
	}
}
