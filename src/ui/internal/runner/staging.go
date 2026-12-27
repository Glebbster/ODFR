package runner

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type stagedRun struct {
	work              string
	manifests         []workspace.RunManifest
	manifestFinalized bool
}

type stagedPlan struct {
	files     runFiles
	command   []string
	original  *odfr.NamFile
	target    *workspace.RunTarget
	labeled   *odfr.NamFile
	inputs    *odfr.NamFile
	start     *odfr.NamFile
	execution *odfr.NamFile
	outputs   []publication
	keys      []string
}

func (m *Manager) runStaged(ctx context.Context, active *activeRun, req Request, dir, namPath string,
	gate sync.Locker, staged *stagedRun, result *Result, emit func(Event)) (runErr error) {
	lockKey := req.Label
	if initialSnap, err := workspace.Open(dir, namPath); err == nil && initialSnap.Nam != nil {
		if target, err := workspace.ResolveRunTarget(dir, initialSnap.Nam, req.Label); err == nil {
			lockKey = target.LockKey()
		}
	}
	unlockRun, err := workspace.LockRunTarget(dir, namPath, lockKey)
	if err != nil {
		return err
	}
	defer func() { runErr = errors.Join(runErr, unlockRun()) }()
	plan, unlockOutputs, err := prepareStaged(ctx, req, dir, namPath, lockKey, gate, staged)
	if unlockOutputs != nil {
		defer func() { runErr = errors.Join(runErr, unlockOutputs()) }()
	}
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	command := plan.command
	staged.manifests, err = workspace.CaptureRunManifests(staged.work, plan.inputs, req.JobID, plan.target.Label, req.Mode, req.Ranks,
		command[len(command)-1], time.Now())
	if err != nil {
		return err
	}
	if err := workspace.SaveRunManifests(staged.manifests, "running", -1, time.Time{}); err != nil {
		return err
	}
	first := plan.execution
	if plan.start != nil {
		first = plan.start
	}
	if err := plan.files.writeNam(first); err != nil {
		return err
	}
	emit(Event{Kind: "started", Command: command, SourceDir: staged.work, SourceNam: plan.inputs})
	if plan.start != nil {
		emit(Event{Kind: "log", Stream: "runner", Line: "Calculating starting spectra"})
		result.ExitCode, err = m.execute(ctx, active, staged.work, command, false, false, spectraPerTask(plan.start), emit)
		if err != nil {
			return err
		}
		if stop, _ := m.stopped(active); stop {
			return nil
		}
		emit(Event{Kind: "log", Stream: "runner", Line: "Starting fit"})
	}
	var cursor workspace.HistoryCursor
	var historyErr error
	if req.Mode == ModeFit {
		cursor, historyErr = workspace.ReadHistoryCursor(staged.work)
		result.ExitCode, err = m.runPhase(ctx, active, plan.files, plan.execution, command, req.Steps, true, emit)
	} else {
		result.ExitCode, err = m.execute(ctx, active, staged.work, command, req.Steps, false, spectraPerTask(plan.execution), emit)
	}
	if err != nil {
		return err
	}
	var history []byte
	if req.Mode == ModeFit {
		if historyErr == nil {
			history, historyErr = cursor.ReadAdded(staged.work)
		}
		if historyErr != nil {
			emit(Event{Kind: "log", Stream: "runner", Line: "Could not read the new history for diagnostics: " + historyErr.Error()})
		}
	}
	return m.publishStaged(ctx, active, req, plan, gate, staged, result, history, emit)
}

