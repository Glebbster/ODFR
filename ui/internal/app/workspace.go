package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type TaskInputs struct {
	Pars []*odfr.ParFile `json:"pars"`
	Odf  *odfr.OdfFile   `json:"odf"`
}
type TaskSnapshot struct {
	Pars        []*odfr.ParFile   `json:"pars"`
	Odf         *odfr.OdfFile     `json:"odf"`
	Diagnostics []odfr.Diagnostic `json:"diagnostics"`
	Inheritance []map[string]bool `json:"inheritance"`
}
type Inspection struct {
	Counts      odfr.PackCounts       `json:"counts"`
	Diagnostics []odfr.Diagnostic     `json:"diagnostics"`
	Inheritance []map[string]bool     `json:"inheritance"`
	Variables   []odfr.ActiveVariable `json:"variables"`
}
type WorkspaceSnapshot struct {
	Dir           string                    `json:"dir"`
	NamFiles      []string                  `json:"namFiles"`
	Nam           *odfr.NamFile             `json:"nam"`
	Files         []workspace.FileStatus    `json:"files"`
	Labels        []string                  `json:"labels"`
	ActiveLabel   string                    `json:"activeLabel,omitempty"`
	ActiveModelID string                    `json:"activeModelId,omitempty"`
	ActiveManaged bool                      `json:"activeManaged,omitempty"`
	ActiveOrigin  *workspace.ModelingOrigin `json:"activeOrigin,omitempty"`
	Scan          *workspace.InitScan       `json:"scan"`
	Tasks         []TaskSnapshot            `json:"tasks"`
	Revision      string                    `json:"revision"`
	WatchRevision string                    `json:"watchRevision,omitempty"`
	Issues        []string                  `json:"issues"`
}
type SaveRequest struct {
	Dir      string        `json:"dir"`
	Label    string        `json:"label,omitempty"`
	Nam      *odfr.NamFile `json:"nam"`
	Tasks    []TaskInputs  `json:"tasks"`
	Revision string        `json:"revision"`
}

func complete(t TaskInputs) bool {
	if len(t.Pars) == 0 || t.Odf == nil {
		return false
	}
	for _, p := range t.Pars {
		if p == nil {
			return false
		}
	}
	return true
}

func (svc *Service) InspectTask(t TaskInputs) (*Inspection, error) {
	if !complete(t) {
		return nil, errors.New("open every input PAR and ODF file first")
	}
	// RecomputeFileNprm writes its result into the PAR models. Keep caller's
	// original values for lossless save and the raw-file comparison.
	pars := make([]*odfr.ParFile, len(t.Pars))
	for i, p := range t.Pars {
		q := *p
		pars[i] = &q
	}
	variables := odfr.ActiveVariables(pars, t.Odf)
	if variables == nil {
		variables = []odfr.ActiveVariable{}
	}
	return &Inspection{Counts: odfr.RecomputeFileNprm(pars, t.Odf), Diagnostics: odfr.ValidateTask(pars, t.Odf), Inheritance: odfr.ComputeInheritance(pars), Variables: variables}, nil
}

func (svc *Service) OpenWorkspace(dir, selectedNam string) (*WorkspaceSnapshot, error) {
	snapshot, release, err := svc.openWorkspaceView(dir, selectedNam)
	if err != nil {
		return nil, err
	}
	defer release()
	// An inaccessible optional spectrum/output must not prevent editing the
	// workspace. Explicit CheckExternalChanges reports observation failures.
	_ = svc.watcher.open(snapshot)
	return snapshot, nil
}

func workspaceLocation(dir, selectedNam string) (string, string) {
	if st, e := os.Stat(dir); e == nil && !st.IsDir() {
		if selectedNam == "" {
			selectedNam = filepath.Base(dir)
		}
		dir = filepath.Dir(dir)
	}
	return dir, selectedNam
}

// accessWorkspace coordinates brief reads and writes with publication. Staged
// jobs never rewrite the workspace NAM or retain this gate while calculating.
func (svc *Service) accessWorkspace(dir, namPath string, readOnly bool) (*WorkspaceSnapshot, func(), error) {
	svc.ioMu.Lock()
	unlock, err := workspace.Lock(dir)
	if err != nil {
		svc.ioMu.Unlock()
		return nil, nil, workspaceError(err, dir)
	}
	return nil, func() {
		_ = unlock()
		svc.ioMu.Unlock()
	}, nil
}

