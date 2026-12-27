package app

import (
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type ExternalChangeStatus struct {
	Changed         bool     `json:"changed"`
	CurrentRevision string   `json:"currentRevision"`
	ChangedFiles    []string `json:"changedFiles,omitempty"`
}

type watchFingerprints = map[string][sha256.Size]byte

type watchedFile struct {
	path    string
	hash    [sha256.Size]byte
	present bool
}

type watchView struct {
	dir, namPath   string
	label, modelID string
	nam            *odfr.NamFile
	files          map[string]watchedFile
	outputs        []watchOutputPattern
}

type watchBaseline struct {
	watchView
	token, editorRevision string
	// Own writes to paths introduced by a NAM edit become relevant only if
	// the next scan actually finds those paths in the selected NAM.
	attached map[string]watchedFile
}

// Service.ioMu serializes scans with short app mutations and publication. A
// staged solver never holds that gate while it is running.
type workspaceWatcher struct {
	history []*watchBaseline
}

func watchPathKey(path string) string {
	path = filepath.Clean(path)
	if os.PathSeparator == '\\' {
		path = strings.ToLower(path)
	}
	return path
}

func (w *workspaceWatcher) find(dir, namPath, modelID, revision string) *watchBaseline {
	for i := len(w.history) - 1; i >= 0; i-- {
		item := w.history[i]
		if item.modelID != modelID {
			continue
		}
		if revision == "" && item.editorRevision == "" ||
			revision != "" && item.token != revision && item.editorRevision != revision {
			continue
		}
		if sameWatchPath(item.dir, dir) && (namPath == "" || sameWatchPath(item.namPath, namPath)) {
			return item
		}
	}
	return nil
}

func sameWatchPath(left, right string) bool {
	return watchPathKey(left) == watchPathKey(right) || left != "" && right != "" && samePath(left, right)
}

func (w *workspaceWatcher) remember(view watchView, editorRevision string) *watchBaseline {
	const maxHistory, maxWorkspaceHistory = 128, 24
	item := &watchBaseline{watchView: view, token: "watch-" + rand.Text(), editorRevision: editorRevision}
	first, count := -1, 0
	for i, old := range w.history {
		if watchPathKey(old.dir) == watchPathKey(view.dir) && watchPathKey(old.namPath) == watchPathKey(view.namPath) && old.modelID == view.modelID {
			count++
			if first < 0 {
				first = i
			}
		}
	}
	if count == maxWorkspaceHistory {
		w.history = slices.Delete(w.history, first, first+1)
	}
	if len(w.history) == maxHistory {
		w.history = slices.Delete(w.history, 0, 1)
	}
	w.history = append(w.history, item)
	return item
}

func (w *workspaceWatcher) open(snapshot *WorkspaceSnapshot) error {
	return w.openTarget(snapshot, nil)
}

func (w *workspaceWatcher) openTarget(snapshot *WorkspaceSnapshot, target *workspace.RunTarget) error {
	label := ""
	if target != nil {
		label = target.Label
	}
	view, err := scanWatchViewForTarget(snapshot.Dir, snapshotNamPath(snapshot), label, snapshot, target, nil)
	if err != nil {
		return err
	}
	snapshot.WatchRevision = w.remember(view, snapshot.Revision).token
	return nil
}

// continueFrom carries pending external changes through an app write. A
// preceding acknowledge call advances only the destinations actually written.
func (w *workspaceWatcher) continueFrom(snapshot *WorkspaceSnapshot, revision string) error {
	return w.continueFromTarget(snapshot, nil, revision)
}

func (w *workspaceWatcher) continueFromTarget(snapshot *WorkspaceSnapshot, target *workspace.RunTarget, revision string) error {
	dir, namPath := snapshot.Dir, snapshotNamPath(snapshot)
	modelID := ""
	if target != nil && target.Managed {
		modelID = target.ModelID
	}
	base := w.find(dir, namPath, modelID, revision)
	if base == nil {
		base = w.find(dir, namPath, modelID, "")
	}
	if base == nil {
		return w.openTarget(snapshot, target)
	}
	view := base.watchView
	view.files = maps.Clone(base.files)
	// If we wrote the NAM ourselves (base workspace only), seed only newly attached declarations.
	// Existing baselines also carry unrelated external additions and edits.
	if snapshot.Nam != nil && modelID == "" {
		nam := view.files[watchPathKey(base.namPath)]
		if nam.present && nam.hash == sha256.Sum256(snapshot.Nam.Source) {
			sources := snapshotWatchSources(snapshot)
			for _, name := range watchDeclarations(snapshot.Nam) {
				if strings.TrimSpace(name) == "" {
					continue
				}
				path := workspace.Resolve(view.dir, name)
				key := watchPathKey(path)
				if _, exists := view.files[key]; exists {
					continue
				}
				file, written := base.attached[key]
				if !written {
					file, written = sources[key]
				}
				if !written {
					var err error
					file, err = fingerprintWatchFile(path)
					if err != nil {
						return err
					}
				}
				view.files[key] = file
			}
			view.nam, _ = workspace.ApplyLabel(snapshot.Nam, "")
			view.outputs = watchOutputPatterns(view.dir, view.nam)
		}
	}
	item := w.remember(view, snapshot.Revision)
	item.attached = maps.Clone(base.attached)
	snapshot.WatchRevision = item.token
	return nil
}

func snapshotNamPath(snapshot *WorkspaceSnapshot) string {
	if snapshot.Nam == nil {
		return ""
	}
	return snapshot.Nam.Path
}

func (e *edits) watchFingerprints() watchFingerprints {
	files := make(watchFingerprints, len(e.files))
	for _, file := range e.files {
		files[file.path] = sha256.Sum256(file.after)
	}
	return files
}

func (w *workspaceWatcher) acknowledge(own watchFingerprints) {
	if len(own) == 0 || len(w.history) == 0 {
		return
	}
	actual := make(map[string]string)
	resolve := func(path string) string {
		key := watchPathKey(path)
		if previous, ok := actual[key]; ok {
			return previous
		}
		canonical, err := filepath.EvalSymlinks(path)
		if err != nil {
			canonical = path
		}
		actual[key] = watchPathKey(canonical)
		return actual[key]
	}
	normalized := make(map[string]watchedFile, len(own))
	canonical := make(map[string]watchedFile, len(own))
	for path, sum := range own {
		absolute, err := filepath.Abs(path)
		if err != nil {
			continue
		}
		file := watchedFile{path: absolute, hash: sum, present: true}
		normalized[watchPathKey(absolute)] = file
		canonical[resolve(absolute)] = file
	}
	match := func(path string) (watchedFile, bool) {
		if file, ok := normalized[watchPathKey(path)]; ok {
			return file, true
		}
		file, ok := canonical[resolve(path)]
		return file, ok
	}
	for _, base := range w.history {
		_, updatedNam := match(base.namPath)
		for key, existing := range base.files {
			if file, ok := match(existing.path); ok {
				file.path = existing.path
				base.files[key] = file
			}
		}
		for key, existing := range base.attached {
			if file, ok := match(existing.path); ok {
				file.path = existing.path
				base.attached[key] = file
			}
		}
		for key, file := range normalized {
			if output := matchWatchOutput(base.outputs, file.path, resolve); output != "" {
				file.path = output
				base.files[watchPathKey(output)] = file
			} else if _, tracked := base.files[key]; !tracked && updatedNam {
				if base.attached == nil {
					base.attached = make(map[string]watchedFile)
				}
				base.attached[key] = file
				base.attached[resolve(file.path)] = file
			}
		}
	}
}

func (svc *Service) CheckExternalChanges(dir, namPath, knownRevision string) (*ExternalChangeStatus, error) {
	return svc.CheckExternalChangesForModeling(dir, namPath, "", knownRevision)
}

func (svc *Service) CheckExternalChangesForModeling(dir, namPath, label, knownRevision string) (*ExternalChangeStatus, error) {
	dir, namPath = workspaceLocation(dir, namPath)
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if namPath != "" {
		namPath = workspace.Resolve(dir, namPath)
	}
	svc.ioMu.Lock()
	defer svc.ioMu.Unlock()
	w := &svc.watcher
	modelID := ""
	if label != "" {
		if desc, _, _, err := workspace.LoadModeling(dir, nil, label); err == nil && desc != nil {
			modelID = desc.ID
		}
	}
	var base *watchBaseline
	if knownRevision != "" {
		base = w.find(dir, namPath, modelID, knownRevision)
		if base == nil && label != "" && modelID == "" {
			// A deleted modeling descriptor will not resolve via LoadModeling;
			// still locate the baseline by exact watch token so the deletion is reported!
			for i := len(w.history) - 1; i >= 0; i-- {
				item := w.history[i]
				if (item.token == knownRevision || item.editorRevision == knownRevision) &&
					sameWatchPath(item.dir, dir) && (namPath == "" || sameWatchPath(item.namPath, namPath)) {
					base = item
					modelID = item.modelID
					break
				}
			}
		}
	}
	if base != nil {
		// Keep the same pathname spelling when a caller accesses the open
		// directory through an alias.
		dir, namPath = base.dir, base.namPath
	}
	view, err := scanWatchViewForTarget(dir, namPath, label, nil, nil, base)
	if err != nil {
		return nil, err
	}
	status := &ExternalChangeStatus{Changed: knownRevision != ""}
	if base != nil {
		status.ChangedFiles, err = diffWatchFiles(base, view)
		if err != nil {
			return nil, err
		}
		status.Changed = len(status.ChangedFiles) != 0
		if !status.Changed && maps.Equal(base.files, view.files) {
			status.CurrentRevision = base.token
			return status, nil
		}
	}
	for i := len(w.history) - 1; i >= 0; i-- {
		item := w.history[i]
		if watchPathKey(item.dir) == watchPathKey(dir) && watchPathKey(item.namPath) == watchPathKey(view.namPath) &&
			item.modelID == view.modelID && maps.Equal(item.files, view.files) && len(item.attached) == 0 {
			status.CurrentRevision = item.token
			return status, nil
		}
	}
	status.CurrentRevision = w.remember(view, "").token
	return status, nil
}

func diffWatchFiles(base *watchBaseline, view watchView) ([]string, error) {
	var changed []string
	add := func(path string) {
		relative, err := filepath.Rel(view.dir, path)
		if err != nil {
			// A referenced file can be on a different Windows volume.
			relative = path
		}
		changed = append(changed, filepath.ToSlash(relative))
	}
	for key, current := range view.files {
		previous, found := base.files[key]
		if !found {
			previous, found = base.attached[key]
		}
		if !found && key != watchPathKey(view.namPath) && matchWatchOutput(base.outputs, current.path, watchPathKey) == "" {
			// A new NAM reference may point to a file that already
			// existed. Without an older fingerprint, report the changed
			// NAM itself and establish a baseline for its new references.
			continue
		}
		if previous.present != current.present || current.present && previous.hash != current.hash {
			add(current.path)
		}
	}
	for key, previous := range base.files {
		if _, tracked := view.files[key]; tracked || !previous.present {
			continue
		}
		// A NAM edit may drop a reference while the former target still
		// exists. Check its actual content before reporting a change.
		current, err := fingerprintWatchFile(previous.path)
		if err != nil {
			return nil, err
		}
		if !current.present || current.hash != previous.hash {
			add(previous.path)
		}
	}
	slices.Sort(changed)
	return changed, nil
}

func scanWatchViewForTarget(dir, namPath, label string, snapshot *WorkspaceSnapshot, target *workspace.RunTarget, previous *watchBaseline) (watchView, error) {
	view := watchView{dir: dir, namPath: namPath, label: label, files: make(map[string]watchedFile)}
	var overrides map[string]watchedFile
	if snapshot != nil {
		overrides = snapshotWatchSources(snapshot)
		if snapshot.Nam != nil {
			view.nam, _ = workspace.ApplyLabel(snapshot.Nam, "")
		}
	} else {
		if view.namPath == "" {
			selected, err := defaultWatchNam(dir)
			if err != nil {
				return view, err
			}
			view.namPath = selected
		}
		if view.namPath != "" {
			data, err := readWatchNam(view.namPath)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return view, err
			}
			file := watchedFile{path: view.namPath, present: err == nil}
			if file.present {
				file.hash = sha256.Sum256(data)
				// An invalid NAM is itself a change. Continue checking the
				// last valid layout until it can be parsed again.
				view.nam, _ = odfr.ParseNam(view.namPath, data)
			}
			overrides = map[string]watchedFile{watchPathKey(file.path): file}
		}
	}
	if view.nam == nil && previous != nil {
		view.nam = previous.nam
	}
	if target == nil && label != "" && view.nam != nil {
		if resolved, err := workspace.ResolveRunTarget(dir, view.nam, label); err == nil && resolved.Managed {
			target = resolved
		}
	}
	if target != nil && target.Managed {
		view.label = target.Label
		view.modelID = target.ModelID
	} else if label != "" && previous != nil && previous.modelID != "" {
		view.modelID = previous.modelID
	}
	add := func(name string) error {
		if strings.TrimSpace(name) == "" {
			return nil
		}
		path := workspace.Resolve(dir, name)
		key := watchPathKey(path)
		if _, exists := view.files[key]; exists {
			return nil
		}
		file, captured := overrides[key]
		if !captured {
			var err error
			file, err = fingerprintWatchFile(path)
			if err != nil {
				return err
			}
		}
		view.files[key] = file
		return nil
	}
	names := []string{view.namPath, "weight", "weight.dat"}
	if target != nil && target.Managed {
		names = append(names, target.DescriptorPath)
		for i, task := range target.Effective.Tasks {
			names = append(names, task.OdfIn, task.OdfOut)
			for j, spec := range task.Spectra {
				names = append(names, spec.ParIn, spec.SpecIn, spec.ParOut, spec.SpecOut, target.StartPath(i, j))
			}
		}
	} else if label == "" && view.nam != nil {
		names = append(names, watchDeclarations(view.nam)...)
		view.outputs = watchOutputPatterns(dir, view.nam)
		labeled, err := discoverWatchOutputs(view.outputs)
		if err != nil {
			return view, err
		}
		names = append(names, labeled...)
	}
	for _, name := range names {
		if err := add(name); err != nil {
			return view, err
		}
	}
	return view, nil
}

