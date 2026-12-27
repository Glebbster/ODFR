package runner

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"odfr-ui/internal/odfr"
)

var tempDatPattern = regexp.MustCompile(`^temp ?[0-9]{1,2}\.dat$`)

type tempStamp struct {
	exists  bool
	modTime time.Time
	size    int64
	hash    [32]byte
}

type stepWatcher struct {
	workdir        string
	stepsDir       string
	useSteps       bool
	taskSpectra    []int
	emit           func(Event)
	mu             sync.Mutex
	task           int
	initial        map[string]bool
	current        map[string]int
	reported       map[string]bool
	baseline       map[string]tempStamp
	hasEmittedTask bool
	seenLossHeader bool
	skipContribs   int
	stdoutIter     int
	lastTempIter   int
}

func tempDatName(spectrum int) string {
	return fmt.Sprintf("temp%2d.dat", spectrum)
}

func snapshotTempDat(workdir string) map[string]tempStamp {
	stamps := make(map[string]tempStamp)
	entries, err := os.ReadDir(workdir)
	if err != nil {
		return stamps
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !tempDatPattern.MatchString(name) {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(workdir, name))
		if err != nil {
			continue
		}
		stamps[name] = tempStamp{
			exists:  true,
			modTime: info.ModTime(),
			size:    info.Size(),
			hash:    sha256.Sum256(data),
		}
	}
	return stamps
}

func newStepWatcher(workdir string, useSteps bool, taskSpectra []int, emit func(Event)) *stepWatcher {
	stepsDir := filepath.Join(workdir, "optimization_steps")
	watcher := &stepWatcher{
		workdir:      workdir,
		stepsDir:     stepsDir,
		useSteps:     useSteps,
		taskSpectra:  append([]int(nil), taskSpectra...),
		emit:         emit,
		initial:      map[string]bool{},
		current:      map[string]int{},
		reported:     map[string]bool{},
		baseline:     map[string]tempStamp{},
		stdoutIter:   -1,
		lastTempIter: -1,
	}
	if useSteps {
		entries, _ := os.ReadDir(stepsDir)
		for _, entry := range entries {
			watcher.initial[entry.Name()] = true
		}
	} else {
		watcher.baseline = snapshotTempDat(workdir)
	}
	return watcher
}

func (watcher *stepWatcher) expectedSpectraLocked() int {
	if watcher.task > 0 && watcher.task <= len(watcher.taskSpectra) && watcher.taskSpectra[watcher.task-1] > 0 {
		return watcher.taskSpectra[watcher.task-1]
	}
	return 1
}

func (watcher *stepWatcher) logLine(line string) {
	line = strings.TrimSpace(line)
	watcher.mu.Lock()
	defer watcher.mu.Unlock()
	if remainder, ok := strings.CutPrefix(line, "Simulation "); ok {
		task, err := strconv.Atoi(strings.TrimSpace(strings.TrimSuffix(remainder, ":")))
		if err == nil && task > 0 && task != watcher.task {
			watcher.task = task
			watcher.hasEmittedTask = false
			watcher.seenLossHeader = false
			watcher.skipContribs = 0
			watcher.stdoutIter = -1
			watcher.lastTempIter = -1
		}
	}
	if watcher.useSteps {
		if remainder, ok := strings.CutPrefix(line, "Optimization steps: "); ok {
			name := filepath.Base(strings.TrimSpace(remainder))
			if watcher.task > 0 && !watcher.initial[name] && strings.HasPrefix(name, "fit_") {
				watcher.current[name] = watcher.task
			}
		}
		return
	}
	if strings.HasPrefix(line, "it ") && strings.Contains(line, "LOSS_W") {
		watcher.seenLossHeader = true
		watcher.skipContribs = 0
		return
	}
	if strings.HasPrefix(line, "Spectrum SSE contributions:") {
		watcher.skipContribs = watcher.expectedSpectraLocked()
		return
	}
	fields := strings.Fields(line)
	if watcher.skipContribs > 0 {
		if len(fields) == 3 {
			watcher.skipContribs--
		}
		return
	}
	if watcher.seenLossHeader && len(fields) == 3 {
		iter, err1 := strconv.Atoi(fields[0])
		_, err2 := strconv.ParseFloat(fields[1], 64)
		_, err3 := strconv.ParseFloat(fields[2], 64)
		if err1 == nil && err2 == nil && err3 == nil && iter > watcher.stdoutIter {
			watcher.stdoutIter = iter
		}
	}
}

func (watcher *stepWatcher) poll() {
	if watcher.useSteps {
		watcher.pollOptimizationSteps()
		return
	}
	watcher.pollTempFiles()
}

