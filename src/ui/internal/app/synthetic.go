package app

import "odfr-ui/internal/workspace"

type BlankWorkspaceRequest = workspace.BlankWorkspaceRequest
type StarterParRequest = workspace.StarterParRequest

func (svc *Service) CreateBlankWorkspace(req BlankWorkspaceRequest) (*WorkspaceSnapshot, error) {
	svc.ioMu.Lock()
	created, err := workspace.CreateBlankWorkspace(req)
	svc.ioMu.Unlock()
	if err != nil {
		return nil, workspaceError(err, req.Dir)
	}
	return svc.OpenWorkspace(created.Dir, created.Nam.Path)
}

func (svc *Service) GenerateStarterPar(req StarterParRequest) (*WorkspaceSnapshot, error) {
	svc.ioMu.Lock()
	created, err := workspace.GenerateStarterPar(req)
	svc.ioMu.Unlock()
	if err != nil {
		return nil, workspaceError(err, req.Dir)
	}
	return svc.OpenWorkspace(created.Dir, created.Nam.Path)
}
