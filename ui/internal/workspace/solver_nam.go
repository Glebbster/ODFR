package workspace

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"odfr-ui/internal/config"
)

const (
	runStagePrefix = ".odfr-run-"
	namBackupName  = "original-namODFR.nam"
	namJournalName = "nam-recovery.json"
	namRunMarker   = "! ODFR5-UI temporary NAM "
)

type namOrigin struct {
	Kind string
	Hash string
	Link string
}

// SolverNam holds the user's canonical NAM while the solver uses its fixed filename.
// The caller holds the workspace lock during the entire operation.
type SolverNam struct {
	dir, stage string
	original   namOrigin
}

func BeginSolverNam(dir, stage string) (*SolverNam, error) {
	r := &SolverNam{dir: dir, stage: stage}
	if filepath.Dir(stage) != dir || !isRunStage(filepath.Base(stage)) {
		return nil, fmt.Errorf("invalid solver stage %s", stage)
	}
	snapshot, err := inspectCanonicalNam(dir)
	if err != nil {
		return nil, err
	}
	r.original = snapshot.origin
	backup := filepath.Join(stage, namBackupName)
	switch snapshot.origin.Kind {
	case "file":
		if err := os.WriteFile(backup, snapshot.data, snapshot.info.Mode().Perm()); err != nil {
			return nil, err
		}
		if err := os.Chtimes(backup, snapshot.info.ModTime(), snapshot.info.ModTime()); err != nil {
			return nil, err
		}
	case "symlink":
		if err := os.Symlink(snapshot.origin.Link, backup); err != nil {
			return nil, err
		}
	}
	journal, err := json.Marshal(r.original)
	if err != nil {
		return nil, err
	}
	if err := config.AtomicWrite(filepath.Join(stage, namJournalName), journal, 0o600); err != nil {
		return nil, err
	}
	return r, nil
}

// Write leaves an exact signature before touching the well-known solver filename.
// Each phase keeps its signature so a termination between phases can recover either.
func (r *SolverNam) Write(native []byte) error {
	path := filepath.Join(r.dir, CanonicalNam)
	current, err := inspectCanonicalNam(r.dir)
	if err != nil {
		return err
	}
	if current.origin != r.original && !r.owns(current) {
		return r.conflict("the canonical NAM changed before the calculation")
	}
	if current.origin.Kind == "file" && bytes.Equal(current.data, native) {
		return nil
	}
	staged := make([]byte, 0, len(native)+len(namRunMarker)+len(filepath.Base(r.stage))+2)
	staged = append(staged, native...)
	staged = append(staged, '\n')
	staged = append(staged, namRunMarker+filepath.Base(r.stage)+"\n"...)
	if err := os.WriteFile(r.signature(digest(staged)), nil, 0o600); err != nil {
		return err
	}
	return config.AtomicWrite(path, staged, 0o644)
}

// Restore only replaces a canonical NAM that this run can identify byte-for-byte.
func (r *SolverNam) Restore() error {
	current, err := inspectCanonicalNam(r.dir)
	if err != nil {
		return err
	}
	if current.origin == r.original {
		return nil
	}
	if !r.owns(current) {
		return r.conflict("the canonical NAM changed during the calculation")
	}
	return r.restore(current)
}

// RecoverSolverNam restores a verified abandoned transaction before a write or run.
// Read operations use the saved original in memory and leave the workspace untouched.
func RecoverSolverNam(dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	recovery, err := findSolverNam(dir, entries)
	if err != nil || recovery == nil {
		return err
	}
	current, err := inspectCanonicalNam(dir)
	if err != nil {
		return err
	}
	if !recovery.owns(current) {
		return recovery.conflict("the canonical NAM changed before recovery")
	}
	return recovery.restore(current)
}

type namSnapshot struct {
	origin namOrigin
	info   os.FileInfo
	data   []byte
}

func inspectCanonicalNam(dir string) (namSnapshot, error) {
	return inspectNam(filepath.Join(dir, CanonicalNam))
}

func inspectNam(path string) (namSnapshot, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return namSnapshot{origin: namOrigin{Kind: "absent"}}, nil
	}
	if err != nil {
		return namSnapshot{}, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		target, err := os.Readlink(path)
		return namSnapshot{origin: namOrigin{Kind: "symlink", Link: target}, info: info}, err
	}
	if !info.Mode().IsRegular() {
		return namSnapshot{}, fmt.Errorf("%s must be a regular file or symlink", path)
	}
	data, err := os.ReadFile(path)
	return namSnapshot{origin: namOrigin{Kind: "file", Hash: digest(data)}, info: info, data: data}, err
}

func isRunStage(name string) bool {
	suffix, ok := strings.CutPrefix(name, runStagePrefix)
	if !ok || suffix == "" {
		return false
	}
	_, err := strconv.ParseUint(suffix, 10, 64)
	return err == nil
}

func sameCanonicalPath(dir, path string) bool {
	actual := Resolve(dir, path)
	canonical := filepath.Join(dir, CanonicalNam)
	if actual == canonical {
		return true
	}
	return os.PathSeparator == '\\' && strings.EqualFold(actual, canonical)
}