func prepareStaged(ctx context.Context, req Request, dir, namPath, lockedKey string, gate sync.Locker, staged *stagedRun) (plan stagedPlan, unlockOutputs func() error, err error) {
	unlockDir, err := lockStagedWorkspace(ctx, dir, gate)
	if err != nil {
		return plan, nil, err
	}
	defer func() { err = errors.Join(err, unlockDir()) }()

	snapshot, err := workspace.Open(dir, namPath)
	if err != nil {
		return plan, nil, err
	}
	plan.original = snapshot.Nam
	labelErr := workspace.ValidateLabel(req.Label)
	inputNam := plan.original
	if labelErr == nil {
		plan.target, err = workspace.ResolveRunTarget(dir, plan.original, req.Label)
		if err != nil {
			return plan, nil, err
		}
		if plan.target.LockKey() != lockedKey {
			return plan, nil, fmt.Errorf("run target %q changed while preparing the calculation", req.Label)
		}
		plan.labeled = plan.target.Effective
		inputNam = plan.labeled
		if req.ExpectedRevision != "" {
			currentRev, err := workspace.ComputeTargetRevision(dir, plan.original, plan.target)
			if err != nil {
				return plan, nil, err
			}
			if currentRev != req.ExpectedRevision {
				return plan, nil, ErrRevisionConflict
			}
		}
	}
	if err := validateInputs(dir, inputNam); err != nil {
		return plan, nil, err
	}
	cache, err := config.CacheDir()
	if err != nil {
		return plan, nil, err
	}
	root := filepath.Join(cache, "runs")
	if err := os.MkdirAll(root, 0o700); err != nil {
		return plan, nil, err
	}
	jobDir := filepath.Join(root, req.JobID)
	if err := os.Mkdir(jobDir, 0o700); err != nil {
		return plan, nil, err
	}
	work := filepath.Join(jobDir, "work")
	if err := os.Mkdir(work, 0o700); err != nil {
		return plan, nil, errors.Join(err, os.Remove(jobDir))
	}
	staged.work = work
	plan.files = runFiles{dir: dir, path: work}
	plan.inputs, err = plan.files.snapshotInputs(inputNam)
	if err != nil {
		return plan, nil, err
	}
	if err := validateExperimentalFieldOrder(work, plan.inputs, inputNam); err != nil {
		return plan, nil, err
	}
	if labelErr != nil {
		return plan, nil, &ValidationError{Kind: ValidationInvalidLabel, Label: req.Label, message: labelErr.Error()}
	}
	plan.command, err = buildCommand(req)
	if err != nil {
		return plan, nil, err
	}
	if req.Mode == ModeFit {
		if err := validateFitModes(work, plan.inputs, plan.labeled); err != nil {
			return plan, nil, err
		}
		if err := validateFitOutputs(plan.labeled); err != nil {
			return plan, nil, err
		}
		plan.start, plan.outputs, err = plan.files.guiNam(plan.original, plan.target, plan.inputs, true, true)
		if err != nil {
			return plan, nil, err
		}
	}
	var outputs []publication
	plan.execution, outputs, err = plan.files.guiNam(plan.original, plan.target, plan.inputs, req.Mode == ModeCalc, false)
	if err != nil {
		return plan, nil, err
	}
	plan.outputs = append(plan.outputs, outputs...)
	plan.keys, err = outputKeys(dir, plan.original, plan.target, plan.outputs)
	if err != nil {
		return plan, nil, err
	}
	unlockOutputs, err = workspace.LockOutputTargets(plan.keys)
	return plan, unlockOutputs, err
}

func (m *Manager) publishStaged(ctx context.Context, active *activeRun, req Request, plan stagedPlan, gate sync.Locker,
	staged *stagedRun, result *Result, history []byte, emit func(Event)) (publishErr error) {
	var manifestErr, fitErr error
	defer func() {
		if manifestErr != nil {
			emit(Event{Kind: "log", Stream: "runner", Line: "Could not cache the run manifest: " + manifestErr.Error()})
		}
		if fitErr != nil {
			emit(Event{Kind: "log", Stream: "runner", Line: "Could not cache fit diagnostics: " + fitErr.Error()})
		}
	}()
	unlock, err := lockStagedWorkspace(ctx, plan.files.dir, gate)
	if err != nil {
		return err
	}
	defer func() { publishErr = errors.Join(publishErr, unlock()) }()

	if err := ctx.Err(); err != nil {
		return err
	}
	m.mu.Lock()
	stop := active.stop
	if active.force || (stop && req.Mode != ModeFit) {
		m.mu.Unlock()
		return nil
	}
	active.publishing = true
	losses := fitLosses(active.progress)
	frames := fitLiveFrames(active.progress)
	m.mu.Unlock()
	if err := plan.verifyPublication(); err != nil {
		return err
	}
	result.PublishedPaths, result.PublishedFingerprints, err = publishWithFingerprints(plan.outputs, req.Mode)
	if err != nil {
		return err
	}
	published := *result
	emit(Event{Kind: "published", Result: &published})
	status := "complete"
	if stop {
		status = "stopped"
	}
	manifestErr = workspace.SaveRunManifests(staged.manifests, status, result.ExitCode, time.Now())
	if manifestErr == nil {
		staged.manifestFinalized = true
		manifestErr = workspace.IndexRunManifests(plan.files.dir, plan.original, plan.labeled, staged.manifests, result.PublishedFingerprints)
	}
	if req.Mode == ModeFit {
		fitErr = workspace.StorePublishedFitMetadata(plan.files.dir, plan.original, plan.labeled, plan.execution, plan.target.Label,
			history, losses, frames, result.PublishedFingerprints)
	}
	return nil
}

