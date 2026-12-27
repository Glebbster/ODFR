// Package runner executes the unmodified ODFR5 solver.
package runner

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

const (
	ModeCalc   = "calc"
	ModeFit    = "fit"
	ModeNative = "native"
)

var (
	errStoppedBeforeStart = errors.New("stop requested before solver startup")
	ErrRevisionConflict   = errors.New("workspace changed on disk before staging; reopen before running")
)

type Request struct {
	JobID            string `json:"jobId,omitempty"`
	Dir              string `json:"dir"`
	NamPath          string `json:"namPath"`
	Label            string `json:"label"`
	ExpectedRevision string `json:"expectedRevision,omitempty"`
	Mode             string `json:"mode"`
	Serial           string `json:"serial"`
	MPI              string `json:"mpi"`
	MPIExec          string `json:"mpiExec"`
	Bin              string `json:"bin"`
	Ranks            int    `json:"ranks"`
	Steps            bool   `json:"steps"`
}

type Event struct {
	JobID     string                 `json:"jobId,omitempty"`
	Kind      string                 `json:"kind"`
	Mode      string                 `json:"mode"`
	Label     string                 `json:"label"`
	Command   []string               `json:"command,omitempty"`
	Line      string                 `json:"line,omitempty"`
	Stream    string                 `json:"stream,omitempty"`
	Step      *odfr.OptimizationStep `json:"step,omitempty"`
	StepPath  string                 `json:"stepPath,omitempty"`
	Task      int                    `json:"task,omitempty"`
	Result    *Result                `json:"result,omitempty"`
	Loss      *workspace.LossPoint   `json:"loss,omitempty"`
	SourceDir string                 `json:"-"`
	SourceNam *odfr.NamFile          `json:"-"`

	stepFiles map[string][]byte // Exact source bytes used to parse this event.
}

type Result struct {
	JobID                 string              `json:"jobId,omitempty"`
	Dir                   string              `json:"dir"`
	Mode                  string              `json:"mode"`
	Label                 string              `json:"label"`
	Status                string              `json:"status"`
	ExitCode              int                 `json:"exitCode"`
	Error                 string              `json:"error,omitempty"`
	LastStepPath          string              `json:"lastStepPath,omitempty"`
	CheckpointDir         string              `json:"checkpointDir,omitempty"`
	StopAcknowledged      bool                `json:"stopAcknowledged,omitempty"`
	AcceptedStep          *Event              `json:"-"`
	PublishedPaths        []string            `json:"-"`
	PublishedFingerprints map[string][32]byte `json:"-"`
}

type Manager struct {
	mu       sync.Mutex
	jobs     map[string]*activeRun
	sequence uint64
}

type activeRun struct {
	order            uint64
	stop             bool
	force            bool
	stopSignalled    bool
	publishing       bool
	processStarted   bool
	process          *processTree
	lastStep         Event
	stopAcknowledged bool
	checkpoint       map[string][]byte
	progress         map[int]*fitProgress
}

func NewJobID() (string, error) {
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(random[:]), nil
}

// ValidateJobID checks that an explicitly supplied job ID is safe for staging paths and labels.
func ValidateJobID(id string) error {
	if id == "" {
		return errors.New("job ID must not be empty")
	}
	return validateJobID(id)
}

func validateJobID(id string) error {
	if len(id) > 64 || strings.ContainsFunc(id, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_')
	}) {
		return fmt.Errorf("invalid job ID %q", id)
	}
	return workspace.ValidateLabel(id)
}

func (m *Manager) Busy() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.jobs) != 0
}

func (m *Manager) Stop(force bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	var latest *activeRun
	for _, active := range m.jobs {
		if latest == nil || active.order > latest.order {
			latest = active
		}
	}
	return stopRun(latest, force)
}

func (m *Manager) StopJob(jobID string, force bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return stopRun(m.jobs[jobID], force)
}

// stopRun requires the manager's mutex.
func stopRun(active *activeRun, force bool) error {
	if active == nil || active.publishing {
		return nil
	}
	active.stop = true
	if force {
		active.force = true
		if active.process != nil {
			return active.process.kill()
		}
	}
	return nil
}

