package config

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInspectBinaryFile(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "sample.exe")
	payload := []byte("ODFR5 test payload")
	if err := os.WriteFile(bin, payload, 0o755); err != nil {
		t.Fatal(err)
	}

	got := InspectBinaryFile(bin)
	if !got.Exists {
		t.Fatalf("expected Exists=true, got error=%q", got.Error)
	}
	if got.Size != int64(len(payload)) {
		t.Fatalf("size=%d, want %d", got.Size, len(payload))
	}
	sum := sha256.Sum256(payload)
	wantHash := strings.ToUpper(hex.EncodeToString(sum[:]))
	if got.SHA256 != wantHash {
		t.Fatalf("sha256=%q, want %q", got.SHA256, wantHash)
	}

	missing := InspectBinaryFile(filepath.Join(dir, "nope.exe"))
	if missing.Exists || missing.SHA256 != "" || missing.Error == "" {
		t.Fatalf("unexpected missing result: %+v", missing)
	}
}

func TestCollectBuildInfo(t *testing.T) {
	dir := t.TempDir()
	serial := filepath.Join(dir, "ODFR5_serial.exe")
	if err := os.WriteFile(serial, []byte("serial-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	origCommit, origDate := BuildCommit, BuildDate
	BuildCommit, BuildDate = "63c4817abcdef", "2026-12-07T11:40:00Z"
	t.Cleanup(func() {
		BuildCommit, BuildDate = origCommit, origDate
	})

	info := CollectBuildInfo(serial, filepath.Join(dir, "missing_mpi.exe"))
	if info.Version == "" {
		t.Fatal("expected non-empty Version")
	}
	if info.Commit != "63c4817" {
		t.Fatalf("Commit=%q, want 63c4817", info.Commit)
	}
	if info.BuildDate != "2026-12-07T11:40:00Z" {
		t.Fatalf("BuildDate=%q", info.BuildDate)
	}
	if !info.App.Exists || len(info.App.SHA256) != 64 {
		t.Fatalf("expected hashed running test executable, got %+v", info.App)
	}
	if !info.Serial.Exists || len(info.Serial.SHA256) != 64 {
		t.Fatalf("expected hashed serial binary, got %+v", info.Serial)
	}
	if info.MPI.Exists {
		t.Fatalf("expected missing MPI binary, got %+v", info.MPI)
	}
}
