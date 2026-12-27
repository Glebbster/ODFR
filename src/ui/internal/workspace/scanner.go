// Package workspace discovers calculation inputs and maps user-visible runs
// to the corresponding ODFR files.
package workspace

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"odfr-ui/internal/odfr"
)

const CanonicalNam = "namODFR.nam"

type Snapshot struct {
	Dir      string        `json:"dir"`
	NamFiles []string      `json:"namFiles"`
	Nam      *odfr.NamFile `json:"nam"`
	Files    []FileStatus  `json:"files"`
	Labels   []string      `json:"labels"`
	Scan     *InitScan     `json:"scan"`
}

type FileStatus struct {
	Task     int    `json:"task"`
	Spectrum int    `json:"spectrum"`
	Role     string `json:"role"`
	Path     string `json:"path"`
	Exists   bool   `json:"exists"`
}

type InitScan struct {
	Dir     string        `json:"dir"`
	Spectra []string      `json:"spectra"`
	Pars    []string      `json:"pars"`
	Odfs    []string      `json:"odfs"`
	Weights []string      `json:"weights"`
	Draft   *odfr.NamFile `json:"draft"`
}

type CreateRequest struct {
	Dir string       `json:"dir"`
	Nam odfr.NamFile `json:"nam"`
}

func Resolve(dir, path string) string {
	path = filepath.FromSlash(path)
	if filepath.IsAbs(path) {
		return filepath.Clean(path)
	}
	return filepath.Join(dir, path)
}

func Open(dir, selectedNam string) (*Snapshot, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(dir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		if !strings.EqualFold(filepath.Ext(dir), ".nam") || selectedNam != "" {
			return nil, fmt.Errorf("%s is not a workspace directory", dir)
		}
		selectedNam, dir = filepath.Base(dir), filepath.Dir(dir)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	result := &Snapshot{Dir: dir, NamFiles: []string{}, Files: []FileStatus{}, Labels: []string{}}
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(filepath.Ext(entry.Name()), ".nam") {
			result.NamFiles = append(result.NamFiles, entry.Name())
		}
	}
	var recovery *SolverNam
	if selectedNam == "" || sameCanonicalPath(dir, selectedNam) {
		recovery, err = findSolverNam(dir, entries)
		if err != nil {
			return nil, err
		}
		if recovery != nil && recovery.original.Kind == "absent" {
			result.NamFiles = slices.DeleteFunc(result.NamFiles, func(path string) bool {
				return sameCanonicalPath(dir, path)
			})
		}
	}
	if selectedNam == "" && len(result.NamFiles) > 0 {
		selectedNam = result.NamFiles[0]
		for _, path := range result.NamFiles {
			if strings.EqualFold(path, CanonicalNam) {
				selectedNam = path
				break
			}
		}
	}
	if selectedNam == "" {
		result.Scan, err = Scan(dir)
		return result, err
	}
	if !strings.EqualFold(filepath.Ext(selectedNam), ".nam") {
		return nil, fmt.Errorf("%s is not a .nam file", selectedNam)
	}
	path := Resolve(dir, selectedNam)
	if recovery != nil && sameCanonicalPath(dir, path) {
		var data []byte
		data, err = recovery.readOriginal()
		if err == nil {
			result.Nam, err = odfr.ParseNam(path, data)
		}
	} else {
		result.Nam, err = odfr.ReadNam(path)
	}
	if err != nil {
		return nil, err
	}
	result.Files = Files(dir, result.Nam)
	result.Labels = Labels(dir, result.Nam)
	return result, nil
}

func Files(dir string, nam *odfr.NamFile) []FileStatus {
	files := []FileStatus{}
	add := func(task, spectrum int, role, path string) {
		info, err := os.Stat(Resolve(dir, path))
		exists := path != "" && err == nil && info.Mode().IsRegular()
		files = append(files, FileStatus{Task: task, Spectrum: spectrum, Role: role, Path: path, Exists: exists})
	}
	for i, task := range nam.Tasks {
		add(i+1, 0, "odfIn", task.OdfIn)
		add(i+1, 0, "odfOut", task.OdfOut)
		for j, spectrum := range task.Spectra {
			add(i+1, j+1, "parIn", spectrum.ParIn)
			add(i+1, j+1, "parOut", spectrum.ParOut)
			add(i+1, j+1, "specIn", spectrum.SpecIn)
			add(i+1, j+1, "specOut", spectrum.SpecOut)
		}
	}
	for _, path := range []string{"weight", "weight.dat"} {
		if info, err := os.Stat(Resolve(dir, path)); err == nil && info.Mode().IsRegular() {
			add(0, 0, "weight", path)
		}
	}
	return files
}