func (svc *Service) openWorkspaceView(dir, namPath string) (*WorkspaceSnapshot, func(), error) {
	dir, namPath = workspaceLocation(dir, namPath)
	cached, release, err := svc.accessWorkspace(dir, namPath, true)
	if err != nil || cached != nil {
		return cached, release, err
	}
	snapshot, err := svc.readWorkspace(dir, namPath)
	if err != nil {
		release()
		return nil, nil, err
	}
	return snapshot, release, nil
}
func (svc *Service) readWorkspace(dir, selectedNam string) (*WorkspaceSnapshot, error) {
	snapshot, _, err := svc.readWorkspaceForTarget(dir, selectedNam, "")
	return snapshot, err
}

func (svc *Service) readWorkspaceForTarget(dir, selectedNam, label string) (*WorkspaceSnapshot, *workspace.RunTarget, error) {
	s, err := workspace.Open(dir, selectedNam)
	if err != nil {
		return nil, nil, err
	}
	out := &WorkspaceSnapshot{Dir: s.Dir, NamFiles: s.NamFiles, Nam: s.Nam, Files: s.Files, Labels: s.Labels, Scan: s.Scan, Tasks: []TaskSnapshot{}, Issues: []string{}}
	if s.Nam == nil {
		if label != "" {
			return nil, nil, modelingNotFoundError(label, fmt.Errorf("%w: %q", workspace.ErrModelingNotFound, label))
		}
		return out, nil, nil
	}
	target, err := workspace.ResolveRunTarget(s.Dir, s.Nam, label)
	if err != nil {
		return nil, nil, labelError(label, err)
	}
	if label != "" && !target.Managed {
		return nil, nil, modelingNotFoundError(label, fmt.Errorf("%w: %q", workspace.ErrModelingNotFound, label))
	}
	eff := target.Effective
	out.Files = workspace.Files(s.Dir, eff)
	out.ActiveLabel = target.Label
	out.ActiveModelID = target.ModelID
	out.ActiveManaged = target.Managed
	if target.Descriptor != nil {
		originCopy := target.Descriptor.Origin
		out.ActiveOrigin = &originCopy
	}
	hash := sha256.New()
	record := func(path string, data []byte, err error) {
		fmt.Fprintf(hash, "%d:%s:%t:%d:", len(path), path, err == nil, len(data))
		hash.Write(data)
		if err != nil {
			out.Issues = append(out.Issues, err.Error())
		}
	}
	record(s.Nam.Path, s.Nam.Source, nil)
	if target.Managed && target.DescriptorPath != "" {
		descData, descErr := os.ReadFile(target.DescriptorPath)
		record(target.DescriptorPath, descData, descErr)
	}
	for _, nt := range eff.Tasks {
		t := TaskSnapshot{Pars: make([]*odfr.ParFile, len(nt.Spectra))}
		for i, sp := range nt.Spectra {
			path := workspace.Resolve(s.Dir, sp.ParIn)
			data, readErr := os.ReadFile(path)
			if readErr == nil {
				t.Pars[i], readErr = odfr.ParsePar(path, data)
			}
			record(path, data, readErr)
		}
		if len(t.Pars) > 0 && t.Pars[0] != nil {
			path := workspace.Resolve(s.Dir, nt.OdfIn)
			data, readErr := os.ReadFile(path)
			if readErr == nil {
				t.Odf, readErr = odfr.ParseOdf(path, data, nt.Spectra[0].OdfType, len(t.Pars[0].Sites))
			}
			record(path, data, readErr)
		}
		if result, err := svc.InspectTask(TaskInputs{t.Pars, t.Odf}); err == nil {
			t.Diagnostics = result.Diagnostics
			t.Inheritance = result.Inheritance
		}
		out.Tasks = append(out.Tasks, t)
	}
	out.Revision = hex.EncodeToString(hash.Sum(nil))
	return out, target, nil
}

// CheckWorkspaceFiles examines only the draft's paths. It must not reload the
// saved NAM, update the editor revision or create files in the workspace.
func (svc *Service) CheckWorkspaceFiles(dir string, nam odfr.NamFile) []workspace.FileStatus {
	return workspace.Files(dir, &nam)
}

