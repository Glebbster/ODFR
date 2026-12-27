package app

import "odfr-ui/internal/workspace"

func (svc *Service) ListRuns(dir, namPath string, task int) ([]workspace.RunSummary, error) {
	snapshot, release, err := svc.openLockedWorkspace(dir, namPath, true)
	if err != nil {
		return nil, err
	}
	defer release()
	return workspace.ListRuns(snapshot.Dir, snapshot.Nam, task)
}

func (svc *Service) LoadRunResult(dir, namPath, label string, task int) (*workspace.RunResultSnapshot, error) {
	snapshot, release, err := svc.openLockedWorkspace(dir, namPath, true)
	if err != nil {
		return nil, err
	}
	defer release()
	if snapshot.Nam != nil && task >= 0 && task < len(snapshot.Nam.Tasks) && len(snapshot.Nam.Tasks[task].Spectra) != 0 {
		if err := workspace.ValidateLabel(label); err != nil {
			return nil, labelError(label, err)
		}
	}
	return workspace.LoadRunResult(snapshot.Dir, snapshot.Nam, label, task)
}

func (svc *Service) openLockedWorkspace(dir, namPath string, readOnly bool) (*workspace.Snapshot, func(), error) {
	dir, namPath = workspaceLocation(dir, namPath)
	cached, release, err := svc.accessWorkspace(dir, namPath, readOnly)
	if err != nil {
		return nil, nil, err
	}
	if cached != nil {
		return &workspace.Snapshot{Dir: cached.Dir, Nam: cached.Nam}, release, nil
	}
	snapshot, err := workspace.Open(dir, namPath)
	if err != nil {
		release()
		return nil, nil, err
	}
	return snapshot, release, nil
}
