package app

import (
	"errors"
	"path/filepath"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type InspectSpectrumRequest struct {
	Dir  string `json:"dir,omitempty"`
	Path string `json:"path"`
	XCol int    `json:"xCol"`
	YCol int    `json:"yCol"`
}

type InspectedSpectrum struct {
	Path         string    `json:"path"`
	Format       string    `json:"format"`
	SourceName   string    `json:"sourceName"`
	X            []float64 `json:"x"`
	Y            []float64 `json:"y"`
	FreqGHz      float64   `json:"freqGHz"`
	DetectedUnit string    `json:"detectedUnit"`
	ColumnCount  int       `json:"columnCount"`
	ColumnNames  []string  `json:"columnNames"`
	XCol         int       `json:"xCol"`
	YCol         int       `json:"yCol"`
	Warnings     []string  `json:"warnings"`
}

type SavePreparedEsrRequest = workspace.SavePreparedEsrRequest

type SavePreparedEsrResult struct {
	Filename  string             `json:"filename"`
	Backup    string             `json:"backup"`
	Workspace *WorkspaceSnapshot `json:"workspace"`
}

func (svc *Service) InspectRawSpectrum(req InspectSpectrumRequest) (*InspectedSpectrum, error) {
	path := strings.TrimSpace(req.Path)
	if path == "" {
		return nil, errors.New("выберите файл спектра")
	}
	if !filepath.IsAbs(path) && strings.TrimSpace(req.Dir) != "" {
		path = workspace.Resolve(req.Dir, path)
	}
	absPath, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	raw, err := odfr.InspectRawSpectrumFile(absPath, req.XCol, req.YCol)
	if err != nil {
		return nil, err
	}
	return &InspectedSpectrum{
		Path:         absPath,
		Format:       raw.Format,
		SourceName:   raw.SourceName,
		X:            raw.X,
		Y:            raw.Y,
		FreqGHz:      raw.FreqGHz,
		DetectedUnit: raw.DetectedUnit,
		ColumnCount:  raw.ColumnCount,
		ColumnNames:  raw.ColumnNames,
		XCol:         raw.XCol,
		YCol:         raw.YCol,
		Warnings:     raw.Warnings,
	}, nil
}

func (svc *Service) SavePreparedEsr(req SavePreparedEsrRequest) (*SavePreparedEsrResult, error) {
	if strings.TrimSpace(req.Dir) == "" {
		return nil, errors.New("select a workspace directory")
	}
	snapshot, release, err := svc.openLockedWorkspace(req.Dir, req.NamPath, false)
	if err != nil {
		return nil, err
	}
	defer release()

	saved, err := workspace.SavePreparedEsr(snapshot.Dir, snapshot.Nam, req)
	if err != nil {
		return nil, err
	}
	svc.watcher.acknowledge(saved.WrittenFingerprints)
	namPath := ""
	if snapshot.Nam != nil {
		namPath = snapshot.Nam.Path
	}
	updated, err := svc.readWorkspace(snapshot.Dir, namPath)
	if err != nil {
		return nil, err
	}
	_ = svc.watcher.continueFrom(updated, "")
	return &SavePreparedEsrResult{
		Filename:  saved.Filename,
		Backup:    saved.Backup,
		Workspace: updated,
	}, nil
}