func snapshotWatchSources(snapshot *WorkspaceSnapshot) map[string]watchedFile {
	files := make(map[string]watchedFile)
	add := func(path string, data []byte) {
		files[watchPathKey(path)] = watchedFile{path: path, present: true, hash: sha256.Sum256(data)}
	}
	if snapshot.Nam != nil {
		add(snapshot.Nam.Path, snapshot.Nam.Source)
	}
	for _, task := range snapshot.Tasks {
		for _, par := range task.Pars {
			if par != nil {
				add(par.Path, par.Source)
			}
		}
		if task.Odf != nil {
			add(task.Odf.Path, task.Odf.Source)
		}
	}
	return files
}

func defaultWatchNam(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	var selected string
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.EqualFold(filepath.Ext(name), ".nam") {
			continue
		}
		if strings.EqualFold(name, workspace.CanonicalNam) {
			return filepath.Join(dir, name), nil
		}
		if selected == "" {
			selected = filepath.Join(dir, name)
		}
	}
	return selected, nil
}

func readWatchNam(path string) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, os.ErrNotExist
	}
	return os.ReadFile(path)
}

func fingerprintWatchFile(path string) (watchedFile, error) {
	file := watchedFile{path: path}
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) || err == nil && !info.Mode().IsRegular() {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	input, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	defer input.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, input); err != nil {
		return file, fmt.Errorf("fingerprint %s: %w", path, err)
	}
	hash.Sum(file.hash[:0])
	file.present = true
	return file, nil
}