func Scan(dir string) (*InitScan, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	scan := &InitScan{Dir: dir, Spectra: []string{}, Pars: []string{},
		Odfs: []string{}, Weights: []string{}}
	err = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		name := strings.ToLower(entry.Name())
		if entry.IsDir() {
			if path != dir && (strings.HasPrefix(name, ".") || strings.HasPrefix(name, "result_") ||
				name == "outputs" || name == "optimization_steps") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "temp ") {
			return nil
		}
		relative, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		relative = filepath.ToSlash(relative)
		switch {
		case strings.HasSuffix(name, ".esr"):
			scan.Spectra = append(scan.Spectra, relative)
		case strings.HasSuffix(name, ".par") && strings.HasPrefix(name, "odf"):
			scan.Odfs = append(scan.Odfs, relative)
		case strings.HasSuffix(name, ".par"):
			scan.Pars = append(scan.Pars, relative)
		case name == "weight" || name == "weight.dat":
			scan.Weights = append(scan.Weights, relative)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	scan.Draft = draftNam(scan)
	return scan, nil
}

func draftNam(scan *InitScan) *odfr.NamFile {
	task := odfr.NamTask{Index: 1, OdfIn: "ODF.par", OdfOut: "Result_ODF/ODFres.par", Spectra: []odfr.NamSpectrum{}}
	if len(scan.Odfs) == 1 {
		task.OdfIn = scan.Odfs[0]
	} else {
		for _, path := range scan.Odfs {
			if strings.EqualFold(path, "ODF.par") {
				task.OdfIn = path
				break
			}
		}
	}
	for _, esr := range scan.Spectra {
		base := stem(esr)
		var matches []string
		for _, par := range scan.Pars {
			if strings.EqualFold(stem(par), base) {
				matches = append(matches, par)
			}
		}
		var input string
		if len(matches) == 1 {
			input = matches[0]
		} else if len(scan.Spectra) == 1 && len(scan.Pars) == 1 {
			input = scan.Pars[0]
		}
		task.Spectra = append(task.Spectra, odfr.NamSpectrum{ParIn: input, SpecIn: esr,
			ParOut: "Result_params/" + base + ".par", SpecOut: "Result_data/" + base + ".dat"})
	}
	return &odfr.NamFile{Path: Resolve(scan.Dir, CanonicalNam), Tasks: []odfr.NamTask{task}}
}

// Create writes the selected draft and generates missing ODF inputs. Existing
// ODF files and the canonical NAM are protected from accidental replacement.
func Create(req CreateRequest) (*Snapshot, error) {
	dir, err := filepath.Abs(req.Dir)
	if err != nil {
		return nil, err
	}
	nam := req.Nam
	nam.Path = Resolve(dir, CanonicalNam)
	unlock, err := Lock(dir)
	if err != nil {
		return nil, err
	}
	defer unlock()
	if err := RecoverSolverNam(dir); err != nil {
		return nil, err
	}
	if _, err := os.Lstat(nam.Path); err == nil {
		return nil, fmt.Errorf("%s already exists", nam.Path)
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if len(nam.Tasks) == 0 {
		return nil, errors.New("select at least one task")
	}
	data, err := odfr.MarshalNam(&nam)
	if err != nil {
		return nil, err
	}
	type odfInput struct {
		kind  int
		sites int
		data  []byte
	}
	planned := map[string]odfInput{}
	for _, task := range nam.Tasks {
		if len(task.Spectra) == 0 || task.OdfIn == "" || task.OdfOut == "" {
			return nil, errors.New("select spectra and both ODF paths for each task")
		}
		for _, spectrum := range task.Spectra {
			if spectrum.ParOut == "" || spectrum.SpecOut == "" || spectrum.OdfType < 0 || spectrum.OdfType > 3 {
				return nil, errors.New("select both output paths and an ODF type from 0 to 3 for each spectrum")
			}
			for _, input := range []string{spectrum.ParIn, spectrum.SpecIn} {
				if input == "" || !regularFile(Resolve(dir, input)) {
					return nil, fmt.Errorf("select an existing input file for %q", input)
				}
			}
		}
		path := Resolve(dir, task.OdfIn)
		if regularFile(path) {
			continue
		}
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("ODF input %s is inaccessible or not a file", path)
		}
		relative, err := filepath.Rel(dir, path)
		if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			return nil, fmt.Errorf("missing ODF input %s is outside %s", path, dir)
		}
		first := task.Spectra[0]
		par, err := odfr.ReadPar(Resolve(dir, first.ParIn))
		if err != nil {
			return nil, err
		}
		if previous, ok := planned[path]; ok {
			if first.OdfType != previous.kind || len(par.Sites) != previous.sites {
				return nil, fmt.Errorf("incompatible tasks share the missing ODF input %s", path)
			}
			continue
		}
		model := odfr.MinimalOdf(first.OdfType, len(par.Sites))
		model.Path = path
		contents, err := odfr.MarshalOdf(model)
		if err != nil {
			return nil, err
		}
		planned[path] = odfInput{first.OdfType, len(par.Sites), contents}
	}
	var created []string
	rollback := true
	defer func() {
		if rollback {
			for _, path := range created {
				_ = os.Remove(path)
			}
		}
	}()
	write := func(path string, contents []byte) error {
		f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err != nil {
			return err
		}
		created = append(created, path)
		_, err = f.Write(contents)
		return errors.Join(err, f.Close())
	}
	for path, entry := range planned {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, err
		}
		if err := write(path, entry.data); err != nil {
			return nil, err
		}
	}
	if err := write(nam.Path, data); err != nil {
		return nil, err
	}
	snapshot, err := Open(dir, CanonicalNam)
	rollback = err != nil
	return snapshot, err
}

func regularFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func sortedLabels(found map[string]bool) []string {
	results := make([]string, 0, len(found))
	for label := range found {
		results = append(results, label)
	}
	slices.Sort(results)
	return results
}
