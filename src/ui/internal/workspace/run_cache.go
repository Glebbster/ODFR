package workspace

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

type LossPoint struct {
	Iter    int      `json:"iter"`
	SSEW    float64  `json:"sseW"`
	SSEUnw  *float64 `json:"sseUnw,omitempty"`
	Sampled bool     `json:"sampled,omitempty"`
}

type fitMetadata struct {
	NL2Status     string                  `json:"nl2Status,omitempty"`
	Version       int                     `json:"version"`
	Fingerprint   string                  `json:"fingerprint"`
	Covariance    *odfr.CovarianceSummary `json:"covariance,omitempty"`
	LossHistory   []LossPoint             `json:"lossHistory"`
	CpuSeconds    *float64                `json:"cpuSeconds,omitempty"`
	UpdatedAt     time.Time               `json:"updatedAt"`
	HasLiveFrames bool                    `json:"hasLiveFrames,omitempty"`
}

const fitCacheVersion = 1

func pathIdentity(path string) string {
	if absolute, err := filepath.Abs(path); err == nil {
		path = absolute
	}
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		path = resolved
	}
	path = filepath.Clean(path)
	if runtime.GOOS == "windows" {
		path = strings.ToLower(path)
	}
	return path
}

func cacheKeyForLabel(dir string, nam *odfr.NamFile, label string) string {
	if label == "" || nam == nil {
		return label
	}
	if desc, _, _, err := LoadModeling(dir, nam, label); err == nil && desc != nil {
		return "model:" + desc.ID
	}
	return label
}

func runCachePath(dir, namPath, label string, task int) (string, error) {
	cache, err := config.CacheDir()
	if err != nil {
		return "", err
	}
	if runtime.GOOS == "windows" {
		label = strings.ToLower(label)
	}
	key := fmt.Sprintf("%s\x00%s\x00%d\x00%s", pathIdentity(dir), pathIdentity(Resolve(dir, namPath)), task, label)
	return filepath.Join(cache, "runs", fmt.Sprintf("%x.json", sha256.Sum256([]byte(key)))), nil
}

// resultFingerprint binds metadata to the published result files. Starts are
// intentionally excluded because a single calculation can refresh a start
// without changing the saved fit. Missing declared files get their own marker.
func resultFingerprint(dir string, task odfr.NamTask) (string, error) {
	return fingerprintResult(dir, task, nil)
}

// For new publication metadata, verify each file against the digest captured
// before installation while building the current result fingerprint.
func fingerprintResult(dir string, task odfr.NamTask, published map[string][sha256.Size]byte) (string, error) {
	hash := sha256.New()
	paths := []string{task.OdfOut}
	for _, spec := range task.Spectra {
		paths = append(paths, spec.ParOut, spec.SpecOut)
	}
	for _, path := range paths {
		if strings.TrimSpace(path) == "" {
			fmt.Fprintln(hash, "undeclared")
			continue
		}
		path = Resolve(dir, path)
		key := pathIdentity(path)
		fmt.Fprintf(hash, "%q\n", key)
		expected, installed := published[key]
		input, err := os.Open(path)
		if errors.Is(err, os.ErrNotExist) {
			if installed {
				return "", fmt.Errorf("%s disappeared after publication", path)
			}
			fmt.Fprintln(hash, "missing")
			continue
		}
		if err != nil {
			return "", err
		}
		if published != nil && !installed {
			_ = input.Close()
			return "", fmt.Errorf("%s belongs to a different publication", path)
		}
		info, err := input.Stat()
		if err == nil && info.Mode().IsRegular() {
			fmt.Fprintf(hash, "%d:%d\n", info.Size(), info.ModTime().UnixNano())
			if installed {
				fileHash := sha256.New()
				_, err = io.Copy(io.MultiWriter(hash, fileHash), input)
				if err == nil && [sha256.Size]byte(fileHash.Sum(nil)) != expected {
					err = fmt.Errorf("%s changed after publication", path)
				}
			} else {
				_, err = io.Copy(hash, input)
			}
		} else if err == nil {
			err = fmt.Errorf("%s is not a result file", path)
		}
		if err := errors.Join(err, input.Close()); err != nil {
			return "", err
		}
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}

func canonicalPublishedFingerprints(dir string, installed map[string][sha256.Size]byte) map[string][sha256.Size]byte {
	published := make(map[string][sha256.Size]byte, len(installed))
	for path, digest := range installed {
		published[pathIdentity(Resolve(dir, path))] = digest
	}
	return published
}

func hasPublishedModel(dir string, task odfr.NamTask, published map[string][sha256.Size]byte) bool {
	for _, spec := range task.Spectra {
		if strings.TrimSpace(spec.SpecOut) != "" {
			if _, ok := published[pathIdentity(Resolve(dir, spec.SpecOut))]; ok {
				return true
			}
		}
	}
	return false
}

func loadFitMetadata(dir string, nam *odfr.NamFile, labeled odfr.NamTask, label string, task int) (*fitMetadata, bool) {
	path, err := runCachePath(dir, nam.Path, cacheKeyForLabel(dir, nam, label), task)
	if err != nil {
		return nil, false
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false
	}
	if err != nil {
		return nil, true
	}
	var result fitMetadata
	if err := json.Unmarshal(data, &result); err != nil || result.Version != fitCacheVersion || result.Fingerprint == "" {
		return nil, true
	}
	current, err := resultFingerprint(dir, labeled)
	if err != nil || current != result.Fingerprint {
		// Once the cache identifies a known result, a changed result cannot
		// inherit old covariance through a coincidental history loss match.
		return nil, true
	}
	return &result, true
}

func saveFitMetadata(dir string, nam *odfr.NamFile, labeled odfr.NamTask, label string, task int, metadata fitMetadata, frames []LiveFrame) error {
	fingerprint, err := resultFingerprint(dir, labeled)
	if err != nil {
		return err
	}
	metadata.Fingerprint = fingerprint
	return writeFitMetadata(dir, nam, label, task, metadata, frames)
}

func writeFitMetadata(dir string, nam *odfr.NamFile, label string, task int, metadata fitMetadata, frames []LiveFrame) error {
	path, err := runCachePath(dir, nam.Path, cacheKeyForLabel(dir, nam, label), task)
	if err != nil {
		return err
	}
	metadata.Version = fitCacheVersion
	metadata.UpdatedAt = time.Now().UTC()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	var frameErr error
	if len(frames) > 0 {
		frameErr = writeLiveFrames(liveFramesPath(path), metadata, frames)
		metadata.HasLiveFrames = frameErr == nil
	}
	data, err := json.Marshal(metadata)
	if err != nil {
		return errors.Join(frameErr, err)
	}
	if err := config.AtomicWrite(path, data, 0o600); err != nil {
		return errors.Join(frameErr, err)
	}
	if !metadata.HasLiveFrames && frameErr == nil {
		if err := os.Remove(liveFramesPath(path)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return frameErr
}
