package app

import "odfr-ui/internal/workspace"

func (svc *Service) LoadWeights(dir, namPath string, task int) (*workspace.WeightState, error) {
	snapshot, release, err := svc.openLockedWorkspace(dir, namPath, true)
	if err != nil {
		return nil, err
	}
	defer release()
	return workspace.LoadWeights(snapshot.Dir, snapshot.Nam, task)
}

func (svc *Service) SaveWeights(dir, namPath string, task int, spectra [][]float64) (*workspace.WeightState, error) {
	snapshot, release, err := svc.openLockedWorkspace(dir, namPath, false)
	if err != nil {
		return nil, err
	}
	defer release()
	saved, err := workspace.SaveWeights(snapshot.Dir, snapshot.Nam, task, spectra)
	if err != nil {
		return nil, err
	}
	svc.watcher.acknowledge(saved.WrittenFingerprints)
	return saved, nil
}
