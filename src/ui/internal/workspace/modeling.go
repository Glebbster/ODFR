package workspace

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"odfr-ui/internal/odfr"
)

const (
	ManagedRunsDir         = "runs"
	ModelingDescriptorFile = "odfr-modeling.json"
	modelingSchemaVersion  = 1
)

var (
	ErrModelingExists   = errors.New("modeling name already exists")
	ErrModelingNotFound = errors.New("modeling not found")
)

type ModelingOrigin struct {
	Kind        string `json:"kind"`
	SourceLabel string `json:"sourceLabel,omitempty"`
	SourceTask  int    `json:"sourceTask,omitempty"`
	CreatedAt   string `json:"createdAt"`
}

type ModelingSpectrumPaths struct {
	ParIn    string `json:"parIn"`
	ParOut   string `json:"parOut"`
	SpecOut  string `json:"specOut"`
	StartOut string `json:"startOut"`
}

type ModelingTaskPaths struct {
	OdfIn   string                  `json:"odfIn"`
	OdfOut  string                  `json:"odfOut"`
	Spectra []ModelingSpectrumPaths `json:"spectra"`
}

// ModelingDescriptor persists a managed modeling's identity, slot-faithful
// input/output map, and provenance inside <workspace>/runs/<name>/odfr-modeling.json.
type ModelingDescriptor struct {
	Version   int                 `json:"version"`
	ID        string              `json:"id"`
	Name      string              `json:"name"`
	SourceNam string              `json:"sourceNam"`
	Origin    ModelingOrigin      `json:"origin"`
	Tasks     []ModelingTaskPaths `json:"tasks"`
}

// RunTarget unifies path resolution across the base modeling (label == ""),
// managed modelings (runs/<name>/odfr-modeling.json), and legacy flat/subdir labels.
type RunTarget struct {
	Label          string
	ModelID        string
	Managed        bool
	Legacy         bool
	Descriptor     *ModelingDescriptor
	DescriptorPath string
	Effective      *odfr.NamFile
	StartPaths     [][]string
}

func (t *RunTarget) LockKey() string {
	if t == nil || t.Label == "" {
		return ""
	}
	if t.Managed && t.ModelID != "" {
		return "model:" + t.ModelID
	}
	return "legacy:" + normalizePathCase(t.Label)
}

func (t *RunTarget) CacheKey() string {
	if t == nil || t.Label == "" {
		return ""
	}
	if t.Managed && t.ModelID != "" {
		return "model:" + t.ModelID
	}
	return t.Label
}

func (t *RunTarget) StartPath(task, spectrum int) string {
	if t == nil || task < 0 || task >= len(t.StartPaths) || spectrum < 0 || spectrum >= len(t.StartPaths[task]) {
		return ""
	}
	return t.StartPaths[task][spectrum]
}

// ValidateModelingName validates a user-chosen managed modeling folder name.
func ValidateModelingName(name string) error {
	if name == "" {
		return errors.New("modeling name must not be empty")
	}
	if name == "." || name == ".." || strings.HasPrefix(name, ".") {
		return fmt.Errorf("invalid modeling name %q", name)
	}
	if utf8.RuneCountInString(name) > 80 {
		return fmt.Errorf("modeling name %q is too long", name)
	}
	return ValidateLabel(name)
}

func newModelingID() (string, error) {
	var raw [12]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return "m-" + hex.EncodeToString(raw[:]), nil
}

func ModelingDir(dir, name string) string {
	return filepath.Join(dir, ManagedRunsDir, name)
}

func ModelingDescriptorPath(dir, name string) string {
	return filepath.Join(ModelingDir(dir, name), ModelingDescriptorFile)
}

func relativeNamPath(dir, namPath string) string {
	absNam := Resolve(dir, namPath)
	rel, err := filepath.Rel(dir, absNam)
	if err == nil && !strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel) {
		return filepath.ToSlash(filepath.Clean(rel))
	}
	return filepath.ToSlash(filepath.Base(absNam))
}

func descriptorMatchesNam(dir string, nam *odfr.NamFile, desc *ModelingDescriptor) bool {
	if nam == nil || desc == nil || desc.Version != modelingSchemaVersion || desc.ID == "" || desc.Name == "" {
		return false
	}
	if len(desc.Tasks) != len(nam.Tasks) {
		return false
	}
	for i, task := range nam.Tasks {
		if len(desc.Tasks[i].Spectra) != len(task.Spectra) {
			return false
		}
	}
	if strings.TrimSpace(desc.SourceNam) == "" {
		return false
	}
	namCanon, errA := CanonicalPath(Resolve(dir, nam.Path))
	srcCanon, errB := CanonicalPath(Resolve(dir, desc.SourceNam))
	if errA == nil && errB == nil {
		return namCanon == srcCanon
	}
	return normalizePathCase(relativeNamPath(dir, nam.Path)) == normalizePathCase(filepath.ToSlash(filepath.Clean(desc.SourceNam)))
}