func (m *Manager) stopped(active *activeRun) (bool, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return active.stop, active.force
}

type runFiles struct {
	nam  *workspace.SolverNam
	dir  string
	path string
}

type outputFormat uint8

const (
	outputAuxiliary outputFormat = iota
	outputSpectrum
	outputPAR
	outputODF
)

type publication struct {
	from      string
	to        string
	optional  bool
	preview   bool // start DAT, replaceable by a single calculation
	header    []byte
	format    outputFormat
	odfType   int
	siteCount int // Expected for ODF and the first PAR of a task.
}

// Run executes a native or staged solver job.
func (m *Manager) Run(ctx context.Context, req Request, callback func(Event)) (Result, error) {
	return m.run(ctx, req, nil, callback)
}

// RunWithPublicationGate uses a local gate shared with workspace readers. The
// published callback runs under the gate with the exact installed fingerprints.
func (m *Manager) RunWithPublicationGate(ctx context.Context, req Request, gate sync.Locker, callback func(Event)) (Result, error) {
	return m.run(ctx, req, gate, callback)
}

func initialResult(req Request) Result {
	return Result{JobID: req.JobID, Dir: req.Dir, Mode: req.Mode, Label: req.Label, Status: "failed", ExitCode: -1}
}

func (m *Manager) run(ctx context.Context, req Request, publicationGate sync.Locker, callback func(Event)) (result Result, runErr error) {
	if req.Mode == "" {
		req.Mode = ModeNative
	}
	if req.JobID == "" {
		var err error
		req.JobID, err = NewJobID()
		if err != nil {
			return initialResult(req), err
		}
	}
	result = initialResult(req)
	if err := validateJobID(req.JobID); err != nil {
		return result, err
	}
	m.mu.Lock()
	if _, exists := m.jobs[req.JobID]; exists {
		m.mu.Unlock()
		return result, workspace.ErrBusy
	}
	if m.jobs == nil {
		m.jobs = make(map[string]*activeRun)
	}
	m.sequence++
	active := &activeRun{order: m.sequence, progress: make(map[int]*fitProgress)}
	m.jobs[req.JobID] = active
	m.mu.Unlock()
	var eventMu sync.Mutex
	emit := func(event Event) {
		event.JobID, event.Mode, event.Label = req.JobID, req.Mode, req.Label
		if event.Kind == "step" || event.Kind == "loss" {
			m.mu.Lock()
			if active.stopSignalled {
				m.mu.Unlock()
				return
			}
			if event.Kind == "step" {
				active.lastStep = event
			}
			if req.Mode == ModeFit {
				progress := active.progress[event.Task]
				if progress == nil {
					progress = &fitProgress{}
					active.progress[event.Task] = progress
				}
				if event.Loss != nil {
					progress.solver = append(progress.solver, *event.Loss)
				} else if event.Step != nil {
					if !req.Steps {
						progress.frames.observe(time.Now(), event.Step)
					}
					if weighted, ok := event.Step.Metadata["sse_w"].(float64); ok {
						point := workspace.LossPoint{Iter: event.Step.Iteration, SSEW: weighted, Sampled: !req.Steps}
						if unweighted, ok := event.Step.Metadata["sse_unw"].(float64); ok {
							point.SSEUnw = &unweighted
						}
						progress.sampled = append(progress.sampled, point)
					}
				}
			}
			m.mu.Unlock()
		} else if event.Kind == "log" && strings.Contains(event.Line, "Fitting is terminated by user") {
			m.mu.Lock()
			active.stopAcknowledged = true
			m.mu.Unlock()
		}
		if callback != nil {
			// Only lastStep needs the raw files. The callback gets the
			// parsed data and can queue it without keeping more source buffers.
			event.stepFiles = nil
			eventMu.Lock()
			defer eventMu.Unlock()
			callback(event)
		}
	}
	var staged stagedRun
	defer func() {
		m.mu.Lock()
		active.publishing = true
		m.mu.Unlock()
		result.LastStepPath = active.lastStep.StepPath
		result.StopAcknowledged = active.stopAcknowledged
		if errors.Is(runErr, errStoppedBeforeStart) {
			runErr = nil
		} else if active.stop && !active.processStarted && errors.Is(runErr, context.Canceled) {
			// Intentional stop or force-stop interrupted staging/lock-wait before any solver process started.
			runErr = nil
		}
		published := len(result.PublishedPaths) > 0
		if published && runErr != nil {
			emit(Event{Kind: "log", Stream: "runner", Line: "Results published but the workspace locks could not be released: " + runErr.Error()})
			runErr = nil
		}
		if active.stop && runErr != nil {
			var err error
			var acceptedFiles map[string][]byte
			if !active.force {
				acceptedFiles = active.lastStep.stepFiles
			}
			checkpointParent := result.Dir
			if staged.work != "" {
				checkpointParent = staged.work
			}
			result.CheckpointDir, result.LastStepPath, err = preserveCheckpoint(checkpointParent, active.lastStep.StepPath, active.checkpoint, acceptedFiles)
			if !active.force {
				if active.stopAcknowledged && active.lastStep.Step != nil {
					result.AcceptedStep = recoveredStep(active.lastStep, result.LastStepPath)
				}
				runErr = softStopFailure(runErr, result)
			}
			runErr = errors.Join(runErr, err)
		}
		if staged.work != "" && result.CheckpointDir == "" {
			cleanupErr := os.RemoveAll(staged.work)
			if len(staged.manifests) == 0 {
				cleanupErr = errors.Join(cleanupErr, os.Remove(filepath.Dir(staged.work)))
			}
			if cleanupErr != nil {
				if published {
					emit(Event{Kind: "log", Stream: "runner", Line: "Could not remove the solver work directory: " + cleanupErr.Error()})
				} else {
					runErr = errors.Join(runErr, cleanupErr)
				}
			}
		}
		if runErr != nil {
			result.Error = runErr.Error()
		}
		switch {
		case active.force:
			result.Status = "terminated"
		case active.stop && runErr == nil:
			result.Status = "stopped"
		case runErr == nil:
			result.Status = "complete"
		}
		if !staged.manifestFinalized && len(staged.manifests) > 0 {
			if err := workspace.SaveRunManifests(staged.manifests, result.Status, result.ExitCode, time.Now()); err != nil {
				emit(Event{Kind: "log", Stream: "runner", Line: "Could not cache the run manifest: " + err.Error()})
			}
		}
		m.mu.Lock()
		delete(m.jobs, req.JobID)
		m.mu.Unlock()
		emit(Event{Kind: "finished", Result: &result})
	}()
	if req.Mode != ModeCalc && req.Mode != ModeFit && req.Mode != ModeNative {
		return result, fmt.Errorf("unknown run mode %q", req.Mode)
	}
	dir, namPath, err := workspacePath(req.Dir, req.NamPath)
	if err != nil {
		return result, err
	}
	result.Dir = dir
	unlockActivity, err := workspace.LockSolverActivity(dir, req.Mode == ModeNative)
	if err != nil {
		return result, err
	}
	defer func() { runErr = errors.Join(runErr, unlockActivity()) }()
	if req.Mode != ModeNative {
		err := m.runStaged(ctx, active, req, dir, namPath, publicationGate, &staged, &result, emit)
		return result, err
	}
	result.ExitCode, err = m.runNativeWorkspace(ctx, active, req, dir, namPath, emit)
	return result, err
}

