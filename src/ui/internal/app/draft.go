package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

const draftCacheVersion = 1

type SaveDraftRequest struct {
	Dir           string        `json:"dir"`
	NamPath       string        `json:"namPath"`
	ModelID       string        `json:"modelId,omitempty"`
	ModelingLabel string        `json:"modelingLabel,omitempty"`
	Revision      string        `json:"revision"`
	StepCount     int           `json:"stepCount"`
	LastLabel     string        `json:"lastLabel,omitempty"`
	Nam           *odfr.NamFile `json:"nam"`
	Tasks         []TaskInputs  `json:"tasks"`
}

type DraftCache struct {
	Version       int           `json:"version"`
	Dir           string        `json:"dir"`
	NamPath       string        `json:"namPath"`
	ModelID       string        `json:"modelId,omitempty"`
	ModelingLabel string        `json:"modelingLabel,omitempty"`
	Revision      string        `json:"revision"`
	SavedAt       string        `json:"savedAt"`
	StepCount     int           `json:"stepCount"`
	LastLabel     string        `json:"lastLabel,omitempty"`
	Nam           *odfr.NamFile `json:"nam"`
	Tasks         []TaskInputs  `json:"tasks"`
}

func draftPathIdentity(path string) string {
	if abs, err := filepath.Abs(path); err == nil {
		path = abs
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

func draftCachePath(dir, namPath, modelID string) (string, error) {
	if strings.TrimSpace(dir) == "" || strings.TrimSpace(namPath) == "" {
		return "", errors.New("dir and namPath are required for draft cache")
	}
	cacheDir, err := config.CacheDir()
	if err != nil {
		return "", err
	}
	key := fmt.Sprintf("%s\x00%s", draftPathIdentity(dir), draftPathIdentity(workspace.Resolve(dir, namPath)))
	if strings.TrimSpace(modelID) != "" {
		key += "\x00" + strings.TrimSpace(modelID)
	}
	sum := sha256.Sum256([]byte(key))
	return filepath.Join(cacheDir, "drafts", hex.EncodeToString(sum[:])+".json"), nil
}

// SaveDraftCache persists unsaved editor changes inside config.CacheDir()
// without writing any files into the user's calculation directory.
func (svc *Service) SaveDraftCache(req SaveDraftRequest) error {
	if req.Nam == nil || len(req.Tasks) == 0 {
		return errors.New("draft requires nam and tasks")
	}
	path, err := draftCachePath(req.Dir, req.NamPath, req.ModelID)
	if err != nil {
		return err
	}
	payload := DraftCache{
		Version:       draftCacheVersion,
		Dir:           req.Dir,
		NamPath:       req.NamPath,
		ModelID:       req.ModelID,
		ModelingLabel: req.ModelingLabel,
		Revision:      req.Revision,
		SavedAt:       time.Now().UTC().Format(time.RFC3339Nano),
		StepCount:     max(1, req.StepCount),
		LastLabel:     req.LastLabel,
		Nam:           req.Nam,
		Tasks:         req.Tasks,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return config.AtomicWrite(path, data, 0o600)
}

// LoadDraftCache reads a previously persisted unsaved draft for the base workspace.
func (svc *Service) LoadDraftCache(dir, namPath string) (*DraftCache, error) {
	return svc.LoadModelingDraftCache(dir, namPath, "")
}

// LoadModelingDraftCache reads a previously persisted unsaved draft scoped to (dir, namPath, modelID).
// Missing or unreadable cache entries return (nil, nil) so opening a workspace is never blocked.
func (svc *Service) LoadModelingDraftCache(dir, namPath, modelID string) (*DraftCache, error) {
	path, err := draftCachePath(dir, namPath, modelID)
	if err != nil {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, nil
	}
	var cached DraftCache
	if err := json.Unmarshal(data, &cached); err != nil || cached.Version != draftCacheVersion || cached.Nam == nil || len(cached.Tasks) == 0 {
		return nil, nil
	}
	return &cached, nil
}

// ClearDraftCache removes any cached unsaved draft for the base workspace.
func (svc *Service) ClearDraftCache(dir, namPath string) error {
	return svc.ClearModelingDraftCache(dir, namPath, "")
}

// ClearModelingDraftCache removes any cached unsaved draft scoped to (dir, namPath, modelID).
func (svc *Service) ClearModelingDraftCache(dir, namPath, modelID string) error {
	path, err := draftCachePath(dir, namPath, modelID)
	if err != nil {
		return nil
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
