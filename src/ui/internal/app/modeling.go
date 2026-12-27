package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type CreateModelingRequest struct {
	Dir         string       `json:"dir"`
	NamPath     string       `json:"namPath"`
	Name        string       `json:"name"`
	SourceLabel string       `json:"sourceLabel,omitempty"`
	SourceTask  int          `json:"sourceTask,omitempty"`
	OriginKind  string       `json:"originKind,omitempty"`
	Revision    string       `json:"revision"`
	Tasks       []TaskInputs `json:"tasks"`
}

func modelingExistsError(name string, err error) error {
	return codedCause{&CodedError{
		Code:    "modeling_exists",
		Message: err.Error(),
		Params:  map[string]string{"label": name},
	}, err}
}

func modelingNotFoundError(name string, err error) error {
	return codedCause{&CodedError{
		Code:    "modeling_not_found",
		Message: err.Error(),
		Params:  map[string]string{"label": name},
	}, err}
}

// OpenModeling opens either the base workspace (label == "") or a managed
// modeling stored under <dir>/runs/<label>/ with its own revision and watcher baseline.
func (svc *Service) OpenModeling(dir, selectedNam, label string) (*WorkspaceSnapshot, error) {
	dir, selectedNam = workspaceLocation(dir, selectedNam)
	cached, release, err := svc.accessWorkspace(dir, selectedNam, true)
	if err != nil {
		return nil, err
	}
	if cached != nil && label == "" {
		release()
		return cached, nil
	}
	defer release()
	snapshot, target, err := svc.readWorkspaceForTarget(dir, selectedNam, label)
	if err != nil {
		return nil, err
	}
	_ = svc.watcher.openTarget(snapshot, target)
	return snapshot, nil
}