func (m *Manager) runNativeWorkspace(ctx context.Context, active *activeRun, req Request, dir, namPath string,
	emit func(Event)) (code int, runErr error) {
	unlock, err := workspace.Lock(dir)
	if err != nil {
		return -1, err
	}
	defer func() { runErr = errors.Join(runErr, unlock()) }()
	if err := workspace.RecoverSolverNam(dir); err != nil {
		return -1, err
	}
	nam, err := odfr.ReadNam(namPath)
	if err != nil {
		return -1, err
	}
	if err := validateInputs(dir, nam); err != nil {
		return -1, err
	}
	command, err := buildCommand(req)
	if err != nil {
		return -1, err
	}
	tempDir, err := os.MkdirTemp(dir, ".odfr-run-")
	if err != nil {
		return -1, err
	}
	preserveStage := false
	defer func() {
		if !preserveStage {
			runErr = errors.Join(runErr, os.RemoveAll(tempDir))
		}
		for i := 1; i <= 9; i++ {
			aux := filepath.Join(dir, fmt.Sprintf("G%d%s", i, filepath.Base(tempDir)))
			runErr = errors.Join(runErr, os.RemoveAll(aux))
		}
	}()
	solverNam, err := workspace.BeginSolverNam(dir, tempDir)
	if err != nil {
		return -1, err
	}
	files := runFiles{dir: dir, path: tempDir, nam: solverNam}
	defer func() {
		if err := solverNam.Restore(); err != nil {
			preserveStage = true
			runErr = errors.Join(runErr, fmt.Errorf("restore namODFR.nam, recovery files are in %s: %w", tempDir, err))
		}
	}()
	emit(Event{Kind: "started", Command: command})
	return m.runNative(ctx, active, files, nam, command, req.Steps, emit)
}

