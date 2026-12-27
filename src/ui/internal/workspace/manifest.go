package workspace

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

const (
	runManifestVersion = 1
	// Matches RNDOFF = DBL_EPSILON in ODFR/src/rndoff.inc (used by PARreadN.for).
	fortranRndOff = 2.2204460492503131e-16
)

// EffectiveRmsn applies PARreadN.for's RNDOFF normalization (values <= RNDOFF become 1.0).
func EffectiveRmsn(value float64) float64 {
	if value <= fortranRndOff {
		return 1.0
	}
	return value
}

// RunManifest records the staged inputs for one task. FieldWindow holds a
// [minimum, maximum] pair for each spectrum, in NAM order. InputHashes uses
// one-based spectrum keys (specIn/1, parIn/1, …) and a task-wide odfIn key.
type RunManifest struct {
	Version      int               `json:"version"`
	JobID        string            `json:"jobId"`
	Task         int               `json:"task"`
	Label        string            `json:"label"`
	Mode         string            `json:"mode"`
	StartedAt    string            `json:"startedAt"`
	FinishedAt   string            `json:"finishedAt"`
	Status       string            `json:"status"`
	ExitCode     int               `json:"exitCode"`
	Ranks        int               `json:"ranks"`
	SolverPath   string            `json:"solverPath"`
	SolverSHA256 string            `json:"solverSha256"`
	FieldWindow  []float64         `json:"fieldWindow,omitempty"`
	WeightFlag   *int              `json:"weightFlag,omitempty"`
	Rmsn         []float64         `json:"rmsn,omitempty"`
	WeightSHA256 string            `json:"weightSha256,omitempty"`
	WeightFile   string            `json:"weightFile,omitempty"`
	WeightHashes map[string]string `json:"weightHashes,omitempty"`
	InputHashes  map[string]string `json:"inputHashes"`
	OdfTypes     []int             `json:"odfTypes"`
}

type runManifestFile struct {
	RunManifest
	AdditionalTasks []RunManifest `json:"additionalTasks,omitempty"`
}

// CaptureRunManifests reads the immutable staging copies before a phase
// rewrites the first PAR's Kcontrol for the one-shot calculation.
func CaptureRunManifests(stageDir string, stagedInputs *odfr.NamFile, jobID, label, mode string, ranks int, solverPath string, startedAt time.Time) ([]RunManifest, error) {
	if stagedInputs == nil || len(stagedInputs.Tasks) == 0 {
		return nil, errors.New("cannot capture a manifest without tasks")
	}
	solverPath, err := filepath.Abs(solverPath)
	if err != nil {
		return nil, err
	}
	solverPath, err = filepath.EvalSymlinks(solverPath)
	if err != nil {
		return nil, err
	}
	solverHash, err := hashManifestFile(solverPath)
	if err != nil {
		return nil, err
	}
	base := RunManifest{
		Version: runManifestVersion, JobID: jobID, Label: label, Mode: mode, Ranks: ranks,
		StartedAt: startedAt.UTC().Format(time.RFC3339Nano), SolverPath: solverPath, SolverSHA256: solverHash,
	}
	for _, name := range []string{"weight", "weight.dat"} {
		hash, err := hashManifestFile(filepath.Join(stageDir, name))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if base.WeightFile == "" {
			base.WeightFile, base.WeightSHA256 = name, hash
			base.WeightHashes = make(map[string]string, 2)
		}
		base.WeightHashes[name] = hash
	}
	manifests := make([]RunManifest, len(stagedInputs.Tasks))
	for i, task := range stagedInputs.Tasks {
		manifest := base
		manifest.Task = i
		if err := manifest.captureTask(stageDir, task); err != nil {
			return nil, fmt.Errorf("capture task %d manifest: %w", i+1, err)
		}
		manifests[i] = manifest
	}
	return manifests, nil
}

func (manifest *RunManifest) captureTask(stageDir string, task odfr.NamTask) error {
	if len(task.Spectra) == 0 {
		return errors.New("no spectra")
	}
	manifest.InputHashes = make(map[string]string, 2*len(task.Spectra)+1)
	if strings.TrimSpace(task.OdfIn) != "" {
		hash, err := hashManifestFile(Resolve(stageDir, task.OdfIn))
		if err == nil {
			manifest.InputHashes["odfIn"] = hash
		} else if !errors.Is(err, os.ErrNotExist) || task.Spectra[0].OdfType >= 2 {
			return err
		}
	}
	var first *odfr.ParFile
	for j, spec := range task.Spectra {
		manifest.OdfTypes = append(manifest.OdfTypes, spec.OdfType)
		spectrumHash, err := hashManifestFile(Resolve(stageDir, spec.SpecIn))
		if err != nil {
			return err
		}
		manifest.InputHashes[fmt.Sprintf("specIn/%d", j+1)] = spectrumHash
		path := Resolve(stageDir, spec.ParIn)
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		manifest.InputHashes[fmt.Sprintf("parIn/%d", j+1)] = digest(data)
		par, err := odfr.ParsePar(path, data)
		if err != nil {
			return err
		}
		if j == 0 {
			first = par
			flag := par.Iwflag
			manifest.WeightFlag = &flag
		}
		effectivePar := par
		if par.KeyIparm == 0 {
			effectivePar = first
		}
		// PARreadN.for normalizes rmsn <= RNDOFF to 1.0 and unconditionally
		// sets rmsn(jfile) = rmsn(1) for every spectrum jfile > 1.
		manifest.Rmsn = append(manifest.Rmsn, EffectiveRmsn(first.Rmsn))
		manifest.FieldWindow = append(manifest.FieldWindow, effectivePar.B0+effectivePar.FieldI, effectivePar.B0+effectivePar.FieldF)
	}
	return nil
}

func hashManifestFile(path string) (string, error) {
	input, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer input.Close()
	info, err := input.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s is not a regular file", path)
	}
	hash := sha256.New()
	if _, err := io.Copy(hash, input); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}

func runManifestPath(jobID string) (string, error) {
	if jobID == "" || strings.ContainsFunc(jobID, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_')
	}) {
		return "", fmt.Errorf("invalid job ID %q", jobID)
	}
	cache, err := config.CacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cache, "runs", jobID, "manifest.json"), nil
}

// SaveRunManifests records a transition in the job directory. The first task
// is at the top level and additional tasks share the same job manifest file.
func SaveRunManifests(manifests []RunManifest, status string, exitCode int, finishedAt time.Time) error {
	if len(manifests) == 0 {
		return errors.New("no run manifests to save")
	}
	path, err := runManifestPath(manifests[0].JobID)
	if err != nil {
		return err
	}
	finished := ""
	if !finishedAt.IsZero() {
		finished = finishedAt.UTC().Format(time.RFC3339Nano)
	}
	for i := range manifests {
		manifests[i].Status, manifests[i].ExitCode, manifests[i].FinishedAt = status, exitCode, finished
	}
	return writeManifestJSON(path, runManifestFile{RunManifest: manifests[0], AdditionalTasks: manifests[1:]})
}

func writeManifestJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return config.AtomicWrite(path, append(data, '\n'), 0o600)
}
