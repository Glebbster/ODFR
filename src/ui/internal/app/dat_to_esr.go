package app

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"odfr-ui/internal/workspace"
)

type DatToEsrRequest struct {
	Dir          string  `json:"dir"`
	NamPath      string  `json:"namPath"`
	Label        string  `json:"label"`
	Task         int     `json:"task"`
	Spectrum     int     `json:"spectrum"`
	Source       string  `json:"source"`
	Mode         string  `json:"mode"`
	NewFilename  string  `json:"newFilename"`
	NoiseSNR     float64 `json:"noiseSNR"`
	Seed         string  `json:"seed"`
	SaveTruthPar bool    `json:"saveTruthPar"`
}

type DatToEsrResult struct {
	Workspace *WorkspaceSnapshot `json:"workspace"`
	Filename  string             `json:"filename"`
	Backup    string             `json:"backup"`
	Seed      string             `json:"seed"`
}

func (svc *Service) PromoteDatToEsr(req DatToEsrRequest) (*DatToEsrResult, error) {
	if strings.TrimSpace(req.Dir) == "" {
		return nil, errors.New("select a workspace directory")
	}
	var seed int64
	if req.Seed != "" {
		var err error
		seed, err = strconv.ParseInt(req.Seed, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("seed must be a signed 64-bit decimal integer: %w", err)
		}
	}
	snapshot, release, err := svc.openLockedWorkspace(req.Dir, req.NamPath, false)
	if err != nil {
		return nil, err
	}
	defer release()
	promoted, err := workspace.PromoteDatToEsr(snapshot.Dir, snapshot.Nam, workspace.DatToEsrRequest{
		Label: req.Label, Task: req.Task, Spectrum: req.Spectrum, Source: req.Source, Mode: req.Mode,
		NewFilename: req.NewFilename, NoiseSNR: req.NoiseSNR, Seed: seed, SaveTruthPar: req.SaveTruthPar,
	})
	if err != nil {
		return nil, err
	}
	svc.watcher.acknowledge(promoted.WrittenFingerprints)
	updated, err := svc.readWorkspace(snapshot.Dir, snapshot.Nam.Path)
	if err != nil {
		return nil, err
	}
	_ = svc.watcher.continueFrom(updated, "")
	return &DatToEsrResult{Workspace: updated, Filename: promoted.Filename, Backup: promoted.Backup,
		Seed: strconv.FormatInt(promoted.Seed, 10)}, nil
}