func workspacePath(dir, nam string) (string, string, error) {
	if dir == "" {
		dir = "."
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		return "", "", err
	}
	info, err := os.Stat(dir)
	if err != nil {
		return "", "", err
	}
	if !info.IsDir() {
		if nam != "" || !strings.EqualFold(filepath.Ext(dir), ".nam") {
			return "", "", fmt.Errorf("%s is not a workspace directory", dir)
		}
		nam, dir = filepath.Base(dir), filepath.Dir(dir)
	}
	if nam == "" {
		nam = workspace.CanonicalNam
	}
	return dir, workspace.Resolve(dir, nam), nil
}

func buildCommand(req Request) ([]string, error) {
	if req.Ranks < 0 {
		return nil, errors.New("MPI ranks must be positive")
	}
	if req.Ranks > 0 {
		mpiexec, err := config.Resolve(req.MPIExec, "mpiexec")
		if err != nil {
			return nil, fmt.Errorf("MPI launcher unavailable. Install Microsoft MPI on Windows, configure mpiexec, or use Serial: %w", err)
		}
		configured := req.MPI
		if req.Bin != "" {
			configured = req.Bin
		}
		bin, err := config.Resolve(configured, "ODFR_mpi")
		if err != nil {
			return nil, err
		}
		return []string{mpiexec, "-n", strconv.Itoa(req.Ranks), bin}, nil
	}
	configured := req.Serial
	if req.Bin != "" {
		configured = req.Bin
	}
	bin, err := config.Resolve(configured, "ODFR_serial")
	if err != nil {
		return nil, err
	}
	return []string{bin}, nil
}

func spectraPerTask(nam *odfr.NamFile) []int {
	if nam == nil {
		return nil
	}
	counts := make([]int, len(nam.Tasks))
	for i, task := range nam.Tasks {
		counts[i] = len(task.Spectra)
	}
	return counts
}

func (m *Manager) runPhase(ctx context.Context, active *activeRun, files runFiles, nam *odfr.NamFile, command []string,
	steps, watchLive bool, emit func(Event)) (int, error) {
	if stopped, _ := m.stopped(active); stopped {
		return 0, errStoppedBeforeStart
	}
	if err := ctx.Err(); err != nil {
		return -1, err
	}
	if err := files.writeNam(nam); err != nil {
		return -1, err
	}
	return m.execute(ctx, active, files.path, command, steps, watchLive, spectraPerTask(nam), emit)
}

func cmdFor(dir string, command []string, steps bool) *exec.Cmd {
	cmd := exec.Command(command[0], command[1:]...)
	cmd.Dir = dir
	cmd.Env = append(cmd.Environ(), "GFORTRAN_UNBUFFERED_ALL=1")
	if steps {
		cmd.Env = append(cmd.Env, "ODFR_OPTIMIZATION_STEPS=1")
	} else {
		cmd.Env = append(cmd.Env, "ODFR_OPTIMIZATION_STEPS=0")
	}
	return cmd
}