// Editors take the local gate before the directory lease. An external
// launcher can hold that lease without the gate, so release the gate between
// attempts to keep other local workspaces available while waiting.
func lockStagedWorkspace(ctx context.Context, dir string, gate sync.Locker) (func() error, error) {
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	// Try once even during cancellation so an immediately available workspace
	// can still report invalid inputs. Both callers check ctx before execution.
	for {
		if gate != nil {
			gate.Lock()
		}
		unlock, err := workspace.Lock(dir)
		if err == nil {
			if gate == nil {
				return unlock, nil
			}
			return func() error {
				defer gate.Unlock()
				return unlock()
			}, nil
		}
		if gate != nil {
			gate.Unlock()
		}
		if !errors.Is(err, workspace.ErrBusy) {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-ticker.C:
		}
	}
}

// Editors can modify the workspace during solver execution. Keep the
// reserved destinations, and ensure publication cannot replace a file
// subsequently selected as an input in either the selected or default deck.
func (plan stagedPlan) verifyPublication() error {
	dir := plan.files.dir
	keys, err := outputKeys(dir, plan.original, plan.target, plan.outputs)
	if err != nil {
		return err
	}
	if !slices.Equal(keys, plan.keys) {
		return errors.New("publication destinations changed while the solver was running")
	}
	selected, err := workspace.Open(dir, plan.original.Path)
	if err != nil {
		return fmt.Errorf("verify current NAM inputs: %w", err)
	}
	var currentTarget *workspace.RunTarget
	if plan.target != nil && plan.target.Label != "" {
		currentTarget, err = workspace.ResolveRunTarget(dir, selected.Nam, plan.target.Label)
		if err != nil {
			return fmt.Errorf("verify modeling target: %w", err)
		}
		if currentTarget.Managed != plan.target.Managed || currentTarget.ModelID != plan.target.ModelID {
			return errors.New("managed modeling changed while the solver was running")
		}
	}
	if _, err := outputKeys(dir, selected.Nam, currentTarget, plan.outputs); err != nil {
		return err
	}
	canonical := filepath.Join(dir, workspace.CanonicalNam)
	selectedKey, err := workspace.CanonicalPath(plan.original.Path)
	if err != nil {
		return err
	}
	canonicalKey, err := workspace.CanonicalPath(canonical)
	if err != nil {
		return err
	}
	if selectedKey == canonicalKey {
		return nil
	}
	current, err := workspace.Open(dir, canonical)
	if errors.Is(err, os.ErrNotExist) {
		return nil // An alternate deck can be the sole NAM in the workspace.
	}
	if err != nil {
		return fmt.Errorf("verify canonical NAM inputs: %w", err)
	}
	_, err = outputKeys(dir, current.Nam, nil, plan.outputs)
	return err
}

// snapshotInputs copies the exact original bytes before either solver phase
// runs. Generated calc PAR files can then change Kcontrol without changing the
// snapshot used for the fit, manifest, or live residuals.
func (files runFiles) snapshotInputs(nam *odfr.NamFile) (*odfr.NamFile, error) {
	inputs, err := workspace.ApplyLabel(nam, "")
	if err != nil {
		return nil, err
	}
	inputs.Path = files.stage(workspace.CanonicalNam)
	aliased := make(map[string]string)
	stage := func(source, alias string, optional bool) (string, error) {
		if source == "" && optional {
			return alias, nil
		}
		path := workspace.Resolve(files.dir, source)
		key, err := workspace.CanonicalPath(path)
		if err != nil {
			return "", err
		}
		key += "\x00" + filepath.Ext(alias)
		if previous, ok := aliased[key]; ok {
			return previous, nil
		}
		if err := copyStableInput(path, files.stage(alias)); err != nil {
			if optional && errors.Is(err, os.ErrNotExist) {
				return alias, nil
			}
			return "", err
		}
		aliased[key] = alias
		return alias, nil
	}
	for i := range inputs.Tasks {
		task := &inputs.Tasks[i]
		odfRequired := false
		for _, spec := range task.Spectra {
			odfRequired = odfRequired || spec.OdfType >= 2
		}
		task.OdfIn, err = stage(task.OdfIn, fmt.Sprintf("o%d.par", i+1), !odfRequired)
		if err != nil {
			return nil, err
		}
		for j := range task.Spectra {
			spec := &task.Spectra[j]
			stem := fmt.Sprintf("i%d-%d", i+1, j+1)
			spec.ParIn, err = stage(spec.ParIn, stem+".par", false)
			if err != nil {
				return nil, err
			}
			spec.SpecIn, err = stage(spec.SpecIn, stem+".esr", false)
			if err != nil {
				return nil, err
			}
		}
	}
	for _, name := range []string{"weight", "weight.dat"} {
		// Copy both under their exact names even when they refer to one file.
		err := copyStableInput(workspace.Resolve(files.dir, name), files.stage(name))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
	}
	return inputs, nil
}

