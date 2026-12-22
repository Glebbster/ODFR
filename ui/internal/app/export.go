package app

import (
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strings"

	"odfr-ui/internal/config"
)

func (svc *Service) SaveExport(content string, isBinary bool, choose func() (string, error)) (string, error) {
	data := []byte(content)
	if isBinary {
		content = strings.TrimSpace(content)
		if strings.HasPrefix(content, "data:") {
			header, payload, _ := strings.Cut(content, ",")
			if !strings.EqualFold(header, "data:image/png;base64") {
				return "", errors.New("expected a base64-encoded PNG data URL")
			}
			content = payload
		}
		var err error
		data, err = base64.StdEncoding.DecodeString(content)
		if err != nil {
			return "", fmt.Errorf("decode export: %w", err)
		}
	}
	path, err := choose()
	if err != nil || path == "" {
		return "", err
	}
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	mode := os.FileMode(0o644)
	if info, err := os.Stat(path); err == nil {
		mode = info.Mode().Perm()
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if err := config.AtomicWrite(path, data, mode); err != nil {
		return "", err
	}
	svc.watcher.acknowledge(watchFingerprints{path: sha256.Sum256(data)})
	return path, nil
}
