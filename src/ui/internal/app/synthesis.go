package app

import "odfr-ui/internal/workspace"

type SynthesizeRequest = workspace.SynthesizeRequest
type SynthesizeResult = workspace.SynthesizeResult

func (svc *Service) SynthesizeSpectrum(req SynthesizeRequest) (*SynthesizeResult, error) {
	result, err := workspace.SynthesizeSpectrum(svc.context(), req)
	return result, mapRunError(err, "")
}

type ExportSyntheticRequest = workspace.ExportSyntheticRequest
type SynthesisState = workspace.SynthesisState

type ExportSyntheticResult struct {
	Dir       string             `json:"dir"`
	NamPath   string             `json:"namPath"`
	Filename  string             `json:"filename"`
	Backup    string             `json:"backup"`
	Seed      string             `json:"seed"`
	Workspace *WorkspaceSnapshot `json:"workspace"`
}

func (svc *Service) LoadSynthesisState(dir string) (*SynthesisState, error) {
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	result, err := workspace.LoadSynthesisState(dir)
	return result, workspaceError(err, dir)
}

func (svc *Service) ExportSyntheticEsr(req ExportSyntheticRequest) (*ExportSyntheticResult, error) {
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	var snapshot *WorkspaceSnapshot
	exported, err := workspace.ExportSyntheticEsr(req, func(dir, namPath string) error {
		var err error
		snapshot, err = svc.readWorkspace(dir, namPath)
		return err
	})
	if err != nil {
		return nil, workspaceError(err, req.Dir)
	}
	svc.watcher.acknowledge(exported.WrittenFingerprints)
	_ = svc.watcher.continueFrom(snapshot, "")
	return &ExportSyntheticResult{
		Dir: exported.Dir, NamPath: exported.NamPath, Filename: exported.Filename,
		Backup: exported.Backup, Seed: exported.Seed, Workspace: snapshot,
	}, nil
}