func readModelingDescriptor(path string) (*ModelingDescriptor, []byte, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, err
	}
	var desc ModelingDescriptor
	if err := json.Unmarshal(data, &desc); err != nil {
		return nil, nil, fmt.Errorf("parse %s: %w", path, err)
	}
	if desc.Version != modelingSchemaVersion || desc.ID == "" || ValidateModelingName(desc.Name) != nil {
		return nil, nil, fmt.Errorf("invalid modeling descriptor %s", path)
	}
	return &desc, data, nil
}

// A copied directory retains the source ID and paths. Never silently turn
// it into a second editor for the source, or fall back to a legacy label.
func validateModelingPaths(dir, name string, desc *ModelingDescriptor) error {
	if normalizePathCase(name) != normalizePathCase(desc.Name) {
		return fmt.Errorf("modeling folder %q does not match descriptor %q", name, desc.Name)
	}
	base, err := CanonicalPath(dir)
	if err != nil {
		return err
	}
	root := ModelingDir(base, normalizePathCase(name))
	check := func(path string) error {
		if !filepath.IsLocal(path) {
			return fmt.Errorf("invalid modeling path %q", path)
		}
		local := normalizePathCase(filepath.Join(base, path))
		actual, err := CanonicalPath(Resolve(dir, path))
		if err != nil {
			return err
		}
		// Check both names, including symlinks, junctions and pending outputs.
		if !strings.HasPrefix(local, root+string(filepath.Separator)) || actual != local {
			return fmt.Errorf("path %q is not local to modeling %q", path, name)
		}
		return nil
	}
	if err := check(filepath.Join(ManagedRunsDir, name, ModelingDescriptorFile)); err != nil {
		return err
	}
	claimed := map[string]string{normalizePathCase(ModelingDescriptorPath(base, name)): "descriptor"}
	claim := func(path, role string) error {
		if path == "" {
			return nil
		}
		if err := check(path); err != nil {
			return err
		}
		key := normalizePathCase(filepath.Join(base, path))
		if prev, ok := claimed[key]; ok && (role == "output" || prev != role) {
			return fmt.Errorf("conflicting modeling path %q", path)
		}
		claimed[key] = role
		return nil
	}
	for _, task := range desc.Tasks {
		if err := claim(task.OdfIn, "odf"); err != nil {
			return err
		}
		if err := claim(task.OdfOut, "output"); err != nil {
			return err
		}
		for _, sp := range task.Spectra {
			if err := claim(sp.ParIn, "par"); err != nil {
				return err
			}
			for _, out := range []string{sp.ParOut, sp.SpecOut, sp.StartOut} {
				if err := claim(out, "output"); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

// Only correctly named folders can claim an ID. A plain copy must not
// prevent the original from opening.
func modelingIDCounts(dir string, entries []os.DirEntry) map[string]int {
	counts := make(map[string]int)
	for _, e := range entries {
		if !e.IsDir() || ValidateModelingName(e.Name()) != nil {
			continue
		}
		desc, _, err := readModelingDescriptor(ModelingDescriptorPath(dir, e.Name()))
		if err == nil && normalizePathCase(desc.Name) == normalizePathCase(e.Name()) {
			counts[desc.ID]++
		}
	}
	return counts
}

// LoadModeling looks up a managed modeling by name (case-insensitively on Windows).
func LoadModeling(dir string, nam *odfr.NamFile, name string) (*ModelingDescriptor, string, []byte, error) {
	if ValidateModelingName(name) != nil {
		return nil, "", nil, ErrModelingNotFound
	}
	runsRoot := filepath.Join(dir, ManagedRunsDir)
	entries, err := os.ReadDir(runsRoot)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, "", nil, ErrModelingNotFound
		}
		return nil, "", nil, err
	}
	want := normalizePathCase(name)
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		if normalizePathCase(entry.Name()) != want {
			continue
		}
		descPath := filepath.Join(runsRoot, entry.Name(), ModelingDescriptorFile)
		desc, raw, err := readModelingDescriptor(descPath)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil, "", nil, ErrModelingNotFound
			}
			return nil, "", nil, err
		}
		if err := validateModelingPaths(dir, entry.Name(), desc); err != nil {
			return nil, "", nil, err
		}
		if modelingIDCounts(dir, entries)[desc.ID] != 1 {
			return nil, "", nil, fmt.Errorf("non-unique modeling ID for %q", name)
		}
		if nam != nil && !descriptorMatchesNam(dir, nam, desc) {
			return nil, "", nil, ErrModelingNotFound
		}
		return desc, descPath, raw, nil
	}
	return nil, "", nil, ErrModelingNotFound
}