func (svc *Service) ScanFolderForInit(dir string) (*workspace.InitScan, error) {
	return workspace.Scan(dir)
}
func (svc *Service) CreateNamFromSelection(req workspace.CreateRequest) (*WorkspaceSnapshot, error) {
	svc.ioMu.Lock()
	s, err := workspace.Create(req)
	svc.ioMu.Unlock()
	if err != nil {
		return nil, workspaceError(err, req.Dir)
	}
	_ = svc.ClearDraftCache(s.Dir, s.Nam.Path)
	return svc.OpenWorkspace(s.Dir, s.Nam.Path)
}

func (svc *Service) ApplyRunLabel(dir, namPath, label string) (*odfr.NamFile, error) {
	s, release, err := svc.openWorkspaceView(dir, namPath)
	if err != nil {
		return nil, err
	}
	defer release()
	if s.Nam == nil {
		return nil, errors.New("select a NAM file")
	}
	target, err := workspace.ResolveRunTarget(s.Dir, s.Nam, label)
	if err != nil {
		return nil, labelError(label, err)
	}
	return target.Effective, nil
}

func applyRunLabel(nam *odfr.NamFile, label string) (*odfr.NamFile, error) {
	if err := workspace.ValidateLabel(label); err != nil {
		return nil, labelError(label, err)
	}
	return workspace.ApplyLabel(nam, label)
}

func (svc *Service) PreviewParText(p odfr.ParFile) (string, error) {
	data, err := odfr.MarshalPar(&p)
	if err != nil {
		return "", err
	}
	preview, err := odfr.ParsePar(p.Path, data)
	if err != nil {
		return "", err
	}
	return preview.Raw, nil
}
func (svc *Service) PreviewOdfText(odf odfr.OdfFile) (string, error) {
	data, err := odfr.MarshalOdf(&odf)
	if err != nil {
		return "", err
	}
	return odfr.DecodeText(data), nil
}

func (svc *Service) FormatSitePar(site odfr.SiteParams, includeSiteType bool) (string, error) {
	return odfr.FormatSite(site, includeSiteType)
}
func (svc *Service) ParseSitePar(text string) (*odfr.SiteParams, error) {
	return odfr.ParseSite(text)
}

type edit struct {
	path          string
	before, after []byte
	mode          os.FileMode
}
type edits struct{ files []edit }

// Each destination must have the exact bytes that were parsed. A shared input
// can occur in several tasks; conflicting proposals must fail before any write.
func (e *edits) add(path string, before, after []byte) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if !bytes.Equal(before, data) {
		return revisionConflict(path, fmt.Sprintf("file changed on disk: %s", path))
	}
	if bytes.Equal(data, after) {
		return nil
	}
	for _, old := range e.files {
		if samePath(old.path, path) {
			if !bytes.Equal(old.after, after) {
				return fmt.Errorf("conflicting edits to shared input: %s", path)
			}
			return nil
		}
	}
	st, err := os.Stat(path)
	if err != nil {
		return err
	}
	e.files = append(e.files, edit{path, data, after, st.Mode().Perm()})
	return nil
}
func (e *edits) commit() error {
	for i, f := range e.files {
		if err := config.AtomicWrite(f.path, f.after, f.mode); err != nil {
			result := err
			for j := i - 1; j >= 0; j-- {
				old := e.files[j]
				result = errors.Join(result, config.AtomicWrite(old.path, old.before, old.mode))
			}
			return result
		}
	}
	return nil
}
func samePath(a, b string) bool {
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	x, err := os.Stat(a)
	if err != nil {
		return false
	}
	y, err := os.Stat(b)
	return err == nil && os.SameFile(x, y)
}

