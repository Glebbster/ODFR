package workspace

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

const (
	MaxLiveFrames = 3
	// The native solver supports up to 4096 model points in each spectrum.
	// Budget the actual total points so smaller spectra leave room in the frame.
	MaxLiveFramePoints  = odfr.MaxSpectra * 4096
	maxLiveArchiveBytes = 16 << 20
)

// LiveFrame holds the solver's model grid and total signal once per spectrum.
// Experimental points, components and losses are not needed for this overlay.
type LiveFrame struct {
	Iteration   int         `json:"iteration"`
	Evaluations int         `json:"evaluations"`
	Spectra     []LiveCurve `json:"spectra"`
}

type LiveCurve struct {
	Hmod      []float64 `json:"hMod"`
	SmodTotal []float64 `json:"sModTotal"`
}

type SpectrumLiveFrame struct {
	Iteration   int `json:"iteration"`
	Evaluations int `json:"evaluations"`
	LiveCurve
}

type liveArchive struct {
	Fingerprint string      `json:"fingerprint"`
	UpdatedAt   time.Time   `json:"updatedAt"`
	Frames      []LiveFrame `json:"frames"`
}

func liveFramesPath(metadataPath string) string {
	return strings.TrimSuffix(metadataPath, ".json") + ".live.json.gz"
}

func writeLiveFrames(path string, metadata fitMetadata, frames []LiveFrame) error {
	data, err := json.Marshal(liveArchive{Fingerprint: metadata.Fingerprint, UpdatedAt: metadata.UpdatedAt, Frames: frames})
	if err != nil {
		return fmt.Errorf("live frames: %w", err)
	}
	if len(data) > maxLiveArchiveBytes {
		return fmt.Errorf("live frames: cache exceeds %d bytes", maxLiveArchiveBytes)
	}
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	_, err = writer.Write(data)
	if err := errors.Join(err, writer.Close()); err != nil {
		return err
	}
	return config.AtomicWrite(path, compressed.Bytes(), 0o600)
}

// LoadLiveFrames uses the same identity and result fingerprint as diagnostics,
// and returns only the curve for the requested zero-based spectrum.
func LoadLiveFrames(dir string, nam *odfr.NamFile, labeled odfr.NamTask, label string, task, spectrum int) []SpectrumLiveFrame {
	if spectrum < 0 || spectrum >= len(labeled.Spectra) {
		return nil
	}
	metaPath, err := runCachePath(dir, nam.Path, cacheKeyForLabel(dir, nam, label), task)
	if err != nil {
		return nil
	}
	file, err := os.Open(liveFramesPath(metaPath))
	if err != nil {
		return nil
	}
	defer file.Close()
	metadata, _ := loadFitMetadata(dir, nam, labeled, label, task)
	if metadata == nil || !metadata.HasLiveFrames {
		return nil
	}
	reader, err := gzip.NewReader(file)
	if err != nil {
		return nil
	}
	defer reader.Close()
	data, err := io.ReadAll(io.LimitReader(reader, maxLiveArchiveBytes+1))
	if err != nil || len(data) > maxLiveArchiveBytes {
		return nil
	}
	var archive liveArchive
	if err := json.Unmarshal(data, &archive); err != nil || archive.Fingerprint != metadata.Fingerprint ||
		!archive.UpdatedAt.Equal(metadata.UpdatedAt) || len(archive.Frames) > MaxLiveFrames {
		return nil
	}
	frames := make([]SpectrumLiveFrame, 0, len(archive.Frames))
	for _, frame := range archive.Frames {
		if len(frame.Spectra) != len(labeled.Spectra) {
			return nil
		}
		curve := frame.Spectra[spectrum]
		if len(curve.Hmod) == 0 || len(curve.Hmod) != len(curve.SmodTotal) {
			return nil
		}
		frames = append(frames, SpectrumLiveFrame{Iteration: frame.Iteration, Evaluations: frame.Evaluations, LiveCurve: curve})
	}
	return frames
}