// DiscoverModelings returns all managed modelings matching this NAM under <dir>/runs/.
func DiscoverModelings(dir string, nam *odfr.NamFile) []*ModelingDescriptor {
	if nam == nil {
		return nil
	}
	runsRoot := filepath.Join(dir, ManagedRunsDir)
	entries, err := os.ReadDir(runsRoot)
	if err != nil {
		return nil
	}
	counts := modelingIDCounts(dir, entries)
	var found []*ModelingDescriptor
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		if ValidateModelingName(entry.Name()) != nil {
			continue
		}
		descPath := filepath.Join(runsRoot, entry.Name(), ModelingDescriptorFile)
		desc, _, err := readModelingDescriptor(descPath)
		if err != nil {
			continue
		}
		if counts[desc.ID] != 1 || validateModelingPaths(dir, entry.Name(), desc) != nil {
			continue
		}
		if descriptorMatchesNam(dir, nam, desc) {
			found = append(found, desc)
		}
	}
	sort.Slice(found, func(i, j int) bool {
		return strings.ToLower(found[i].Name) < strings.ToLower(found[j].Name)
	})
	return found
}

// ResolveRunTarget resolves effective inputs, outputs, and start DAT paths for
// base (""), a managed modeling under runs/<name>/, or a legacy label.
func ResolveRunTarget(dir string, nam *odfr.NamFile, label string) (*RunTarget, error) {
	if nam == nil {
		return nil, errors.New("missing NAM file")
	}
	if err := ValidateLabel(label); err != nil {
		return nil, err
	}
	multiple := SpectrumCount(nam) > 1
	if label == "" {
		eff, err := ApplyLabel(nam, "")
		if err != nil {
			return nil, err
		}
		starts := make([][]string, len(nam.Tasks))
		for i, task := range nam.Tasks {
			starts[i] = make([]string, len(task.Spectra))
			for j, spec := range task.Spectra {
				starts[i][j] = StartPath(spec, eff.Tasks[i].Spectra[j], "", multiple)
			}
		}
		return &RunTarget{
			Label:      "",
			Effective:  eff,
			StartPaths: starts,
		}, nil
	}
	desc, descPath, _, err := LoadModeling(dir, nam, label)
	if err == nil && desc != nil {
		eff, err := ApplyLabel(nam, "")
		if err != nil {
			return nil, err
		}
		starts := make([][]string, len(eff.Tasks))
		for i := range eff.Tasks {
			task := &eff.Tasks[i]
			dt := desc.Tasks[i]
			task.OdfIn = dt.OdfIn
			task.OdfOut = dt.OdfOut
			starts[i] = make([]string, len(task.Spectra))
			for j := range task.Spectra {
				sp := &task.Spectra[j]
				ds := dt.Spectra[j]
				sp.ParIn = ds.ParIn
				sp.ParOut = ds.ParOut
				sp.SpecOut = ds.SpecOut
				starts[i][j] = ds.StartOut
			}
		}
		return &RunTarget{
			Label:          desc.Name,
			ModelID:        desc.ID,
			Managed:        true,
			Descriptor:     desc,
			DescriptorPath: descPath,
			Effective:      eff,
			StartPaths:     starts,
		}, nil
	}
	if err != nil && !errors.Is(err, ErrModelingNotFound) {
		return nil, err
	}
	// Legacy flat/subdir label (outputs redirected via ApplyLabel, inputs stay root).
	eff, err := ApplyLabel(nam, label)
	if err != nil {
		return nil, err
	}
	starts := make([][]string, len(nam.Tasks))
	for i, task := range nam.Tasks {
		starts[i] = make([]string, len(task.Spectra))
		for j, spec := range task.Spectra {
			starts[i][j] = StartPath(spec, eff.Tasks[i].Spectra[j], label, multiple)
		}
	}
	return &RunTarget{
		Label:      label,
		Legacy:     true,
		Effective:  eff,
		StartPaths: starts,
	}, nil
}

