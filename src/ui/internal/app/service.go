package app

import (
	"context"
	"errors"
	"odfr-ui/internal/config"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
	"sync"
)

type EventSink func(name string, data any)

// Service coordinates workspace access and isolated jobs without a desktop dependency.
// ioMu covers brief snapshots and publication, never staged solver execution.
type Service struct {
	ctx         context.Context
	sink        EventSink
	mu          sync.Mutex
	ioMu        sync.Mutex
	jobs        map[string]*activeJob
	jobSequence uint64
	manager     runner.Manager
	watcher     workspaceWatcher
}

func NewService(ctx context.Context, sink EventSink) *Service { return &Service{ctx: ctx, sink: sink} }
func (svc *Service) SetContext(ctx context.Context) {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	svc.ctx = ctx
}
func (svc *Service) context() context.Context {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	if svc.ctx != nil {
		return svc.ctx
	}
	return context.Background()
}
func (svc *Service) GetSettings() (*config.Settings, error) { return config.Load() }
func (svc *Service) SaveSettings(s config.Settings) error   { return config.Save(s) }
func (svc *Service) GetBuildInfo() config.BuildInfo {
	var serial, mpi string
	if s, err := svc.GetSettings(); err == nil && s != nil {
		serial, mpi = s.Serial, s.MPI
	}
	return config.CollectBuildInfo(serial, mpi)
}

type RunRequest struct {
	JobID            string `json:"jobId,omitempty"`
	Dir              string `json:"dir"`
	NamPath          string `json:"namPath"`
	Label            string `json:"label"`
	ExpectedRevision string `json:"expectedRevision,omitempty"`
	Ranks            int    `json:"ranks"`
}

func (svc *Service) RunSingleCalc(req RunRequest) error { return svc.run(req, runner.ModeCalc) }
func (svc *Service) RunFit(req RunRequest) error        { return svc.run(req, runner.ModeFit) }
func (svc *Service) runEvent(name string, data any) {
	if svc.sink != nil {
		svc.sink(name, data)
	}
}

func (svc *Service) run(r RunRequest, mode string) error {
	job, err := svc.beginJob(r, mode)
	if err != nil {
		return err
	}
	settings, err := svc.GetSettings()
	if err != nil {
		svc.clearJob(job.JobID)
		return err
	}
	snapshot, err := svc.prepareRunWorkspace(r.Dir, r.NamPath, r.Label)
	if err != nil {
		svc.clearJob(job.JobID)
		return err
	}
	if err := svc.setJobWorkspace(job.JobID, snapshot.Dir, snapshot.Nam.Path); err != nil {
		svc.clearJob(job.JobID)
		return err
	}
	req := runner.Request{JobID: job.JobID, Dir: snapshot.Dir, NamPath: snapshot.Nam.Path, Label: r.Label,
		ExpectedRevision: r.ExpectedRevision, Ranks: r.Ranks,
		Mode: mode, Serial: settings.Serial, MPI: settings.MPI, MPIExec: settings.MPIExec}
	go svc.runDesktop(req, snapshot)
	return nil
}

// RunNative preserves the explicit CLI native solver contract.
func (svc *Service) RunNative(ctx context.Context, req runner.Request, emit func(runner.Event)) (runner.Result, error) {
	req.Mode = runner.ModeNative
	job, err := svc.beginJob(RunRequest{Dir: req.Dir, NamPath: req.NamPath, Label: req.Label, Ranks: req.Ranks}, req.Mode)
	if err != nil {
		return runner.Result{Dir: req.Dir, Mode: req.Mode, Label: req.Label, Status: "failed", ExitCode: -1}, err
	}
	defer svc.clearJob(job.JobID)
	req.JobID = job.JobID
	if ctx == nil {
		ctx = svc.context()
	}
	result, err := svc.manager.Run(ctx, req, func(e runner.Event) {
		if e.Kind == "started" {
			svc.jobStarted(job.JobID)
		}
		if emit != nil {
			emit(e)
		}
	})
	return result, mapRunError(err, result.Dir)
}

func (svc *Service) runDesktop(req runner.Request, snapshot *WorkspaceSnapshot) {
	live := liveInputs{workspace: snapshot}
	jobCtx, cancel := context.WithCancel(svc.context())
	defer cancel()
	svc.setJobCancel(req.JobID, cancel)
	result, err := svc.manager.RunWithPublicationGate(jobCtx, req, &svc.ioMu, func(e runner.Event) {
		switch e.Kind {
		case "step":
			svc.runEvent("run:step", live.frame(e))
		case "loss":
			if e.Loss != nil {
				svc.runEvent("run:loss", struct {
					JobID string `json:"jobId,omitempty"`
					Task  int    `json:"task"`
					workspace.LossPoint
				}{JobID: req.JobID, Task: e.Task, LossPoint: *e.Loss})
			}
		case "started":
			if e.SourceNam != nil {
				live = frozenLiveInputs(e.SourceDir, e.SourceNam)
			}
			svc.jobStarted(req.JobID)
			svc.runEvent("run:started", e)
		case "published":
			// The runner holds ioMu. Acknowledge exact replacement bytes only.
			if e.Result != nil {
				svc.watcher.acknowledge(e.Result.PublishedFingerprints)
			}
		case "log":
			svc.runEvent("run:log", e)
		}
	})
	stopped, forced := svc.finishJob(req.JobID)
	if stopped && result.Status == "failed" && errors.Is(err, context.Canceled) {
		err = nil
		result.Error = ""
		if forced {
			result.Status = "terminated"
		} else {
			result.Status = "stopped"
		}
	}
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	finished := map[string]any{
		"jobId": req.JobID, "status": result.Status, "exitCode": result.ExitCode, "error": msg, "mode": req.Mode, "label": req.Label,
		"lastStepPath": result.LastStepPath, "checkpointDir": result.CheckpointDir, "stopAcknowledged": result.StopAcknowledged,
	}
	if details := ErrorDetails(mapRunError(err, req.Dir)); details != nil {
		finished["codedError"] = details
	}
	if result.AcceptedStep != nil {
		frame := live.frame(*result.AcceptedStep)
		finished["acceptedTask"], finished["acceptedStep"] = frame.Task, frame.Step
	}
	svc.runEvent("run:finished", finished)
}