func (m *Manager) execute(ctx context.Context, active *activeRun, dir string, command []string, steps, watchLive bool, taskSpectra []int, emit func(Event)) (int, error) {
	if err := ctx.Err(); err != nil {
		return -1, err
	}
	cmd := cmdFor(dir, command, steps)
	cmd.WaitDelay = 3 * time.Second
	var watcher *stepWatcher
	lossParser := solverLossParser{taskSpectra: taskSpectra}
	if watchLive || steps {
		watcher = newStepWatcher(dir, steps, taskSpectra, emit)
	}
	cmd.Stdout = &lineWriter{line: func(line string) {
		if watcher != nil {
			watcher.logLine(line)
		}
		if watchLive {
			if task, point := lossParser.line(line); point != nil {
				emit(Event{Kind: "loss", Task: task, Loss: point})
			}
		}
		emit(Event{Kind: "log", Stream: "stdout", Line: line})
	}}
	cmd.Stderr = &lineWriter{line: func(line string) {
		emit(Event{Kind: "log", Stream: "stderr", Line: line})
	}}
	temp := filepath.Join(dir, "temp 1.par")
	previousTemp, _ := os.Stat(temp)
	before := checkpointFiles(dir)
	m.mu.Lock()
	if active.stop {
		m.mu.Unlock()
		return 0, errStoppedBeforeStart
	}
	tree, err := startProcess(cmd)
	if err != nil {
		m.mu.Unlock()
		return -1, err
	}
	active.process = tree
	active.processStarted = true
	m.mu.Unlock()

	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	ticker := time.NewTicker(120 * time.Millisecond)
	defer ticker.Stop()
	var stopErrorReported bool
	var capturedCheckpoint bool
	cancel := ctx.Done()
	for {
		select {
		case err := <-done:
			m.mu.Lock()
			active.process = nil
			closeErr := tree.close()
			if active.stop && err != nil {
				for name, data := range readCheckpoint(dir, before) {
					if active.checkpoint == nil {
						active.checkpoint = make(map[string][]byte)
					}
					active.checkpoint[name] = data
				}
			}
			m.mu.Unlock()
			cmd.Stdout.(*lineWriter).flush()
			cmd.Stderr.(*lineWriter).flush()
			if watcher != nil {
				watcher.poll()
			}
			if err != nil && ctx.Err() != nil {
				err = errors.Join(ctx.Err(), err)
			}
			return cmd.ProcessState.ExitCode(), errors.Join(err, closeErr)
		case <-cancel:
			m.mu.Lock()
			err := stopRun(active, true)
			m.mu.Unlock()
			if err != nil {
				emit(Event{Kind: "log", Stream: "runner", Line: "Could not terminate the solver: " + err.Error()})
			}
			cancel = nil
		case <-ticker.C:
			if watcher != nil {
				watcher.poll()
			}
			stop, force := m.stopped(active)
			if stop && !force {
				info, err := os.Stat(temp)
				if err != nil || (previousTemp != nil && info.ModTime().Equal(previousTemp.ModTime())) {
					continue
				}
				if !capturedCheckpoint {
					checkpoint := readCheckpoint(dir, before)
					m.mu.Lock()
					active.checkpoint = checkpoint
					m.mu.Unlock()
					capturedCheckpoint = true
					if watcher != nil {
						watcher.poll()
					}
				}
				if err := signalStop(temp); err != nil {
					if !stopErrorReported {
						emit(Event{Kind: "log", Stream: "runner", Line: "Could not signal a soft stop: " + err.Error()})
						stopErrorReported = true
					}
				} else {
					// The solver can still write rows after acknowledging the
					// stop without evaluating the current optimizer point.
					m.mu.Lock()
					active.stopSignalled = true
					m.mu.Unlock()
				}
			}
		}
	}
}

type lineWriter struct {
	buffer []byte
	line   func(string)
}

func (writer *lineWriter) Write(data []byte) (int, error) {
	writer.buffer = append(writer.buffer, data...)
	for {
		index := bytes.IndexByte(writer.buffer, '\n')
		if index < 0 {
			break
		}
		writer.line(strings.TrimSuffix(decodeOutput(writer.buffer[:index]), "\r"))
		writer.buffer = writer.buffer[index+1:]
	}
	if len(writer.buffer) > 1024*1024 {
		writer.flush()
	}
	return len(data), nil
}

func (writer *lineWriter) flush() {
	if len(writer.buffer) != 0 {
		writer.line(strings.TrimSuffix(decodeOutput(writer.buffer), "\r"))
		writer.buffer = nil
	}
}