func digest(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

func stagedID(data []byte) string {
	data = bytes.TrimRight(data, "\r\n")
	last := data[bytes.LastIndexByte(data, '\n')+1:]
	if stage, ok := strings.CutPrefix(string(last), namRunMarker); ok && isRunStage(stage) {
		return stage
	}
	return ""
}

func (r *SolverNam) signature(hash string) string {
	return filepath.Join(r.stage, "execution-nam-"+hash)
}

func (r *SolverNam) owns(current namSnapshot) bool {
	if current.origin.Kind != "file" || stagedID(current.data) != filepath.Base(r.stage) {
		return false
	}
	info, err := os.Lstat(r.signature(current.origin.Hash))
	return err == nil && info.Mode().IsRegular() && info.Size() == 0
}

func (r *SolverNam) conflict(reason string) error {
	if r.original.Kind == "absent" {
		return fmt.Errorf("%s in %s. The run stage %s records that no canonical NAM existed before the run. Verify the current NAM before moving it aside", reason, r.dir, r.stage)
	}
	return fmt.Errorf("%s in %s. Verify %s and restore the original NAM manually",
		reason, r.dir, filepath.Join(r.stage, namBackupName))
}

func findSolverNam(dir string, entries []os.DirEntry) (*SolverNam, error) {
	var stageNames []string
	for _, entry := range entries {
		if entry.IsDir() && isRunStage(entry.Name()) {
			stageNames = append(stageNames, entry.Name())
		}
	}
	current, err := inspectCanonicalNam(dir)
	if err != nil {
		return nil, err
	}
	marker := stagedID(current.data)
	if marker != "" {
		for _, name := range stageNames {
			if name != marker {
				continue
			}
			r := &SolverNam{dir: dir, stage: filepath.Join(dir, name)}
			if !r.owns(current) {
				return nil, r.conflict("the temporary NAM was edited or its run signature is missing")
			}
			data, err := os.ReadFile(filepath.Join(r.stage, namJournalName))
			if err != nil {
				return nil, r.conflict("the NAM recovery journal is unreadable")
			}
			if err := json.Unmarshal(data, &r.original); err != nil {
				return nil, r.conflict("the NAM recovery journal is invalid")
			}
			if _, err := r.readBackup(); err != nil {
				return nil, err
			}
			return r, nil
		}
		return nil, fmt.Errorf("temporary NAM in %s refers to missing run stage %s. Restore the original NAM manually", dir, marker)
	}
	// A full external replacement does not carry our marker. Known new stages
	// cannot claim it. Legacy stages offer no proof and require an operator.
	var legacy []string
	for _, name := range stageNames {
		stage := filepath.Join(dir, name)
		if _, err := os.Lstat(filepath.Join(stage, namJournalName)); err == nil {
			continue
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		backup := filepath.Join(stage, namBackupName)
		previous, err := inspectNam(backup)
		if err != nil {
			return nil, err
		}
		if previous.origin != current.origin {
			legacy = append(legacy, backup)
		}
	}
	if len(legacy) > 0 {
		return nil, fmt.Errorf("an earlier ODFR run in %s left recovery files without a run journal. Verify the canonical NAM against the original before continuing: %s", dir, strings.Join(legacy, ", "))
	}
	return nil, nil
}

func (r *SolverNam) readBackup() (namSnapshot, error) {
	backup, err := inspectNam(filepath.Join(r.stage, namBackupName))
	if err != nil || backup.origin != r.original {
		return namSnapshot{}, r.conflict("the original NAM could not be verified")
	}
	return backup, nil
}

func (r *SolverNam) readOriginal() ([]byte, error) {
	if r.original.Kind == "absent" {
		return nil, &os.PathError{Op: "open", Path: filepath.Join(r.dir, CanonicalNam), Err: os.ErrNotExist}
	}
	backup, err := r.readBackup()
	if err != nil {
		return nil, err
	}
	if r.original.Kind == "symlink" {
		return os.ReadFile(Resolve(r.dir, r.original.Link))
	}
	return backup.data, nil
}

func (r *SolverNam) restore(expected namSnapshot) error {
	backup, err := r.readBackup()
	if err != nil {
		return err
	}
	current, err := inspectCanonicalNam(r.dir)
	if err != nil {
		return err
	}
	if current.origin != expected.origin || !r.owns(current) {
		return r.conflict("the canonical NAM changed before recovery")
	}
	path := filepath.Join(r.dir, CanonicalNam)
	switch r.original.Kind {
	case "absent":
		return os.Remove(path)
	case "symlink":
		link := filepath.Join(r.stage, "restored-nam-link")
		if err := os.Symlink(r.original.Link, link); err != nil {
			return err
		}
		err := os.Rename(link, path)
		if err != nil {
			_ = os.Remove(link)
		}
		return err
	default:
		if err := config.AtomicWrite(path, backup.data, backup.info.Mode().Perm()); err != nil {
			return err
		}
		return os.Chtimes(path, backup.info.ModTime(), backup.info.ModTime())
	}
}
