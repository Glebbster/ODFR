package runner

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func TestRealSolverConcurrentStagedCalculations(t *testing.T) {
	dir, bin := realFixture(t, "py40")
	namPath := filepath.Join(dir, workspace.CanonicalNam)
	nam, err := odfr.ReadNam(namPath)
	if err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(dir, "alternate.nam")
	if err := os.WriteFile(alias, nam.Source, 0o600); err != nil {
		t.Fatal(err)
	}
	first := nam.Tasks[0].Spectra[0]
	par, err := odfr.ReadPar(workspace.Resolve(dir, first.ParIn))
	if err != nil {
		t.Fatal(err)
	}
	par.Kcontrol = 2
	parBytes, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(workspace.Resolve(dir, first.ParIn), parBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := copyAtomic(filepath.Join(dir, "weight"), filepath.Join(dir, "weight.dat")); err != nil {
		t.Fatal(err)
	}
	stable := func() {
		t.Helper()
		if err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			name := strings.ToLower(entry.Name())
			for _, prefix := range []string{"temp ", "fort.", ".odfr-run-", ".odfr-publish-", ".odfr5", "optimization_steps", "stop-checkpoint-"} {
				if strings.HasPrefix(name, prefix) {
					t.Errorf("solver or publication scratch in workspace: %s", path)
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	originalNam := stampRunFile(t, namPath)
	originalHistory := stampRunFile(t, filepath.Join(dir, "history"))
	assertSources := func() {
		t.Helper()
		if stampRunFile(t, namPath) != originalNam || stampRunFile(t, filepath.Join(dir, "history")) != originalHistory {
			t.Error("workspace NAM or history content/mtime changed")
		}
	}

	type outcome struct {
		result      Result
		err         error
		simulation  time.Time
		cpuReported time.Time
	}
	var manager Manager
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	started := make(chan Event, 2)
	done := make(chan outcome, 2)
	release := make(chan struct{})
	launch := func(label string) {
		go func() {
			var run outcome
			run.result, run.err = manager.Run(ctx, Request{Dir: dir, Bin: bin, Label: label, Mode: ModeCalc}, func(e Event) {
				switch e.Kind {
				case "started":
					started <- e
					select {
					case <-release:
					case <-ctx.Done():
					}
				case "log":
					switch line := strings.TrimSpace(e.Line); {
					case strings.HasPrefix(line, "Simulation"):
						run.simulation = time.Now()
					case strings.HasPrefix(line, "CPU time:"):
						run.cpuReported = time.Now()
					}
				}
			})
			done <- run
		}()
	}
	launch("a")
	launch("b")
	var stages []Event
	for len(stages) < 2 {
		select {
		case e := <-started:
			stages = append(stages, e)
		case run := <-done:
			t.Fatalf("solver job completed before both stages were ready: %+v, %v", run.result, run.err)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	cache, err := config.CacheDir()
	if err != nil {
		t.Fatal(err)
	}
	if stages[0].JobID == stages[1].JobID || !manager.Busy() {
		t.Fatal("parallel launches did not register independent jobs")
	}
	assertSources()
	stable()
	unlock, err := workspace.Lock(dir)
	if err != nil {
		t.Fatalf("a staging job retained the directory lease: %v", err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}
	var other Manager
	label := stages[0].Label
	if runtime.GOOS == "windows" {
		label = strings.ToUpper(label)
	}
	for _, path := range []string{namPath, alias} {
		_, err := other.Run(ctx, Request{Dir: dir, NamPath: path, Bin: bin, Label: label, Mode: ModeCalc}, nil)
		if !errors.Is(err, workspace.ErrBusy) {
			t.Fatalf("expected busy for occupied outputs using %s: %v", path, err)
		}
	}
	if _, err := other.Run(ctx, Request{Dir: dir, Bin: bin, Mode: ModeNative}, nil); !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("native launch should conflict with the shared staging guard: %v", err)
	}

	originalInputs := make(map[string][]byte)
	for _, name := range []string{first.ParIn, first.SpecIn, nam.Tasks[0].OdfIn, "weight", "weight.dat"} {
		path := workspace.Resolve(dir, name)
		originalInputs[path] = mustRead(t, path)
		if err := os.WriteFile(path, []byte("edited after staging\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for _, e := range stages {
		if e.SourceDir != filepath.Join(cache, "runs", e.JobID, "work") || e.SourceNam == nil {
			t.Fatalf("expected independent cache stage, got %+v", e)
		}
		stagedNam, err := odfr.ReadNam(filepath.Join(e.SourceDir, workspace.CanonicalNam))
		if err != nil {
			t.Fatal(err)
		}
		task := stagedNam.Tasks[0]
		spec := task.Spectra[0]
		for _, name := range []string{task.OdfIn, task.OdfOut, spec.ParIn, spec.ParOut, spec.SpecIn, spec.SpecOut} {
			if filepath.Base(name) != name || len(name) > 20 || strings.ContainsFunc(name, func(r rune) bool { return r > 127 }) {
				t.Errorf("solver path is not a short ASCII filename: %q", name)
			}
		}
		for file, original := range map[string]string{
			spec.ParIn: first.ParIn, spec.SpecIn: first.SpecIn, task.OdfIn: nam.Tasks[0].OdfIn, "weight": "weight", "weight.dat": "weight.dat",
		} {
			if !bytes.Equal(mustRead(t, filepath.Join(e.SourceDir, file)), originalInputs[workspace.Resolve(dir, original)]) {
				t.Errorf("%s changed after editing the workspace %s", file, original)
			}
		}
	}
	close(release)
	var runs []outcome
	for len(runs) < 2 {
		select {
		case run := <-done:
			if run.err != nil || run.result.Status != "complete" || run.result.ExitCode != 0 {
				t.Fatalf("isolated solver run failed: %+v, %v", run.result, run.err)
			}
			runs = append(runs, run)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	if runs[0].simulation.IsZero() || runs[1].simulation.IsZero() ||
		!runs[0].simulation.Before(runs[1].cpuReported) || !runs[1].simulation.Before(runs[0].cpuReported) {
		t.Fatal("the solver processes did not overlap between Simulation and CPU time messages")
	}
	if manager.Busy() {
		t.Fatal("manager still reports active jobs after both solvers exited")
	}
	assertSources()
	stable()
	for path, data := range originalInputs {
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for _, run := range runs {
		job := run.result
		snapshot, err := workspace.LoadRunResult(dir, nam, job.Label, 0)
		if err != nil || !snapshot.Summary.HasStart || !snapshot.Summary.HasFinish {
			t.Fatalf("cannot load published start and finish for %q: %+v, %v", job.Label, snapshot, err)
		}
		jobDir := filepath.Join(cache, "runs", job.JobID)
		if _, err := os.Stat(filepath.Join(jobDir, "work")); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("stage was not removed: %v", err)
		}
		var manifest workspace.RunManifest
		if err := json.Unmarshal(mustRead(t, filepath.Join(jobDir, "manifest.json")), &manifest); err != nil ||
			manifest.JobID != job.JobID || manifest.Status != "complete" || manifest.ExitCode != 0 {
			t.Fatalf("unexpected job manifest: %+v, %v", manifest, err)
		}
		for _, path := range job.PublishedPaths {
			if job.PublishedFingerprints[path] != sha256.Sum256(mustRead(t, path)) {
				t.Errorf("publication fingerprint differs from %s", path)
			}
		}
	}
}

func stampRunFile(t *testing.T, path string) struct {
	digest [32]byte
	mtime  int64
} {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return struct {
		digest [32]byte
		mtime  int64
	}{sha256.Sum256(mustRead(t, path)), info.ModTime().UnixNano()}
}

func TestRealSolverDoesNotPublishOverNewWorkspaceInput(t *testing.T) {
	for _, selected := range []string{workspace.CanonicalNam, "alternate.nam"} {
		t.Run(selected, func(t *testing.T) {
			dir, bin := realFixture(t, "py40")
			canonical := filepath.Join(dir, workspace.CanonicalNam)
			nam, err := odfr.ReadNam(canonical)
			if err != nil {
				t.Fatal(err)
			}
			if selected != workspace.CanonicalNam {
				if err := copyAtomic(canonical, filepath.Join(dir, selected)); err != nil {
					t.Fatal(err)
				}
			}
			spec := &nam.Tasks[0].Spectra[0]
			const label = "protected"
			labeled, err := workspace.ApplyLabel(nam, label)
			if err != nil {
				t.Fatal(err)
			}
			target := workspace.StartPath(*spec, labeled.Tasks[0].Spectra[0], label, false)
			experiment := mustRead(t, workspace.Resolve(dir, spec.SpecIn))
			spec.SpecIn = target
			updated, err := odfr.MarshalNam(nam)
			if err != nil {
				t.Fatal(err)
			}
			var manager Manager
			ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			result, err := manager.Run(ctx, Request{Dir: dir, NamPath: selected, Bin: bin, Label: label, Mode: ModeCalc}, func(e Event) {
				if e.Kind == "started" {
					if err := os.WriteFile(workspace.Resolve(dir, target), experiment, 0o600); err != nil {
						t.Error(err)
					}
					if err := os.WriteFile(canonical, updated, 0o600); err != nil {
						t.Error(err)
					}
				}
			})
			if err == nil || !strings.Contains(err.Error(), target+" overlaps an input") ||
				result.Status != "failed" || result.ExitCode != 0 || len(result.PublishedPaths) != 0 {
				t.Fatalf("publication did not protect the new input: %+v, %v", result, err)
			}
			if !bytes.Equal(mustRead(t, workspace.Resolve(dir, target)), experiment) ||
				!bytes.Equal(mustRead(t, canonical), updated) {
				t.Fatal("publication modified the new input or NAM")
			}
		})
	}
}

func TestRealSolverAlternateUnicodeCalc(t *testing.T) {
	dir, bin := realFixture(t, "smoke")
	canonical := filepath.Join(dir, workspace.CanonicalNam)
	originalNam := mustRead(t, canonical)
	nam, err := odfr.ReadNam(canonical)
	if err != nil {
		t.Fatal(err)
	}
	spectrum := &nam.Tasks[0].Spectra[0]
	originalParPath := filepath.Join(dir, spectrum.ParIn)
	par, err := odfr.ReadPar(originalParPath)
	if err != nil {
		t.Fatal(err)
	}
	par.Kcontrol = 3
	originalPar, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(originalParPath, originalPar, 0o644); err != nil {
		t.Fatal(err)
	}
	newESR := "вход 🧪.esr"
	if err := os.Rename(filepath.Join(dir, spectrum.SpecIn), filepath.Join(dir, newESR)); err != nil {
		t.Fatal(err)
	}
	spectrum.SpecIn = newESR
	raw, err := odfr.MarshalNam(nam)
	if err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(dir, "other.nam")
	if err := os.WriteFile(alias, raw, 0o644); err != nil {
		t.Fatal(err)
	}

	existingFinal := filepath.Join(dir, "углеродник_res.dat")
	const previousFinal = "existing fit output must remain untouched during single calc"
	if err := os.WriteFile(existingFinal, []byte(previousFinal), 0o644); err != nil {
		t.Fatal(err)
	}
	var manager Manager
	var lines []string
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	result, err := manager.Run(ctx, Request{Dir: dir, NamPath: "other.nam", Bin: bin, Label: "углеродник", Mode: ModeCalc}, func(event Event) {
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		}
	})
	if err != nil || result.Status != "complete" {
		t.Fatalf("run failed: %+v, %v\n%s", result, err, strings.Join(lines, "\n"))
	}
	if !bytes.Equal(mustRead(t, canonical), originalNam) || !bytes.Equal(mustRead(t, alias), raw) ||
		!bytes.Equal(mustRead(t, originalParPath), originalPar) {
		t.Fatal("run changed a source NAM or PAR")
	}
	if got := string(mustRead(t, existingFinal)); got != previousFinal {
		t.Fatalf("ModeCalc with Kcontrol=3 overwrote existing final output: %q", got)
	}
	startPath := filepath.Join(dir, "углеродник_start.dat")
	data, err := odfr.ReadODFRDat(startPath)
	if err != nil || len(data.Components) != 2 || data.Metadata["sse_w"] == nil {
		t.Fatalf("read solver start result: %+v, %v", data, err)
	}
	if first := bytes.SplitN(mustRead(t, startPath), []byte{'\n'}, 2)[0]; !bytes.Contains(first, []byte(newESR)) ||
		bytes.Contains(first, []byte(".odfr-run")) {
		t.Fatalf("solver result header has stale paths: %s", first)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.Contains(entry.Name(), ".odfr-run-") || strings.HasPrefix(entry.Name(), ".odfr-publish-") {
			t.Errorf("left temporary file %s", entry.Name())
		}
	}
}

func TestRealSolverFitSoftStop(t *testing.T) {
	dir, bin := realFixture(t, "hgo")
	const label = "мягкая остановка"
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	labeled, err := workspace.ApplyLabel(nam, label)
	if err != nil {
		t.Fatal(err)
	}
	input := nam.Tasks[0].Spectra[0]
	output := labeled.Tasks[0].Spectra[0]
	startPath := filepath.Join(dir, workspace.StartPath(input, output, label, false))
	finalPath := filepath.Join(dir, output.SpecOut)
	inputs := map[string][]byte{
		workspace.CanonicalNam: nam.Source,
		input.ParIn:            mustRead(t, filepath.Join(dir, input.ParIn)),
		nam.Tasks[0].OdfIn:     mustRead(t, filepath.Join(dir, nam.Tasks[0].OdfIn)),
	}
	assertUnchanged := func(files map[string][]byte) {
		t.Helper()
		for path, before := range files {
			if !bytes.Equal(mustRead(t, filepath.Join(dir, path)), before) {
				t.Errorf("unexpected change to %s", path)
			}
		}
	}
	readSpectrum := func(path string) *odfr.Spectrum {
		t.Helper()
		data, err := odfr.ReadODFRDat(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		if len(data.Components) != 3 || len(data.Hmod) == 0 || len(data.Hmod) != len(data.SmodTotal) {
			t.Fatalf("incomplete spectrum in %s: %d fields, %d model points, %d components",
				path, len(data.Hmod), len(data.SmodTotal), len(data.Components))
		}
		if points, ok := data.Metadata["points"].(int); ok && len(data.Hmod) < points {
			t.Fatalf("incomplete spectrum in %s: %d of %d model points", path, len(data.Hmod), points)
		}
		return data
	}

	var manager Manager
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	fit := Request{Dir: dir, Bin: bin, Label: label, Mode: ModeFit}
	if result, err := manager.Run(ctx, fit, nil); err != nil || result.Status != "complete" || result.ExitCode != 0 {
		t.Fatalf("seed a previous successful result: %+v, %v", result, err)
	}
	sidecar, err := filepath.Glob(filepath.Join(os.Getenv("ODFR_UI_CACHE"), "ODFR5-UI", "runs", "*.live.json.gz"))
	if err != nil || len(sidecar) != 1 {
		t.Fatalf("expected the previous successful fit archive: %v, %v", sidecar, err)
	}
	previousArchive := mustRead(t, sidecar[0])
	readSpectrum(finalPath)
	previousFinal := map[string][]byte{
		output.SpecOut:          mustRead(t, finalPath),
		output.ParOut:           mustRead(t, filepath.Join(dir, output.ParOut)),
		labeled.Tasks[0].OdfOut: mustRead(t, filepath.Join(dir, labeled.Tasks[0].OdfOut)),
	}
	previousStart := mustRead(t, startPath)
	var accepted Event
	var lines []string
	result, err := manager.Run(ctx, fit, func(event Event) {
		switch event.Kind {
		case "log":
			lines = append(lines, event.Line)
		case "step":
			if accepted.Step == nil {
				if err := manager.Stop(false); err != nil {
					t.Error(err)
				}
			}
			accepted = event
		}
	})
	assertUnchanged(inputs)
	log := strings.Join(lines, "\n")
	if _, err := os.Stat(filepath.Join(dir, "optimization_steps")); !os.IsNotExist(err) {
		t.Fatalf("default fit must not create optimization_steps directory: %v", err)
	}
	if accepted.Step == nil || !result.StopAcknowledged {
		t.Fatalf("solver did not acknowledge a soft stop after a live frame: %+v, %v\n%s", result, err, log)
	}
	var checkpointPath string
	var checkpointData []byte
	if err != nil {
		var exitError *exec.ExitError
		if ctx.Err() != nil || result.Status != "failed" || result.ExitCode == 0 ||
			!errors.As(err, &exitError) || exitError.ExitCode() != result.ExitCode || !strings.Contains(log, "SIGSEGV") {
			t.Fatalf("unexpected failure during soft stop: %+v, %v\n%s", result, err, log)
		}
		wantPath := filepath.Join(result.CheckpointDir, "accepted", filepath.Base(accepted.StepPath))
		if result.LastStepPath != wantPath || result.CheckpointDir == "" ||
			!strings.Contains(result.Error, fmt.Sprintf("acknowledged the stop and failed before writing final results (exit code %d)", result.ExitCode)) ||
			!strings.Contains(result.Error, result.LastStepPath) || !strings.Contains(result.Error, result.CheckpointDir) {
			t.Fatalf("incomplete crash recovery diagnostics: %+v", result)
		}
		if recovered := result.AcceptedStep; recovered == nil || recovered.StepPath != wantPath || recovered.Step.Path != wantPath ||
			recovered.Task != accepted.Task || recovered.Step.Iteration != accepted.Step.Iteration ||
			!slices.Equal(recovered.Step.SmodTotal, accepted.Step.SmodTotal) {
			t.Fatal("finished event does not refer to the accepted frame")
		}
		checkpointPath = result.LastStepPath
		data := readSpectrum(checkpointPath)
		if !slices.Equal(data.Hmod, accepted.Step.Hmod) || !slices.Equal(data.SmodTotal, accepted.Step.SmodTotal) {
			t.Errorf("recovery spectrum %s differs from the last accepted live frame", checkpointPath)
		}
		rawPath := filepath.Join(result.CheckpointDir, filepath.Base(accepted.StepPath))
		if !bytes.Equal(mustRead(t, rawPath), mustRead(t, accepted.StepPath)) {
			t.Error("raw checkpoint did not preserve the solver file at exit")
		}
		checkpointData = mustRead(t, checkpointPath)
		assertUnchanged(previousFinal)
		if !bytes.Equal(mustRead(t, startPath), previousStart) {
			t.Error("the failed fit replaced the previously published start")
		}
		if !bytes.Equal(mustRead(t, sidecar[0]), previousArchive) {
			t.Error("the failed fit replaced the previous live archive")
		}
		t.Logf("Fortran acknowledged the stop and crashed in final reporting; recovery verified: %s", result.Error)
	} else {
		if result.Status != "stopped" || result.ExitCode != 0 {
			t.Fatalf("unexpected successful exit from a requested soft stop: %+v\n%s", result, log)
		}
		readSpectrum(startPath)
		readSpectrum(finalPath)
		frames := workspace.LoadLiveFrames(dir, nam, labeled.Tasks[0], label, 0, 0)
		if len(frames) == 0 || !slices.Equal(frames[len(frames)-1].Hmod, accepted.Step.Hmod) ||
			!slices.Equal(frames[len(frames)-1].SmodTotal, accepted.Step.SmodTotal) {
			t.Error("the stopped fit did not archive its last accepted frame")
		}
		for path := range previousFinal {
			previousFinal[path] = mustRead(t, filepath.Join(dir, path))
		}
	}

	// An identical calculation can produce identical bytes. Backdate the existing
	// start so this assertion verifies that ModeCalc has actually republished it.
	oldTime := time.Now().Add(-time.Hour)
	if err := os.Chtimes(startPath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	calc := fit
	calc.Mode = ModeCalc
	if result, err := manager.Run(ctx, calc, nil); err != nil || result.Status != "complete" || result.ExitCode != 0 {
		t.Fatalf("run ModeCalc after soft stop: %+v, %v", result, err)
	}
	readSpectrum(startPath)
	if info, err := os.Stat(startPath); err != nil || info.ModTime().Before(oldTime.Add(30*time.Minute)) {
		t.Fatalf("ModeCalc did not publish a fresh start: %v, %v", info, err)
	}
	assertUnchanged(inputs)
	assertUnchanged(previousFinal)
	if checkpointPath != "" && !bytes.Equal(mustRead(t, checkpointPath), checkpointData) {
		t.Error("ModeCalc changed the preserved stop checkpoint")
	}
}

func TestRealSolverFitPublishesStartAndFinish(t *testing.T) {
	dir, bin := realFixture(t, "hgo")
	var manager Manager
	var lines []string
	var frames int
	var latest *odfr.OptimizationStep
	var capturedLoss []workspace.LossPoint
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	result, err := manager.Run(ctx, Request{Dir: dir, Bin: bin, Label: "it1", Mode: ModeFit}, func(event Event) {
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		} else if event.Kind == "step" {
			frames++
			latest = event.Step
		} else if event.Kind == "loss" && event.Task == 1 && event.Loss != nil {
			capturedLoss = append(capturedLoss, *event.Loss)
		}
	})
	if err != nil || result.Status != "complete" || frames == 0 {
		t.Fatalf("fit failed: %+v, %v, frames %d\n%s", result, err, frames, strings.Join(lines, "\n"))
	}
	if _, err := os.Stat(filepath.Join(dir, "optimization_steps")); !os.IsNotExist(err) {
		t.Fatalf("default fit must not create optimization_steps directory: %v", err)
	}
	if filepath.Base(result.LastStepPath) != "temp 1.dat" {
		t.Fatalf("expected live frames from temp 1.dat, got %q", result.LastStepPath)
	}
	start, err := odfr.ReadODFRDat(filepath.Join(dir, "it1_start.dat"))
	if err != nil {
		t.Fatal(err)
	}
	finish, err := odfr.ReadODFRDat(filepath.Join(dir, "it1_res.dat"))
	if err != nil {
		t.Fatal(err)
	}
	startLoss, startOK := start.Metadata["sse_w"].(float64)
	finishLoss, finishOK := finish.Metadata["sse_w"].(float64)
	if len(start.Components) != 3 || len(finish.Components) != 3 || !startOK || !finishOK || finishLoss >= startLoss {
		t.Fatalf("unexpected start/final: %d / %d components, SSE_W %v / %v",
			len(start.Components), len(finish.Components), startLoss, finishLoss)
	}
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := workspace.LoadRunResult(dir, nam, "it1", 0)
	if err != nil || len(capturedLoss) < 2 || len(snapshot.LossHistory) != len(capturedLoss) ||
		snapshot.Summary.CpuSeconds == nil || snapshot.Summary.FinishSSEW == nil || *snapshot.Summary.FinishSSEW != finishLoss {
		t.Fatalf("fit did not cache its exact progress and history report: captured %d, snapshot %+v, error %v\n%s",
			len(capturedLoss), snapshot, err, strings.Join(lines, "\n"))
	}
	for i, point := range snapshot.LossHistory {
		live := capturedLoss[i]
		if point.Sampled || point.SSEW != live.SSEW || point.Iter != live.Iter || point.SSEUnw == nil ||
			live.SSEUnw == nil || *point.SSEUnw != *live.SSEUnw {
			t.Fatalf("cached point %+v differs from live point %+v", point, live)
		}
	}
	labeled, err := workspace.ApplyLabel(nam, "it1")
	if err != nil {
		t.Fatal(err)
	}
	archived := workspace.LoadLiveFrames(dir, nam, labeled.Tasks[0], "it1", 0, 0)
	if len(archived) == 0 || archived[len(archived)-1].Iteration != latest.Iteration ||
		!slices.Equal(archived[len(archived)-1].SmodTotal, latest.SmodTotal) {
		t.Fatal("NL2SOL did not archive its last complete labeled frame")
	}
	t.Logf("%d complete frames, %d solver loss values, covariance=%v, SSE_W %.8g → %.8g",
		frames, len(capturedLoss), snapshot.Summary.HasCovariance, startLoss, finishLoss)
}

func TestRealMinpackCachesLiveSpectrum(t *testing.T) {
	dir, bin := realFixture(t, "hgo")
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	spec := nam.Tasks[0].Spectra[0]
	parPath := filepath.Join(dir, spec.ParIn)
	par, err := odfr.ReadPar(parPath)
	if err != nil {
		t.Fatal(err)
	}
	par.Kcontrol, par.Xtol, par.Ftol, par.Gtol = 0, 0.1, 0.1, 0.1
	data, err := odfr.MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(parPath, data, 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	var manager Manager
	var latest *odfr.OptimizationStep
	var lines []string
	result, err := manager.Run(ctx, Request{Dir: dir, Bin: bin, Mode: ModeFit}, func(event Event) {
		if event.Kind == "step" && event.Task == 1 {
			latest = event.Step
		}
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		}
	})
	if err != nil || result.Status != "complete" || latest == nil || len(latest.Hmod) != 1024 {
		t.Fatalf("expected successful MINPACK with 1024 live points: %+v, %v\n%s", result, err, strings.Join(lines, "\n"))
	}
	files, err := filepath.Glob(filepath.Join(os.Getenv("ODFR_UI_CACHE"), "ODFR5-UI", "runs", "*.live.json.gz"))
	if err != nil || len(files) != 1 {
		t.Fatalf("expected one live spectrum cache beside the diagnostics, got %v, %v", files, err)
	}
	loaded := workspace.LoadLiveFrames(dir, nam, nam.Tasks[0], "", 0, 0)
	if len(loaded) == 0 {
		t.Fatal("could not reopen MINPACK live spectrum")
	}
	frame := loaded[len(loaded)-1]
	if frame.Iteration != latest.Iteration || !slices.Equal(frame.Hmod, latest.Hmod) || !slices.Equal(frame.SmodTotal, latest.SmodTotal) {
		t.Fatal("cached model points differ from the last live frame")
	}
	info, err := os.Stat(files[0])
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("MINPACK reopened %d samples, %d model points at iteration %d, archive %d bytes", len(loaded), len(frame.Hmod), frame.Iteration, info.Size())
	if _, err := os.Stat(filepath.Join(dir, "optimization_steps")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the fit should not need optimization_steps: %v", err)
	}
	previousArchive := mustRead(t, files[0])
	stopped := false
	result, _ = manager.Run(ctx, Request{Dir: dir, Bin: bin, Mode: ModeFit}, func(event Event) {
		if event.Kind == "step" && !stopped {
			stopped = true
			if err := manager.Stop(true); err != nil {
				t.Error(err)
			}
		}
	})
	if !stopped || result.Status != "terminated" || !bytes.Equal(mustRead(t, files[0]), previousArchive) {
		t.Fatalf("forced stop replaced an archive: %+v", result)
	}

	// An IO failure affecting only the live archive cannot roll back the
	// published fit or prevent saving convergence diagnostics.
	if err := os.Remove(files[0]); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(files[0], 0700); err != nil {
		t.Fatal(err)
	}
	finalPath := filepath.Join(dir, spec.SpecOut)
	if err := os.WriteFile(finalPath, []byte("previous output"), 0600); err != nil {
		t.Fatal(err)
	}
	lines = nil
	result, err = manager.Run(ctx, Request{Dir: dir, Bin: bin, Mode: ModeFit}, func(event Event) {
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		}
	})
	if err != nil || result.Status != "complete" || !strings.Contains(strings.Join(lines, "\n"), "Could not cache fit diagnostics") {
		t.Fatalf("expected fit completion with a cache diagnostic: %+v, %v\n%s", result, err, strings.Join(lines, "\n"))
	}
	final, err := odfr.ReadODFRDat(finalPath)
	if err != nil || len(final.Hmod) != 1024 || final.Metadata["fit_status"] != "X vector convergence" {
		t.Fatalf("cache error corrupted the official MINPACK result: %v", err)
	}
	archive, err := workspace.LoadRunResult(dir, nam, "", 0)
	if err != nil || len(archive.LossHistory) == 0 {
		t.Fatalf("lightweight diagnostics are missing: %v", err)
	}
	if len(workspace.LoadLiveFrames(dir, nam, nam.Tasks[0], "", 0, 0)) > 0 {
		t.Fatal("the failed archive should not be exposed for the new fit")
	}
}

func TestRealMinpackRejectsUnserializableResult(t *testing.T) {
	dir, bin := realFixture(t, "hgo")
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	spec := nam.Tasks[0].Spectra[0]
	parPath := filepath.Join(dir, spec.ParIn)
	par, err := odfr.ReadPar(parPath)
	if err != nil {
		t.Fatal(err)
	}
	writeMinpack := func(strict bool) {
		t.Helper()
		input := *par
		input.Kcontrol = 0
		if !strict {
			input.Xtol, input.Ftol, input.Gtol = 0.1, 0.1, 0.1
		}
		data, err := odfr.MarshalPar(&input)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(parPath, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	var manager Manager
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	fit := Request{Dir: dir, Bin: bin, Mode: ModeFit}
	writeMinpack(false)
	result, err := manager.Run(ctx, fit, nil)
	if err != nil || result.Status != "complete" {
		t.Fatalf("seed valid MINPACK outputs: %+v, %v", result, err)
	}
	before := map[string][]byte{}
	modified := map[string]time.Time{}
	oldTime := time.Now().Add(-time.Hour)
	for _, name := range []string{spec.ParOut, spec.SpecOut, nam.Tasks[0].OdfOut, workspace.StartPath(spec, spec, "", false)} {
		path := filepath.Join(dir, name)
		before[name] = mustRead(t, path)
		if err := os.Chtimes(path, oldTime, oldTime); err != nil {
			t.Fatal(err)
		}
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		modified[name] = info.ModTime()
	}
	writeMinpack(true)
	result, err = manager.Run(ctx, fit, nil)
	t.Logf("strict MINPACK: status=%s exit=%d, error=%v", result.Status, result.ExitCode, err)
	if result.Status != "failed" || result.ExitCode != 0 || err == nil ||
		!strings.Contains(err.Error(), spec.ParOut+":69: site 3 Lorentzian:") || !strings.Contains(err.Error(), "****************") {
		t.Errorf("expected rejected final PAR overflow at line 69, got %+v, %v", result, err)
	}
	for name, data := range before {
		path := filepath.Join(dir, name)
		info, err := os.Stat(path)
		if err != nil || !info.ModTime().Equal(modified[name]) || !bytes.Equal(mustRead(t, path), data) {
			t.Errorf("invalid fit replaced %s", name)
		}
	}

	native := fit
	native.Mode = ModeNative
	result, err = manager.Run(ctx, native, nil)
	if err != nil || result.Status != "complete" || !bytes.Contains(mustRead(t, filepath.Join(dir, spec.ParOut)), []byte("****************")) {
		t.Fatalf("native mode should retain the raw Fortran result: %+v, %v", result, err)
	}
}

func TestRealSolverReadsSavedWeights(t *testing.T) {
	dir, bin := realFixture(t, "py40")
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	original, err := workspace.LoadWeights(dir, nam, 0)
	if err != nil || !original.Valid || original.ExpectedPoints != 1024 {
		t.Fatalf("original Py40 weights: valid=%v, error %v", err == nil && original.Valid, err)
	}
	unlock, err := workspace.Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	stored, err := workspace.SaveWeights(dir, nam, 0, [][]float64{make([]float64, original.ExpectedPoints)})
	unlockErr := unlock()
	if err != nil || unlockErr != nil || !stored.Valid || stored.ActualPoints != 1024 {
		t.Fatalf("save zero weights: %v / %v", err, unlockErr)
	}
	var manager Manager
	var lines []string
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	result, err := manager.Run(ctx, Request{Dir: dir, Bin: bin, Label: "zero-weight", Mode: ModeCalc}, func(event Event) {
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		}
	})
	log := strings.Join(lines, "\n")
	if err != nil || result.Status != "complete" || !strings.Contains(log, "Weights OK, ndatot =") {
		t.Fatalf("solver did not accept saved weights: %s, %v\n%s", result.Status, err, log)
	}
	curve, err := odfr.ReadODFRDat(filepath.Join(dir, "zero-weight_start.dat"))
	if err != nil {
		t.Fatal(err)
	}
	weighted, weightedOK := curve.Metadata["sse_w"].(float64)
	unweighted, unweightedOK := curve.Metadata["sse_unw"].(float64)
	if !weightedOK || weighted != 0 || !unweightedOK || unweighted <= 0 {
		t.Fatalf("solver evaluated with unexpected losses SSE_W=%g SSE_UNW=%g", weighted, unweighted)
	}
	t.Logf("ODFR5 read %d point weights; SSE_W=%g and SSE_UNW=%g", stored.ActualPoints, weighted, unweighted)
}

func TestRealSolverForceStopRestoresNam(t *testing.T) {
	dir, bin := realFixture(t, "smoke")
	canonical := filepath.Join(dir, workspace.CanonicalNam)
	original := mustRead(t, canonical)
	selected := filepath.Join(dir, "force-test.nam")
	alternate := bytes.Replace(original, []byte("1"), []byte("2"), 1)
	if err := os.WriteFile(selected, alternate, 0o644); err != nil {
		t.Fatal(err)
	}
	var manager Manager
	var forced bool
	var lines []string
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	result, err := manager.Run(ctx, Request{Dir: dir, NamPath: selected, Bin: bin, Label: "halt", Mode: ModeCalc}, func(event Event) {
		if event.Kind == "log" {
			lines = append(lines, event.Line)
		}
		if !forced && event.Kind == "log" && strings.HasPrefix(strings.TrimSpace(event.Line), "Simulation") {
			forced = true
			if err := manager.Stop(true); err != nil {
				t.Error(err)
			}
		}
	})
	if !forced || err == nil || result.Status != "terminated" || !bytes.Equal(mustRead(t, canonical), original) ||
		!bytes.Equal(mustRead(t, selected), alternate) {
		t.Fatalf("forced stop failed to terminate and restore source: fired %v, result %+v, error %v\n%s",
			forced, result, err, strings.Join(lines, "\n"))
	}
	if _, err := os.Stat(filepath.Join(dir, "halt_res.dat")); !os.IsNotExist(err) {
		t.Fatalf("forced stop left an incomplete labeled finish: %v", err)
	}
}

func realFixture(t *testing.T, name string) (string, string) {
	t.Helper()
	fixtures, solvers := os.Getenv("ODFR_UI_TEST_FIXTURES"), os.Getenv("ODFR_UI_TEST_SOLVERS")
	if fixtures == "" || solvers == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES and ODFR_UI_TEST_SOLVERS to run real solver integration")
	}
	root := filepath.Join(fixtures, name)
	dir := filepath.Join(t.TempDir(), "рабочая папка")
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dir, relative)
		if entry.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		return copyAtomic(path, target)
	})
	if err != nil {
		t.Fatal(fmt.Errorf("copy integration fixture: %w", err))
	}
	bin := filepath.Join(solvers, "ODFR5_serial")
	if runtime.GOOS == "windows" {
		bin += ".exe"
	}
	return dir, bin
}

func mustRead(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