func watchOutputs(nam *odfr.NamFile, label string) []string {
	labeled, err := workspace.ApplyLabel(nam, label)
	if err != nil {
		return nil
	}
	multiple := workspace.SpectrumCount(nam) > 1
	var paths []string
	for i, task := range labeled.Tasks {
		paths = append(paths, task.OdfOut)
		for j, spectrum := range task.Spectra {
			start := workspace.StartPath(nam.Tasks[i].Spectra[j], spectrum, label, multiple)
			paths = append(paths, spectrum.ParOut, spectrum.SpecOut, start)
		}
	}
	return paths
}

func watchDeclarations(nam *odfr.NamFile) []string {
	names := watchOutputs(nam, "")
	for _, task := range nam.Tasks {
		names = append(names, task.OdfIn)
		for _, spectrum := range task.Spectra {
			names = append(names, spectrum.ParIn, spectrum.SpecIn)
		}
	}
	return names
}

type watchOutputPattern struct {
	dir, name string
	subdir    bool
}

func watchOutputPatterns(dir string, nam *odfr.NamFile) []watchOutputPattern {
	const probeLabel = "@odfr-watch-label@"
	var patterns []watchOutputPattern
	for _, name := range watchOutputs(nam, probeLabel) {
		if name == "" {
			continue
		}
		path := workspace.Resolve(dir, name)
		parent := filepath.Dir(path)
		if filepath.Base(parent) == probeLabel && filepath.Base(filepath.Dir(name)) == probeLabel {
			patterns = append(patterns, watchOutputPattern{dir: filepath.Dir(parent), name: filepath.Base(path), subdir: true})
		} else if suffix, ok := strings.CutPrefix(filepath.Base(path), probeLabel); ok {
			patterns = append(patterns, watchOutputPattern{dir: parent, name: suffix})
		}
	}
	return patterns
}