func (svc *Service) SaveWorkspace(req SaveRequest) (*WorkspaceSnapshot, error) {
	if req.Nam == nil || req.Revision == "" {
		return nil, errors.New("missing open workspace revision")
	}
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	unlock, err := workspace.Lock(req.Dir)
	if err != nil {
		return nil, workspaceError(err, req.Dir)
	}
	defer unlock()
	current, target, err := svc.readWorkspaceForTarget(req.Dir, req.Nam.Path, req.Label)
	if err != nil {
		return nil, err
	}
	if req.Revision != current.Revision {
		return nil, revisionConflict(req.Nam.Path, "workspace changed on disk; reopen it before saving")
	}
	effNam := req.Nam
	if target != nil && target.Managed {
		// Managed models share the root NAM. Never silently discard edits to
		// it while serializing PAR/ODF using the edited interpretation.
		if !reflect.DeepEqual(req.Nam.Tasks, current.Nam.Tasks) {
			return nil, errors.New("shared NAM can only be edited in the base modeling")
		}
		effNam = target.Effective
	}
	if len(req.Tasks) != len(effNam.Tasks) {
		return nil, errors.New("task count differs from NAM")
	}
	if (target == nil || !target.Managed) && samePath(current.Nam.Path, workspace.Resolve(current.Dir, workspace.CanonicalNam)) {
		if err := workspace.RecoverSolverNam(current.Dir); err != nil {
			return nil, err
		}
	}
	// An undo snapshot carries the historical bytes to serialize its original
	// formatting. Verify each write against the inputs captured by this revision.
	sources := make(map[string][]byte)
	for _, task := range current.Tasks {
		for _, par := range task.Pars {
			if par != nil {
				sources[par.Path] = par.Source
			}
		}
		if task.Odf != nil {
			sources[task.Odf.Path] = task.Odf.Source
		}
	}
	before := func(path string, source []byte) []byte {
		if data, ok := sources[path]; ok {
			return data
		}
		return source
	}
	var batch edits
	for i, t := range req.Tasks {
		nt := effNam.Tasks[i]
		if len(t.Pars) != len(nt.Spectra) {
			return nil, fmt.Errorf("task %d: spectrum count differs from NAM", i+1)
		}
		if complete(t) {
			odfr.RecomputeFileNprm(t.Pars, t.Odf)
		}
		for j, p := range t.Pars {
			if p == nil {
				continue
			}
			path := workspace.Resolve(current.Dir, nt.Spectra[j].ParIn)
			// Selecting a replacement file changes the NAM pointer. Its existing
			// contents are loaded by the refreshed snapshot after save.
			if !samePath(path, p.Path) {
				continue
			}
			data, err := odfr.MarshalPar(p)
			if err != nil {
				return nil, err
			}
			if err = batch.add(path, before(path, p.Source), data); err != nil {
				return nil, err
			}
		}
		path := workspace.Resolve(current.Dir, nt.OdfIn)
		if t.Odf != nil && samePath(path, t.Odf.Path) {
			data, err := odfr.MarshalOdf(t.Odf)
			if err != nil {
				return nil, err
			}
			if err = batch.add(path, before(path, t.Odf.Source), data); err != nil {
				return nil, err
			}
		}
	}
	if target == nil || !target.Managed {
		data, err := odfr.MarshalNam(req.Nam)
		if err != nil {
			return nil, err
		}
		if err = batch.add(current.Nam.Path, current.Nam.Source, data); err != nil {
			return nil, err
		}
	}
	if err = batch.commit(); err != nil {
		return nil, err
	}
	svc.watcher.acknowledge(batch.watchFingerprints())
	updated, updatedTarget, err := svc.readWorkspaceForTarget(current.Dir, current.Nam.Path, req.Label)
	if err != nil {
		return nil, err
	}
	_ = svc.watcher.continueFromTarget(updated, updatedTarget, req.Revision)
	return updated, nil
}

func validateForRun(s *WorkspaceSnapshot) error {
	if s.Nam == nil {
		return errors.New("select a NAM file")
	}
	if len(s.Issues) > 0 {
		message := strings.Join(s.Issues, "\n")
		for _, file := range s.Files {
			if file.Exists {
				continue
			}
			switch file.Role {
			case "parIn":
				return missingInput(file.Task, file.Spectrum, file.Role, file.Path, message)
			case "odfIn":
				pars := s.Tasks[file.Task-1].Pars
				if len(pars) > 0 && pars[0] != nil {
					return missingInput(file.Task, file.Spectrum, file.Role, file.Path, message)
				}
			}
		}
		return errors.New(message)
	}
	for i, t := range s.Tasks {
		for _, d := range t.Diagnostics {
			if d.Severity == "error" {
				return fmt.Errorf("task %d: %s", i+1, d.Message)
			}
		}
	}
	return nil
}
