package runner

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"odfr-ui/internal/odfr"
)

var checkpointName = regexp.MustCompile(`^temp ?[0-9]{1,2}\.(dat|par)$`)

// ODFR uses temp 1.par both as a PAR checkpoint and as its stop flag.
// Read the available checkpoints before a soft stop replaces that file.
func checkpointFiles(dir string) map[string]os.FileInfo {
	out := make(map[string]os.FileInfo)
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		name := entry.Name()
		if name != "tempODF.par" && !checkpointName.MatchString(name) {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		out[name] = info
	}
	return out
}

func readCheckpoint(dir string, before map[string]os.FileInfo) map[string][]byte {
	out := map[string][]byte{}
	for name, info := range checkpointFiles(dir) {
		if old := before[name]; old != nil && info.ModTime().Equal(old.ModTime()) && info.Size() == old.Size() {
			continue
		}
		path := filepath.Join(dir, name)
		data, err := os.ReadFile(path)
		if err != nil || len(data) < 20 {
			continue
		}
		if name != "tempODF.par" && strings.HasSuffix(name, ".par") {
			if _, err := odfr.ParsePar(path, data); err != nil {
				continue
			}
		}
		out[name] = data
	}
	return out
}

// Keep solver diagnostics separate from the exact files used for the last
// delivered step. ODFR can replace temp files between a poll and a stop.
func preserveCheckpoint(dir, lastStep string, files, accepted map[string][]byte) (string, string, error) {
	if len(files) == 0 && len(accepted) == 0 {
		return "", "", nil
	}
	parent := dir
	if lastStep != "" {
		stepDir := filepath.Dir(lastStep)
		if filepath.Clean(stepDir) != filepath.Clean(dir) {
			parent = stepDir
		}
	}
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", "", err
	}
	recovery, err := os.MkdirTemp(parent, "stop-checkpoint-")
	if err != nil {
		return "", "", err
	}
	rawErr := writeCheckpointFiles(recovery, files)
	if len(accepted) == 0 {
		return recovery, "", rawErr
	}
	verified := filepath.Join(recovery, "accepted")
	if err := os.Mkdir(verified, 0o755); err != nil {
		return recovery, "", errors.Join(rawErr, err)
	}
	if err := writeCheckpointFiles(verified, accepted); err != nil {
		return recovery, "", errors.Join(rawErr, err)
	}
	name := filepath.Base(lastStep)
	if _, ok := accepted[name]; !ok {
		return recovery, "", errors.Join(rawErr, fmt.Errorf("missing accepted step file %s", lastStep))
	}
	return recovery, filepath.Join(verified, name), rawErr
}

func recoveredStep(event Event, path string) *Event {
	step := *event.Step
	step.Path = path
	step.Spectra = append([]odfr.Spectrum(nil), step.Spectra...)
	for i := range step.Spectra {
		curve := &step.Spectra[i]
		if path == "" {
			curve.Path = ""
		} else if curve.Path == "" {
			curve.Path = path
		} else {
			curve.Path = filepath.Join(filepath.Dir(path), filepath.Base(curve.Path))
		}
	}
	event.Step = &step
	event.StepPath = path
	event.stepFiles = nil
	return &event
}

func writeCheckpointFiles(dir string, files map[string][]byte) error {
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func softStopFailure(err error, result Result) error {
	context := fmt.Sprintf("ODFR5 failed during soft stop (exit code %d)", result.ExitCode)
	if result.StopAcknowledged {
		context = fmt.Sprintf("ODFR5 acknowledged the stop and failed before writing final results (exit code %d)", result.ExitCode)
	}
	if result.LastStepPath != "" {
		context += ". Last complete accepted step verified before the stop: " + result.LastStepPath
	}
	if result.CheckpointDir != "" {
		context += ". Solver checkpoint files for diagnostics: " + result.CheckpointDir
	}
	return fmt.Errorf("%s: %w", context, err)
}
