package workspace

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"odfr-ui/internal/odfr"
)

type manifestReference struct {
	JobID       string `json:"jobId"`
	Fingerprint string `json:"fingerprint"`
}

type runManifestIndex struct {
	Start  *manifestReference `json:"start,omitempty"`
	Finish *manifestReference `json:"finish,omitempty"`
}

func manifestIndexPath(dir string, nam *odfr.NamFile, label string, task int) (string, error) {
	path, err := runCachePath(dir, nam.Path, cacheKeyForLabel(dir, nam, label), task)
	if err != nil {
		return "", err
	}
	return strings.TrimSuffix(path, ".json") + ".manifest-index.json", nil
}

func readManifestIndex(path string) runManifestIndex {
	var index runManifestIndex
	data, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(data, &index) != nil {
		return runManifestIndex{}
	}
	return index
}

// Reuse the finish fingerprint's treatment of current paths, missing files
// and file contents for the task's start DAT files as well.
func manifestOutputTask(dir string, nam, labeled *odfr.NamFile, task int, label string, finish bool) odfr.NamTask {
	if finish {
		return labeled.Tasks[task]
	}
	starts := odfr.NamTask{Spectra: make([]odfr.NamSpectrum, len(nam.Tasks[task].Spectra))}
	if target, err := ResolveRunTarget(dir, nam, label); err == nil && target.Managed {
		for i := range nam.Tasks[task].Spectra {
			starts.Spectra[i].SpecOut = target.StartPath(task, i)
		}
		return starts
	}
	multiple := SpectrumCount(nam) > 1
	for i, original := range nam.Tasks[task].Spectra {
		starts.Spectra[i].SpecOut = StartPath(original, labeled.Tasks[task].Spectra[i], label, multiple)
	}
	return starts
}

// IndexRunManifests associates published files with the completed job. Call
// under the publication lease after saving the final manifest. A new start
// and an existing finish may belong to different runs of the same label.
func IndexRunManifests(dir string, nam, labeled *odfr.NamFile, manifests []RunManifest, installed map[string][sha256.Size]byte) error {
	published := canonicalPublishedFingerprints(dir, installed)
	var indexErr error
	for i, manifest := range manifests {
		if !manifest.published() || manifest.Task != i || i >= len(nam.Tasks) || i >= len(labeled.Tasks) {
			return errors.New("cannot index a manifest without a completed publication and matching task")
		}
		indexErr = errors.Join(indexErr, indexRunManifest(dir, nam, labeled, manifest, published))
	}
	return indexErr
}

func indexRunManifest(dir string, nam, labeled *odfr.NamFile, manifest RunManifest, published map[string][sha256.Size]byte) error {
	path, err := manifestIndexPath(dir, nam, manifest.Label, manifest.Task)
	if err != nil {
		return err
	}
	index := readManifestIndex(path)
	updated := false
	var indexErr error
	for _, phase := range []struct {
		finish    bool
		reference **manifestReference
	}{{false, &index.Start}, {true, &index.Finish}} {
		outputs := manifestOutputTask(dir, nam, labeled, manifest.Task, manifest.Label, phase.finish)
		if !hasPublishedModel(dir, outputs, published) {
			continue
		}
		fingerprint, err := fingerprintResult(dir, outputs, published)
		if err != nil {
			indexErr = errors.Join(indexErr, err)
			continue
		}
		*phase.reference = &manifestReference{JobID: manifest.JobID, Fingerprint: fingerprint}
		updated = true
	}
	if updated {
		indexErr = errors.Join(indexErr, writeManifestJSON(path, index))
	}
	return indexErr
}

func (manifest RunManifest) published() bool {
	return manifest.ExitCode == 0 && manifest.FinishedAt != "" &&
		(manifest.Status == "complete" || manifest.Status == "stopped")
}

// LoadRunManifest returns provenance only if the indexed artifacts are still
// the same output set. Missing or stale cache data leaves conditions unknown.
func LoadRunManifest(dir string, nam *odfr.NamFile, label string, task int, finish bool) *RunManifest {
	if validateRunTask(nam, task) != nil {
		return nil
	}
	indexPath, err := manifestIndexPath(dir, nam, label, task)
	if err != nil {
		return nil
	}
	index := readManifestIndex(indexPath)
	reference := index.Start
	if finish {
		reference = index.Finish
	}
	if reference == nil || reference.Fingerprint == "" {
		return nil
	}
	manifest, err := loadManifestReference(reference, task)
	if err != nil || !manifest.published() || !manifest.hasConditions(len(nam.Tasks[task].Spectra)) {
		return nil
	}
	target, err := ResolveRunTarget(dir, nam, label)
	if err != nil {
		return nil
	}
	outputs := manifestOutputTask(dir, nam, target.Effective, task, label, finish)
	fingerprint, err := resultFingerprint(dir, outputs)
	if err != nil || reference.Fingerprint != fingerprint {
		return nil
	}
	return manifest
}

func loadManifestReference(reference *manifestReference, task int) (*RunManifest, error) {
	path, err := runManifestPath(reference.JobID)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var file runManifestFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, err
	}
	manifest := &file.RunManifest
	if task > 0 {
		if task > len(file.AdditionalTasks) {
			return nil, fmt.Errorf("manifest has no task %d", task+1)
		}
		manifest = &file.AdditionalTasks[task-1]
	}
	if manifest.Version != runManifestVersion || manifest.Task != task || manifest.JobID != reference.JobID {
		return nil, errors.New("invalid run manifest reference")
	}
	return manifest, nil
}

func (manifest RunManifest) hasConditions(spectra int) bool {
	if manifest.SolverSHA256 == "" || len(manifest.FieldWindow) != 2*spectra || len(manifest.OdfTypes) != spectra {
		return false
	}
	for i := 1; i <= spectra; i++ {
		if manifest.InputHashes[fmt.Sprintf("specIn/%d", i)] == "" || manifest.InputHashes[fmt.Sprintf("parIn/%d", i)] == "" {
			return false
		}
	}
	return true
}