// CheckModelingNameAvailable verifies that name does not collide (case-insensitively
// on Windows) with any existing entry under <dir>/runs/ or any saved legacy label.
func CheckModelingNameAvailable(dir string, nam *odfr.NamFile, name string) error {
	if err := ValidateModelingName(name); err != nil {
		return err
	}
	want := normalizePathCase(name)
	runsRoot := filepath.Join(dir, ManagedRunsDir)
	if entries, err := os.ReadDir(runsRoot); err == nil {
		for _, entry := range entries {
			if normalizePathCase(entry.Name()) == want {
				return fmt.Errorf("%w: %q", ErrModelingExists, name)
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	for _, existing := range legacyLabels(dir, nam) {
		if normalizePathCase(existing) == want {
			return fmt.Errorf("%w: %q", ErrModelingExists, name)
		}
	}
	return nil
}

// PlanModeling computes deterministic, collision-free relative paths inside
// runs/<name>/ for all editable inputs and outputs while preserving shared
// physical PAR/ODF references across slots/tasks (ADR-0006).
func PlanModeling(dir string, baseNam, sourceEffective *odfr.NamFile, name string, origin ModelingOrigin) (*ModelingDescriptor, error) {
	if err := CheckModelingNameAvailable(dir, baseNam, name); err != nil {
		return nil, err
	}
	if sourceEffective == nil {
		sourceEffective = baseNam
	}
	id, err := newModelingID()
	if err != nil {
		return nil, err
	}
	if origin.CreatedAt == "" {
		origin.CreatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	if origin.Kind == "" {
		origin.Kind = "draft"
	}

	prefix := filepath.ToSlash(filepath.Join(ManagedRunsDir, name))
	claimed := map[string]bool{
		normalizePathCase(prefix + "/" + ModelingDescriptorFile): true,
	}

	// Strip any previous runs/<old>/ prefix so branching a branch keeps flat paths.
	stripManagedPrefix := func(rel string) string {
		rel = filepath.ToSlash(filepath.Clean(rel))
		if strings.HasPrefix(strings.ToLower(rel), ManagedRunsDir+"/") {
			rest := rel[len(ManagedRunsDir)+1:]
			if _, after, ok := strings.Cut(rest, "/"); ok && after != "" {
				return after
			}
		}
		return rel
	}

	allocate := func(rawPath, fallback string) string {
		candidate := ""
		if strings.TrimSpace(rawPath) != "" {
			abs := Resolve(dir, rawPath)
			if rel, err := filepath.Rel(dir, abs); err == nil && !strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel) {
				candidate = stripManagedPrefix(rel)
			} else {
				candidate = filepath.Base(abs)
			}
		}
		if candidate == "" || candidate == "." || candidate == ".." {
			candidate = fallback
		}
		candidate = filepath.ToSlash(filepath.Clean(candidate))
		full := prefix + "/" + candidate
		if !claimed[normalizePathCase(full)] {
			claimed[normalizePathCase(full)] = true
			return full
		}
		ext := filepath.Ext(candidate)
		base := strings.TrimSuffix(candidate, ext)
		for n := 2; ; n++ {
			next := fmt.Sprintf("%s/%s_%d%s", prefix, base, n, ext)
			if !claimed[normalizePathCase(next)] {
				claimed[normalizePathCase(next)] = true
				return next
			}
		}
	}

	parBySource := map[string]string{}
	odfBySource := map[string]string{}

	canonicalSourceKey := func(raw string) string {
		abs := Resolve(dir, raw)
		if key, err := CanonicalPath(abs); err == nil {
			return key
		}
		return normalizePathCase(filepath.Clean(abs))
	}

	tasks := make([]ModelingTaskPaths, len(baseNam.Tasks))
	multiple := SpectrumCount(baseNam) > 1

	// Pass 1: allocate all inputs first (preserving shared physical files across slots/tasks).
	for i, baseTask := range baseNam.Tasks {
		srcTask := sourceEffective.Tasks[i]
		mt := ModelingTaskPaths{
			Spectra: make([]ModelingSpectrumPaths, len(baseTask.Spectra)),
		}
		if strings.TrimSpace(srcTask.OdfIn) != "" {
			key := canonicalSourceKey(srcTask.OdfIn)
			if existing, ok := odfBySource[key]; ok {
				mt.OdfIn = existing
			} else {
				fallback := fmt.Sprintf("task%d_ODF.par", i+1)
				if len(baseNam.Tasks) == 1 {
					fallback = "ODF.par"
				}
				dest := allocate(srcTask.OdfIn, fallback)
				odfBySource[key] = dest
				mt.OdfIn = dest
			}
		}
		for j, baseSpec := range baseTask.Spectra {
			srcSpec := srcTask.Spectra[j]
			if strings.TrimSpace(srcSpec.ParIn) != "" {
				key := canonicalSourceKey(srcSpec.ParIn)
				if existing, ok := parBySource[key]; ok {
					mt.Spectra[j].ParIn = existing
				} else {
					fallback := "start.par"
					if multiple {
						fallback = fmt.Sprintf("task%d_spec%d_start.par", i+1, j+1)
					}
					dest := allocate(srcSpec.ParIn, fallback)
					parBySource[key] = dest
					mt.Spectra[j].ParIn = dest
				}
			}
			_ = baseSpec
		}
		tasks[i] = mt
	}

	// Pass 2: allocate all outputs (guaranteed disjoint from inputs and descriptor).
	for i, baseTask := range baseNam.Tasks {
		mt := &tasks[i]
		if strings.TrimSpace(baseTask.OdfOut) != "" {
			fallback := fmt.Sprintf("task%d_ODFres.par", i+1)
			if len(baseNam.Tasks) == 1 {
				fallback = "ODFres.par"
			}
			mt.OdfOut = allocate(baseTask.OdfOut, fallback)
		}
		for j, baseSpec := range baseTask.Spectra {
			ms := &mt.Spectra[j]
			if strings.TrimSpace(baseSpec.ParOut) != "" {
				fallback := "res.par"
				if multiple {
					fallback = fmt.Sprintf("task%d_spec%d_res.par", i+1, j+1)
				}
				ms.ParOut = allocate(baseSpec.ParOut, fallback)
			}
			if strings.TrimSpace(baseSpec.SpecOut) != "" {
				fallback := "res.dat"
				if multiple {
					fallback = fmt.Sprintf("task%d_spec%d_res.dat", i+1, j+1)
				}
				ms.SpecOut = allocate(baseSpec.SpecOut, fallback)
				ext := filepath.Ext(ms.SpecOut)
				startCandidate := strings.TrimSuffix(ms.SpecOut, ext) + "_start.dat"
				ms.StartOut = allocate(strings.TrimPrefix(startCandidate, prefix+"/"), fmt.Sprintf("task%d_spec%d_start.dat", i+1, j+1))
			} else {
				baseName := fallbackStartBase(baseSpec)
				fallback := baseName + "_start.dat"
				if multiple {
					fallback = fmt.Sprintf("task%d_%s_start.dat", i+1, baseName)
				}
				ms.StartOut = allocate(fallback, fallback)
			}
		}
	}

	return &ModelingDescriptor{
		Version:   modelingSchemaVersion,
		ID:        id,
		Name:      name,
		SourceNam: relativeNamPath(dir, baseNam.Path),
		Origin:    origin,
		Tasks:     tasks,
	}, nil
}

// ComputeTargetRevision computes the exact editor revision hash for base ("")
// or a managed modeling target so SaveWorkspace and staged runs agree byte-for-byte.
func ComputeTargetRevision(dir string, baseNam *odfr.NamFile, target *RunTarget) (string, error) {
	if baseNam == nil {
		return "", nil
	}
	eff := baseNam
	if target != nil && target.Effective != nil {
		eff = target.Effective
	}
	hash := sha256.New()
	record := func(path string, data []byte, err error) {
		fmt.Fprintf(hash, "%d:%s:%t:%d:", len(path), path, err == nil, len(data))
		hash.Write(data)
	}
	record(baseNam.Path, baseNam.Source, nil)
	if target != nil && target.Managed && target.DescriptorPath != "" {
		descData, err := os.ReadFile(target.DescriptorPath)
		record(target.DescriptorPath, descData, err)
	}
	for _, nt := range eff.Tasks {
		var firstPar *odfr.ParFile
		for i, sp := range nt.Spectra {
			path := Resolve(dir, sp.ParIn)
			data, readErr := os.ReadFile(path)
			var parsed *odfr.ParFile
			if readErr == nil {
				parsed, readErr = odfr.ParsePar(path, data)
			}
			if i == 0 {
				firstPar = parsed
			}
			record(path, data, readErr)
		}
		if firstPar != nil {
			path := Resolve(dir, nt.OdfIn)
			data, readErr := os.ReadFile(path)
			if readErr == nil {
				_, readErr = odfr.ParseOdf(path, data, nt.Spectra[0].OdfType, len(firstPar.Sites))
			}
			record(path, data, readErr)
		}
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}
