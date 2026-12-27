package app

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

type JobStatus struct {
	JobID     string `json:"jobId"`
	Dir       string `json:"dir"`
	NamPath   string `json:"namPath"`
	Label     string `json:"label"`
	Mode      string `json:"mode"`
	Ranks     int    `json:"ranks"`
	Status    string `json:"status"`
	StartedAt string `json:"startedAt"`
}

type activeJob struct {
	JobStatus
	key            string
	sequence       uint64
	stopRequested  bool
	forceRequested bool
	started        bool
	cancel         context.CancelFunc
}

func jobKey(dir, namPath, label string) (string, string, string) {
	dir, namPath = workspaceLocation(dir, namPath)
	if dir == "" {
		dir = "."
	}
	dir = jobPathIdentity(dir)
	if namPath == "" {
		namPath = workspace.CanonicalNam
	}
	namPath = jobPathIdentity(workspace.Resolve(dir, namPath))
	if runtime.GOOS == "windows" {
		label = strings.ToLower(label)
	}
	return dir, namPath, dir + "\x00" + namPath + "\x00" + label
}

func jobPathIdentity(path string) string {
	if canonical, err := workspace.CanonicalPath(path); err == nil {
		return canonical
	}
	return draftPathIdentity(path)
}

func busyJob(dir, label string) error {
	return codedCause{&CodedError{Code: "workspace_busy", Message: "a run is already active for this publication target",
		Params: map[string]string{"dir": dir, "label": label}}, workspace.ErrBusy}
}

func (svc *Service) beginJob(req RunRequest, mode string) (JobStatus, error) {
	dir, namPath, key := jobKey(req.Dir, req.NamPath, req.Label)
	var (
		id  string
		err error
	)
	if req.JobID != "" {
		if err := runner.ValidateJobID(req.JobID); err != nil {
			return JobStatus{}, err
		}
		id = req.JobID
	} else {
		id, err = runner.NewJobID()
		if err != nil {
			return JobStatus{}, err
		}
	}
	svc.mu.Lock()
	defer svc.mu.Unlock()
	if _, exists := svc.jobs[id]; exists {
		return JobStatus{}, busyJob(dir, req.Label)
	}
	for _, other := range svc.jobs {
		if other.key == key || (jobPathIdentity(other.Dir) == dir && (mode == runner.ModeNative || other.Mode == runner.ModeNative)) {
			return JobStatus{}, busyJob(dir, req.Label)
		}
	}
	if svc.jobs == nil {
		svc.jobs = make(map[string]*activeJob)
	}
	svc.jobSequence++
	status := JobStatus{JobID: id, Dir: dir, NamPath: namPath, Label: req.Label, Mode: mode, Ranks: req.Ranks,
		Status: "preparing", StartedAt: time.Now().UTC().Format(time.RFC3339Nano)}
	svc.jobs[id] = &activeJob{JobStatus: status, key: key, sequence: svc.jobSequence}
	return status, nil
}

func (svc *Service) setJobWorkspace(id, dir, namPath string) error {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	job := svc.jobs[id]
	if job == nil {
		return fmt.Errorf("unknown job %q", id)
	}
	_, _, key := jobKey(dir, namPath, job.Label)
	for otherID, other := range svc.jobs {
		if otherID != id && other.key == key {
			return busyJob(dir, job.Label)
		}
	}
	job.Dir, job.NamPath, job.key = dir, namPath, key
	return nil
}

func (svc *Service) clearJob(id string) {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	delete(svc.jobs, id)
}

func (svc *Service) finishJob(id string) (stopRequested, forceRequested bool) {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	if job := svc.jobs[id]; job != nil {
		stopRequested, forceRequested = job.stopRequested, job.forceRequested
		delete(svc.jobs, id)
	}
	return stopRequested, forceRequested
}

func (svc *Service) RunActive() bool {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	return len(svc.jobs) > 0
}