func (watcher *stepWatcher) pollOptimizationSteps() {
	watcher.mu.Lock()
	dirs := make(map[string]int, len(watcher.current))
	for dir, task := range watcher.current {
		dirs[dir] = task
	}
	watcher.mu.Unlock()
	for dir, task := range dirs {
		path := filepath.Join(watcher.stepsDir, dir)
		entries, err := os.ReadDir(path)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !strings.HasPrefix(name, "step_") || !strings.HasSuffix(name, ".dat") {
				continue
			}
			file := filepath.Join(path, name)
			if watcher.reported[file] {
				continue
			}
			data, err := os.ReadFile(file)
			if err != nil {
				continue
			}
			frame, err := odfr.ParseOptimizationStep(file, data)
			if err != nil {
				continue
			}
			watcher.reported[file] = true
			watcher.emit(Event{Kind: "step", Task: task, StepPath: file, Step: frame, stepFiles: map[string][]byte{entry.Name(): data}})
		}
	}
}

func (watcher *stepWatcher) pollTempFiles() {
	watcher.mu.Lock()
	task := watcher.task
	if task <= 0 {
		watcher.mu.Unlock()
		return
	}
	nspc := watcher.expectedSpectraLocked()
	hasEmittedTask := watcher.hasEmittedTask
	baseline := make(map[string]tempStamp, nspc)
	for isp := 1; isp <= nspc; isp++ {
		name := tempDatName(isp)
		if stamp, ok := watcher.baseline[name]; ok {
			baseline[name] = stamp
		}
	}
	watcher.mu.Unlock()

	type candidate struct {
		name  string
		path  string
		stamp tempStamp
		data  []byte
	}
	candidates := make([]candidate, 0, nspc)
	anyContentChanged := false
	for isp := 1; isp <= nspc; isp++ {
		name := tempDatName(isp)
		path := filepath.Join(watcher.workdir, name)
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return
		}
		data, err := os.ReadFile(path)
		if err != nil || len(data) == 0 {
			return
		}
		stamp := tempStamp{
			exists:  true,
			modTime: info.ModTime(),
			size:    info.Size(),
			hash:    sha256.Sum256(data),
		}
		prev := baseline[name]
		fileFresh := !prev.exists || stamp.hash != prev.hash || !stamp.modTime.Equal(prev.modTime) || stamp.size != prev.size
		if !hasEmittedTask && !fileFresh {
			return
		}
		if !prev.exists || stamp.hash != prev.hash {
			anyContentChanged = true
		}
		candidates = append(candidates, candidate{name: name, path: path, stamp: stamp, data: data})
	}
	if hasEmittedTask && !anyContentChanged {
		return
	}

	spectra := make([]odfr.Spectrum, 0, nspc)
	var firstSSEW any
	var firstSSEUnw any
	for isp, item := range candidates {
		spec, err := odfr.ParseODFRDat(item.path, item.data)
		if err != nil {
			return
		}
		if len(spec.Hmod) == 0 || len(spec.Hmod) != len(spec.SmodTotal) {
			return
		}
		if points, ok := spec.Metadata["points"].(int); ok && points > 0 && len(spec.Hmod) < points {
			return
		}
		if spec.SpectrumIndex <= 0 {
			spec.SpectrumIndex = isp + 1
		}
		// lfunR calls SpecOUT(..., info=0) which writes "Does not complete" during live iterations.
		delete(spec.Metadata, "fit_status")
		delete(spec.Metadata, "solver_mode")
		if isp == 0 {
			firstSSEW = spec.Metadata["sse_w"]
			firstSSEUnw = spec.Metadata["sse_unw"]
		} else {
			if firstSSEW != nil && spec.Metadata["sse_w"] != firstSSEW {
				return
			}
			if firstSSEUnw != nil && spec.Metadata["sse_unw"] != firstSSEUnw {
				return
			}
		}
		spectra = append(spectra, *spec)
	}

	watcher.mu.Lock()
	if watcher.task != task {
		watcher.mu.Unlock()
		return
	}
	for _, item := range candidates {
		watcher.baseline[item.name] = item.stamp
	}
	watcher.hasEmittedTask = true
	iter := watcher.lastTempIter + 1
	if watcher.stdoutIter > iter {
		iter = watcher.stdoutIter
	}
	watcher.lastTempIter = iter
	watcher.mu.Unlock()

	frame := &odfr.OptimizationStep{
		Spectrum:    spectra[0],
		Index:       iter,
		Iteration:   iter,
		Evaluations: 0,
		Spectra:     spectra,
	}
	stepFiles := make(map[string][]byte, len(candidates))
	for _, item := range candidates {
		stepFiles[item.name] = item.data
	}
	watcher.emit(Event{
		Kind:      "step",
		Task:      task,
		StepPath:  candidates[0].path,
		Step:      frame,
		stepFiles: stepFiles,
	})
}