// CreateModeling atomically creates a new managed modeling under <dir>/runs/<name>/
// from the caller's draft PAR/ODF state while leaving the source modeling and
// workspace root inputs untouched.
func (svc *Service) CreateModeling(req CreateModelingRequest) (*WorkspaceSnapshot, error) {
	name := strings.TrimSpace(req.Name)
	if err := workspace.ValidateModelingName(name); err != nil {
		return nil, labelError(name, err)
	}
	if req.Revision == "" {
		return nil, errors.New("missing open workspace revision")
	}
	dir, namPath := workspaceLocation(req.Dir, req.NamPath)
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	unlock, err := workspace.Lock(dir)
	if err != nil {
		return nil, workspaceError(err, dir)
	}
	defer unlock()

	source, sourceTarget, err := svc.readWorkspaceForTarget(dir, namPath, req.SourceLabel)
	if err != nil {
		return nil, err
	}
	if source.Nam == nil {
		return nil, errors.New("select a NAM file")
	}
	if req.Revision != source.Revision {
		return nil, revisionConflict(source.Nam.Path, "workspace changed on disk; reopen it before creating a modeling")
	}
	if len(req.Tasks) != len(source.Nam.Tasks) {
		return nil, errors.New("task count differs from NAM")
	}

	origin := workspace.ModelingOrigin{
		Kind:        req.OriginKind,
		SourceLabel: sourceTarget.Label,
		SourceTask:  req.SourceTask,
	}
	desc, err := workspace.PlanModeling(source.Dir, source.Nam, sourceTarget.Effective, name, origin)
	if err != nil {
		if errors.Is(err, workspace.ErrModelingExists) {
			return nil, modelingExistsError(name, err)
		}
		return nil, labelError(name, err)
	}

	prefix := filepath.ToSlash(filepath.Join(workspace.ManagedRunsDir, name)) + "/"
	planned := make(map[string][]byte)
	plannedKeys := make(map[string]string) // lowercase normalized key -> exact rel path inside modeling dir
	addFile := func(fullRel string, content []byte) error {
		subRel, ok := strings.CutPrefix(filepath.ToSlash(fullRel), prefix)
		if !ok || subRel == "" || strings.HasPrefix(subRel, "..") {
			return fmt.Errorf("invalid modeling target path %q", fullRel)
		}
		key := strings.ToLower(filepath.ToSlash(filepath.Clean(subRel)))
		if prevPath, exists := plannedKeys[key]; exists {
			if !bytes.Equal(planned[prevPath], content) {
				return fmt.Errorf("conflicting edits to shared input: %s", fullRel)
			}
			return nil
		}
		plannedKeys[key] = subRel
		planned[subRel] = content
		return nil
	}

	for i, taskIn := range req.Tasks {
		mt := desc.Tasks[i]
		srcTask := sourceTarget.Effective.Tasks[i]
		if len(taskIn.Pars) != len(mt.Spectra) {
			return nil, fmt.Errorf("task %d: spectrum count differs from NAM", i+1)
		}
		pars := make([]*odfr.ParFile, len(taskIn.Pars))
		for j, p := range taskIn.Pars {
			if p != nil {
				copied := *p
				pars[j] = &copied
			}
		}
		var odfCopy *odfr.OdfFile
		if taskIn.Odf != nil {
			copied := *taskIn.Odf
			odfCopy = &copied
		}
		if complete(TaskInputs{Pars: pars, Odf: odfCopy}) {
			odfr.RecomputeFileNprm(pars, odfCopy)
		}
		for j, p := range pars {
			if strings.TrimSpace(mt.Spectra[j].ParIn) == "" {
				continue
			}
			var data []byte
			if p != nil {
				data, err = odfr.MarshalPar(p)
				if err != nil {
					return nil, err
				}
			} else if strings.TrimSpace(srcTask.Spectra[j].ParIn) != "" {
				data, err = os.ReadFile(workspace.Resolve(source.Dir, srcTask.Spectra[j].ParIn))
				if err != nil {
					return nil, err
				}
			} else {
				continue
			}
			if err := addFile(mt.Spectra[j].ParIn, data); err != nil {
				return nil, err
			}
		}
		if strings.TrimSpace(mt.OdfIn) != "" {
			var data []byte
			if odfCopy != nil {
				data, err = odfr.MarshalOdf(odfCopy)
				if err != nil {
					return nil, err
				}
			} else if strings.TrimSpace(srcTask.OdfIn) != "" {
				data, err = os.ReadFile(workspace.Resolve(source.Dir, srcTask.OdfIn))
				if err != nil {
					if errors.Is(err, os.ErrNotExist) {
						continue
					}
					return nil, err
				}
			}
			if data != nil {
				if err := addFile(mt.OdfIn, data); err != nil {
					return nil, err
				}
			}
		}
	}

	descBytes, err := json.MarshalIndent(desc, "", "  ")
	if err != nil {
		return nil, err
	}
	descBytes = append(descBytes, '\n')
	planned[workspace.ModelingDescriptorFile] = descBytes

	runsRoot := filepath.Join(source.Dir, workspace.ManagedRunsDir)
	if err := os.MkdirAll(runsRoot, 0o755); err != nil {
		return nil, err
	}
	stageDir, err := os.MkdirTemp(runsRoot, ".odfr-create-*")
	if err != nil {
		return nil, err
	}
	committed := false
	defer func() {
		if !committed {
			_ = os.RemoveAll(stageDir)
		}
	}()

	for relPath, content := range planned {
		dest := filepath.Join(stageDir, filepath.FromSlash(relPath))
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return nil, err
		}
		if err := os.WriteFile(dest, content, 0o644); err != nil {
			return nil, err
		}
	}

	finalDir := workspace.ModelingDir(source.Dir, name)
	if err := os.Rename(stageDir, finalDir); err != nil {
		return nil, err
	}
	committed = true

	created, createdTarget, err := svc.readWorkspaceForTarget(source.Dir, source.Nam.Path, name)
	if err != nil {
		return nil, err
	}
	_ = svc.watcher.openTarget(created, createdTarget)
	return created, nil
}