func copyStableInput(source, target string) error {
	before, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !before.Mode().IsRegular() {
		return fmt.Errorf("solver input %s is not a regular file", source)
	}
	if err := copyAtomic(source, target); err != nil {
		return err
	}
	after, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !os.SameFile(before, after) || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) {
		return fmt.Errorf("solver input %s changed while preparing the run", source)
	}
	return nil
}

func countResultPaths(dir string, nam *odfr.NamFile, managed bool, counts map[string]int) error {
	add := func(path string) error {
		if strings.TrimSpace(path) == "" {
			return nil
		}
		key, err := workspace.CanonicalPath(workspace.Resolve(dir, path))
		if err != nil {
			return err
		}
		counts[key]++
		return nil
	}
	for _, task := range nam.Tasks {
		if strings.TrimSpace(task.OdfOut) != "" {
			if err := add(task.OdfOut); err != nil {
				return err
			}
			for _, aux := range auxiliaryOutputs("", dir, "", task.OdfOut, managed) {
				if err := add(aux.to); err != nil {
					return err
				}
			}
		}
		for _, spec := range task.Spectra {
			if err := add(spec.ParOut); err != nil {
				return err
			}
			if err := add(spec.SpecOut); err != nil {
				return err
			}
		}
	}
	return nil
}

func outputKeys(dir string, nam *odfr.NamFile, target *workspace.RunTarget, outputs []publication) ([]string, error) {
	protected := []string{workspace.CanonicalNam, nam.Path, "temp 1.par", "history", "weight", "weight.dat"}
	for _, task := range nam.Tasks {
		protected = append(protected, task.OdfIn)
		for _, spec := range task.Spectra {
			protected = append(protected, spec.ParIn, spec.SpecIn)
		}
	}
	if target != nil && target.Managed && target.Effective != nil {
		if target.DescriptorPath != "" {
			protected = append(protected, target.DescriptorPath)
		}
		for _, task := range target.Effective.Tasks {
			protected = append(protected, task.OdfIn)
			for _, spec := range task.Spectra {
				protected = append(protected, spec.ParIn, spec.SpecIn)
			}
		}
	}
	// Check declarations independently of the filtered write plan. A preview
	// can never replace a declared result, and a new result must have a
	// single owner even if the other task already has a partial result.
	results := make(map[string]int)
	if slices.ContainsFunc(outputs, func(p publication) bool { return p.preview }) {
		if err := countResultPaths(dir, nam, false, results); err != nil {
			return nil, err
		}
		if target != nil && target.Effective != nil && target.Label != "" {
			if err := countResultPaths(dir, target.Effective, target.Managed, results); err != nil {
				return nil, err
			}
		}
	}
	occupied := make(map[string]bool)
	for _, path := range protected {
		if strings.TrimSpace(path) == "" {
			continue
		}
		key, err := workspace.CanonicalPath(workspace.Resolve(dir, path))
		if err != nil {
			return nil, err
		}
		occupied[key] = true
	}
	keys := make([]string, 0, len(outputs))
	for _, output := range outputs {
		key, err := workspace.CanonicalPath(output.to)
		if err != nil {
			return nil, err
		}
		if occupied[key] || results[key] > 1 || (output.preview && results[key] != 0) {
			return nil, fmt.Errorf("output %s overlaps an input or another output", output.to)
		}
		occupied[key] = true
		keys = append(keys, key)
	}
	return keys, nil
}