func validWatchLabel(label string) bool {
	return label != "" && workspace.ValidateLabel(label) == nil
}

func (p watchOutputPattern) flatMatch(name string) bool {
	label, ok := strings.CutSuffix(watchPathKey(name), watchPathKey(p.name))
	return ok && validWatchLabel(label)
}

func matchWatchOutput(patterns []watchOutputPattern, path string, key func(string) string) string {
	parent := filepath.Dir(path)
	for _, pattern := range patterns {
		if pattern.subdir {
			if key(filepath.Dir(parent)) == key(pattern.dir) &&
				watchPathKey(filepath.Base(path)) == watchPathKey(pattern.name) && validWatchLabel(filepath.Base(parent)) {
				return filepath.Join(pattern.dir, filepath.Base(parent), pattern.name)
			}
		} else if pattern.flatMatch(filepath.Base(path)) && key(parent) == key(pattern.dir) {
			return filepath.Join(pattern.dir, filepath.Base(path))
		}
	}
	return ""
}

func discoverWatchOutputs(patterns []watchOutputPattern) ([]string, error) {
	directories := make(map[string][]os.DirEntry)
	var paths []string
	for _, pattern := range patterns {
		entries, cached := directories[pattern.dir]
		if !cached {
			var err error
			entries, err = os.ReadDir(pattern.dir)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return nil, err
			}
			directories[pattern.dir] = entries
		}
		for _, entry := range entries {
			if pattern.subdir {
				if entry.IsDir() && validWatchLabel(entry.Name()) {
					paths = append(paths, filepath.Join(pattern.dir, entry.Name(), pattern.name))
				}
			} else if !entry.IsDir() && pattern.flatMatch(entry.Name()) {
				paths = append(paths, filepath.Join(pattern.dir, entry.Name()))
			}
		}
	}
	return paths, nil
}
