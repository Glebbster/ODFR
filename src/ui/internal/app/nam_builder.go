package app

import (
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type BuildNamRequest = workspace.BuildNamRequest

type BuildNamWorkspaceResult struct {
	NamPath      string             `json:"namPath"`
	Backup       string             `json:"backup,omitempty"`
	CreatedFiles []string           `json:"createdFiles,omitempty"`
	Workspace    *WorkspaceSnapshot `json:"workspace"`
}

func (svc *Service) PreviewNamText(nam odfr.NamFile) (string, error) {
	nam.Source = nil
	data, err := odfr.MarshalNam(&nam)
	if err != nil {
		return "", err
	}
	return odfr.DecodeText(data), nil
}

func (svc *Service) BuildNamWorkspace(req BuildNamRequest) (*BuildNamWorkspaceResult, error) {
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()

	built, err := workspace.BuildNam(req)
	if err != nil {
		return nil, workspaceError(err, req.Dir)
	}
	svc.watcher.acknowledge(built.WrittenFingerprints)

	updated, err := svc.readWorkspace(req.Dir, built.NamPath)
	if err != nil {
		return nil, err
	}
	_ = svc.watcher.continueFrom(updated, "")
	return &BuildNamWorkspaceResult{
		NamPath:      built.NamPath,
		Backup:       built.Backup,
		CreatedFiles: built.CreatedFiles,
		Workspace:    updated,
	}, nil
}