// ListActiveJobs returns detached status values in launch order.
func (svc *Service) ListActiveJobs() []JobStatus {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	ordered := make([]*activeJob, 0, len(svc.jobs))
	for _, job := range svc.jobs {
		ordered = append(ordered, job)
	}
	sort.Slice(ordered, func(i, j int) bool { return ordered[i].sequence < ordered[j].sequence })
	result := make([]JobStatus, 0, len(ordered))
	for _, job := range ordered {
		result = append(result, job.JobStatus)
	}
	return result
}

func (svc *Service) StopRun(force bool) error {
	svc.mu.Lock()
	var latest *activeJob
	for _, job := range svc.jobs {
		if latest == nil || job.sequence > latest.sequence {
			latest = job
		}
	}
	if latest == nil {
		svc.mu.Unlock()
		return nil
	}
	id := latest.JobID
	latest.stopRequested = true
	latest.forceRequested = latest.forceRequested || force
	latest.Status = "stopping"
	started, forced, cancel := latest.started, latest.forceRequested, latest.cancel
	svc.mu.Unlock()
	// Always inform Manager before cancelling context so pre-start aborts report
	// terminated/stopped instead of an unexpected context-canceled failure.
	stopErr := svc.manager.StopJob(id, forced)
	if (forced || !started) && cancel != nil {
		cancel()
	}
	if !started {
		return nil
	}
	return stopErr
}

// StopJob remembers requests made while inputs are still being prepared.
func (svc *Service) StopJob(id string, force bool) error {
	svc.mu.Lock()
	job := svc.jobs[id]
	if job == nil {
		svc.mu.Unlock()
		return fmt.Errorf("unknown active job %q", id)
	}
	job.stopRequested = true
	job.forceRequested = job.forceRequested || force
	job.Status = "stopping"
	started, forced, cancel := job.started, job.forceRequested, job.cancel
	svc.mu.Unlock()
	stopErr := svc.manager.StopJob(id, forced)
	if (forced || !started) && cancel != nil {
		cancel()
	}
	if !started {
		return nil
	}
	return stopErr
}

func (svc *Service) setJobCancel(id string, cancel context.CancelFunc) {
	svc.mu.Lock()
	job := svc.jobs[id]
	if job == nil {
		svc.mu.Unlock()
		return
	}
	job.cancel = cancel
	shouldCancel := job.forceRequested || (job.stopRequested && !job.started)
	svc.mu.Unlock()
	if shouldCancel && cancel != nil {
		cancel()
	}
}

func (svc *Service) jobStarted(id string) {
	svc.mu.Lock()
	job := svc.jobs[id]
	if job == nil {
		svc.mu.Unlock()
		return
	}
	job.started = true
	stop, force := job.stopRequested, job.forceRequested
	if !stop {
		job.Status = "running"
	}
	svc.mu.Unlock()
	if stop {
		_ = svc.manager.StopJob(id, force)
	}
}

// prepareRunWorkspace validates under a short lease. The runner takes its own
// immutable snapshot before execution, and output reservations span the job.
func (svc *Service) prepareRunWorkspace(dir, namPath, label string) (*WorkspaceSnapshot, error) {
	dir, namPath = workspaceLocation(dir, namPath)
	if dir == "" {
		dir = "."
	}
	if absolute, err := filepath.Abs(dir); err == nil {
		dir = absolute
	}
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	lease, err := workspace.Acquire(dir)
	if err != nil {
		return nil, workspaceError(err, dir)
	}
	defer lease.Close()
	var snapshot *WorkspaceSnapshot
	if label != "" && workspace.ValidateModelingName(label) == nil {
		snapshot, _, err = svc.readWorkspaceForTarget(dir, namPath, label)
		if errors.Is(err, workspace.ErrModelingNotFound) {
			snapshot, err = svc.readWorkspace(dir, namPath)
		}
	} else {
		snapshot, err = svc.readWorkspace(dir, namPath)
	}
	if err == nil {
		err = validateForRun(snapshot)
	}
	return snapshot, err
}
