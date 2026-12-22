package config

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"runtime"
	"runtime/debug"
	"strings"
)

// Build metadata injected via -ldflags at build time; when left empty,
// CollectBuildInfo falls back to Go's embedded VCS build settings.
var (
	BuildVersion = "0.5.0"
	BuildCommit  = ""
	BuildDate    = ""
)

type BinaryInfo struct {
	Path   string `json:"path"`
	Exists bool   `json:"exists"`
	SHA256 string `json:"sha256,omitempty"`
	Size   int64  `json:"size,omitempty"`
	Error  string `json:"error,omitempty"`
}

type BuildInfo struct {
	Version     string     `json:"version"`
	Commit      string     `json:"commit"`
	CommitDirty bool       `json:"commitDirty,omitempty"`
	BuildDate   string     `json:"buildDate,omitempty"`
	GoVersion   string     `json:"goVersion"`
	App         BinaryInfo `json:"app"`
	Serial      BinaryInfo `json:"serial"`
	MPI         BinaryInfo `json:"mpi"`
}

func InspectBinaryFile(path string) BinaryInfo {
	info := BinaryInfo{Path: path}
	if strings.TrimSpace(path) == "" {
		return info
	}
	stat, err := os.Stat(path)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	if stat.IsDir() {
		info.Error = "path is a directory"
		return info
	}
	file, err := os.Open(path)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	defer file.Close()
	hasher := sha256.New()
	if _, err := io.Copy(hasher, file); err != nil {
		info.Error = err.Error()
		return info
	}
	info.Exists = true
	info.Size = stat.Size()
	info.SHA256 = strings.ToUpper(hex.EncodeToString(hasher.Sum(nil)))
	return info
}

func resolveAndInspect(configured, base string) BinaryInfo {
	resolved, err := Resolve(configured, base)
	if err != nil {
		return BinaryInfo{Path: configured, Exists: false, Error: err.Error()}
	}
	return InspectBinaryFile(resolved)
}

func readVCSMetadata() (commit string, date string, dirty bool) {
	bi, ok := debug.ReadBuildInfo()
	if !ok || bi == nil {
		return "", "", false
	}
	for _, setting := range bi.Settings {
		switch setting.Key {
		case "vcs.revision":
			commit = setting.Value
		case "vcs.time":
			date = setting.Value
		case "vcs.modified":
			dirty = setting.Value == "true"
		}
	}
	return commit, date, dirty
}

func shortCommit(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) > 7 {
		return trimmed[:7]
	}
	return trimmed
}

// CollectBuildInfo gathers application build metadata and SHA-256 checksums for
// the running executable and resolved ODFR5 serial/MPI solver binaries without
// launching any external processes.
func CollectBuildInfo(serialOverride, mpiOverride string) BuildInfo {
	vcsCommit, vcsDate, vcsDirty := readVCSMetadata()
	commit := strings.TrimSpace(BuildCommit)
	dirty := false
	if commit == "" {
		commit = shortCommit(vcsCommit)
		dirty = vcsDirty
	} else {
		commit = shortCommit(commit)
	}
	buildDate := strings.TrimSpace(BuildDate)
	if buildDate == "" {
		buildDate = vcsDate
	}
	version := strings.TrimSpace(BuildVersion)
	if version == "" {
		version = "dev"
	}

	var appBin BinaryInfo
	if exe, err := os.Executable(); err == nil {
		appBin = InspectBinaryFile(exe)
	} else {
		appBin = BinaryInfo{Error: err.Error()}
	}

	return BuildInfo{
		Version:     version,
		Commit:      commit,
		CommitDirty: dirty,
		BuildDate:   buildDate,
		GoVersion:   runtime.Version(),
		App:         appBin,
		Serial:      resolveAndInspect(serialOverride, "ODFR5_serial"),
		MPI:         resolveAndInspect(mpiOverride, "ODFR5_mpi"),
	}
}
