package runner

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

type ValidationKind string

const (
	ValidationMissingInput       ValidationKind = "missing_input"
	ValidationReversedField      ValidationKind = "reversed_field"
	ValidationInvalidLabel       ValidationKind = "invalid_label"
	ValidationEmptyOutputs       ValidationKind = "empty_outputs"
	ValidationInvalidFitKcontrol ValidationKind = "invalid_fit_kcontrol"
)

// ValidationError identifies the first actionable problem in a solver input.
// Task and spectrum are one-based. Spectrum is zero for task-wide problems.
type ValidationError struct {
	Kind       ValidationKind
	Task       int
	Spectrum   int
	Role       string
	Path       string
	Label      string
	OutputKind string
	Kcontrol   int
	message    string
}

func (e *ValidationError) Error() string { return e.message }

func validateInputs(dir string, nam *odfr.NamFile) error {
	if len(nam.Tasks) == 0 {
		return errors.New("the NAM has no tasks")
	}
	for i, task := range nam.Tasks {
		if len(task.Spectra) == 0 {
			return fmt.Errorf("task %d has no spectra", i+1)
		}
	}
	var first workspace.FileStatus
	var missing []string
	for _, file := range workspace.Files(dir, nam) {
		if !file.Exists && (file.Role == "specIn" || file.Role == "parIn") {
			if len(missing) == 0 {
				first = file
			}
			missing = append(missing, fmt.Sprintf("task %d spectrum %d: %s %q", file.Task, file.Spectrum, file.Role, file.Path))
		}
	}
	if len(missing) > 0 {
		return &ValidationError{
			Kind: ValidationMissingInput, Task: first.Task, Spectrum: first.Spectrum, Role: first.Role, Path: first.Path,
			message: "missing solver inputs: " + strings.Join(missing, ", "),
		}
	}
	return nil
}

// choiceExp.for scans towards higher experimental fields. A reversed scan can
// make its interpolation loops read beyond the Fortran arrays.
func validateExperimentalFieldOrder(dir string, inputs, original *odfr.NamFile) error {
	for i, task := range inputs.Tasks {
		first, err := odfr.ReadPar(workspace.Resolve(dir, task.Spectra[0].ParIn))
		if err != nil {
			return err
		}
		for j, spec := range task.Spectra {
			curve, err := odfr.ReadESR(workspace.Resolve(dir, spec.SpecIn), first.ShiftExp, first.KeySpExp)
			if err != nil {
				return err
			}
			if !sort.Float64sAreSorted(curve.Hexp) {
				path := original.Tasks[i].Spectra[j].SpecIn
				return &ValidationError{
					Kind: ValidationReversedField, Task: i + 1, Spectrum: j + 1, Path: path,
					message: fmt.Sprintf("task %d spectrum %d: %s: experimental field must increase for ODFR; reorder the field and intensity rows together", i+1, j+1, path),
				}
			}
		}
	}
	return nil
}

func validateFitModes(dir string, inputs, original *odfr.NamFile) error {
	for i, task := range inputs.Tasks {
		par, err := odfr.ReadPar(workspace.Resolve(dir, task.Spectra[0].ParIn))
		if err != nil {
			return err
		}
		if par.Kcontrol != 0 && par.Kcontrol != 3 {
			path := original.Tasks[i].Spectra[0].ParIn
			return &ValidationError{
				Kind: ValidationInvalidFitKcontrol, Task: i + 1, Path: path, Kcontrol: par.Kcontrol,
				message: fmt.Sprintf("task %d: %s has Kcontrol=%d; save Kcontrol=0 (MINPACK) or Kcontrol=3 (NL2SOL) to fit",
					i+1, path, par.Kcontrol),
			}
		}
	}
	return nil
}

func validateFitOutputs(nam *odfr.NamFile) error {
	for i, task := range nam.Tasks {
		needOdfOut := false
		for j, sp := range task.Spectra {
			missingPar, missingSpec := strings.TrimSpace(sp.ParOut) == "", strings.TrimSpace(sp.SpecOut) == ""
			if missingPar || missingSpec {
				var kind string
				switch {
				case missingPar && missingSpec:
					kind = "ParOut/SpecOut"
				case missingPar:
					kind = "ParOut"
				default:
					kind = "SpecOut"
				}
				return &ValidationError{
					Kind: ValidationEmptyOutputs, Task: i + 1, Spectrum: j + 1, OutputKind: kind,
					message: fmt.Sprintf("task %d spectrum %d: output paths (ParOut/SpecOut) are empty in NAM; set output filenames on the Workspace tab before fitting", i+1, j+1),
				}
			}
			if sp.OdfType >= 2 {
				needOdfOut = true
			}
		}
		if needOdfOut && strings.TrimSpace(task.OdfOut) == "" {
			return &ValidationError{
				Kind: ValidationEmptyOutputs, Task: i + 1, OutputKind: "OdfOut",
				message: fmt.Sprintf("task %d: ODF output path (OdfOut) is empty in NAM; set an output filename on the Workspace tab before fitting", i+1),
			}
		}
	}
	return nil
}

func (files runFiles) stage(name string) string {
	return filepath.Join(files.path, name)
}

func (files runFiles) stageRelative(name string) string {
	if files.nam == nil {
		return name
	}
	return filepath.ToSlash(filepath.Join(filepath.Base(files.path), name))
}

func (files runFiles) writeNam(nam *odfr.NamFile) error {
	tmp := *nam
	tmp.Encoding = "utf-8"
	data, err := odfr.MarshalNam(&tmp)
	if err != nil {
		return err
	}
	native, err := solverEncoding(string(data))
	if err != nil {
		// Solver paths already have encodable aliases. Any unrepresentable
		// characters here can be removed along with source comments and labels.
		tmp.Source = nil
		data, err = odfr.MarshalNam(&tmp)
		if err != nil {
			return err
		}
		native, err = solverEncoding(string(data))
		if err != nil {
			return fmt.Errorf("encode solver NAM: %w", err)
		}
	}
	if files.nam != nil {
		return files.nam.Write(native)
	}
	return config.AtomicWrite(files.stage(workspace.CanonicalNam), native, 0o600)
}

func copyAtomic(source, target string) error {
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.CreateTemp(filepath.Dir(target), ".odfr-write-*")
	if err != nil {
		return err
	}
	defer os.Remove(output.Name())
	_, copyErr := io.Copy(output, input)
	if err := errors.Join(copyErr, output.Close()); err != nil {
		return err
	}
	return os.Rename(output.Name(), target)
}

func (files runFiles) nativeInput(path, alias string) (string, error) {
	absolute := workspace.Resolve(files.dir, path)
	if _, err := solverEncoding(path); err == nil {
		return path, nil
	}
	if err := copyAtomic(absolute, files.stage(alias)); err != nil {
		return "", err
	}
	return files.stageRelative(alias), nil
}

func (files runFiles) guiNam(nam *odfr.NamFile, target *workspace.RunTarget, inputs *odfr.NamFile, calc, start bool) (*odfr.NamFile, []publication, error) {
	labeled := target.Effective
	run, err := workspace.ApplyLabel(inputs, "")
	if err != nil {
		return nil, nil, err
	}
	var outputs []publication
	phase := "r"
	if start {
		phase = "s"
	}
	for i := range run.Tasks {
		r, l := &run.Tasks[i], &labeled.Tasks[i]
		firstPar, err := odfr.ReadPar(files.stage(r.Spectra[0].ParIn))
		if err != nil {
			return nil, nil, err
		}
		// Kcontrol=2 can initialise a fresh task. A later Calc only refreshes
		// its start curves, even when just part of the old result survives.
		taskBegin := len(outputs)
		publishFinal := !start && (!calc || firstPar.Kcontrol == 2)
		alias := fmt.Sprintf("%s%d", phase, i+1)
		if calc && firstPar.Kcontrol != 2 {
			firstPar.Kcontrol = 2
			data, err := odfr.MarshalPar(firstPar)
			if err != nil {
				return nil, nil, err
			}
			r.Spectra[0].ParIn = alias + "i.par"
			if err := os.WriteFile(files.stage(r.Spectra[0].ParIn), data, 0o600); err != nil {
				return nil, nil, err
			}
		}
		r.OdfOut = alias + "o.par"
		if publishFinal && strings.TrimSpace(l.OdfOut) != "" {
			outputs = append(outputs, publication{from: files.stage(r.OdfOut), to: workspace.Resolve(files.dir, l.OdfOut),
				format: outputODF, odfType: r.Spectra[0].OdfType, siteCount: len(firstPar.Sites)})
			outputs = append(outputs, auxiliaryOutputs(files.path, files.dir, r.OdfOut, l.OdfOut, target.Managed)...)
		}
		for j := range r.Spectra {
			rs, ls := &r.Spectra[j], l.Spectra[j]
			spec := fmt.Sprintf("%s-%d", alias, j+1)
			rs.ParOut = spec + ".par"
			rs.SpecOut = spec + ".dat"
			var datHeader []byte
			if ls.ParIn != rs.ParIn || ls.SpecIn != rs.SpecIn || l.OdfIn != r.OdfIn {
				datHeader = []byte(fmt.Sprintf(" %-15s, %-15s, %-15s, %-15s",
					"ODFR5", ls.SpecIn, ls.ParIn, l.OdfIn))
			}
			addDat := func(destination string, preview bool) {
				if strings.TrimSpace(destination) == "" {
					return
				}
				outputs = append(outputs, publication{from: files.stage(rs.SpecOut), to: workspace.Resolve(files.dir, destination),
					format: outputSpectrum, header: datHeader, preview: preview})
			}
			if start || calc {
				addDat(target.StartPath(i, j), true)
			}
			if publishFinal {
				if strings.TrimSpace(ls.ParOut) != "" {
					output := publication{from: files.stage(rs.ParOut), to: workspace.Resolve(files.dir, ls.ParOut), format: outputPAR}
					if j == 0 {
						output.siteCount = len(firstPar.Sites)
					}
					outputs = append(outputs, output)
				}
				addDat(ls.SpecOut, false)
			}
		}
		if calc && publishFinal {
			taskOutputs := outputs[taskBegin:]
			for _, file := range taskOutputs {
				if file.preview {
					continue
				}
				_, err := os.Lstat(file.to)
				if errors.Is(err, os.ErrNotExist) {
					continue
				}
				if err != nil {
					return nil, nil, err
				}
				// Do not splice a new PAR or ODF into an older spectrum series.
				taskOutputs = slices.DeleteFunc(taskOutputs, func(p publication) bool { return !p.preview })
				outputs = outputs[:taskBegin+len(taskOutputs)]
				break
			}
		}
	}
	return run, outputs, nil
}

// ODFwrite prefixes the relative path with G and the site number in native runs;
// for managed modelings (and absolute paths), place G1..G9 alongside the target basename.
func auxiliaryOutputs(stageDir, dir, stage, target string, keepInDir bool) []publication {
	out := make([]publication, 0, 9)
	for site := 1; site <= 9; site++ {
		prefix := fmt.Sprintf("G%d", site)
		destination := prefix + target
		if keepInDir || filepath.IsAbs(target) {
			destination = filepath.Join(filepath.Dir(target), prefix+filepath.Base(target))
		}
		out = append(out, publication{from: workspace.Resolve(stageDir, prefix+stage),
			to: workspace.Resolve(dir, destination), optional: true})
	}
	return out
}

func (m *Manager) runNative(ctx context.Context, active *activeRun, files runFiles, nam *odfr.NamFile,
	command []string, steps bool, emit func(Event)) (int, error) {
	run, err := workspace.ApplyLabel(nam, "")
	if err != nil {
		return -1, err
	}
	type expectedOutput struct {
		path   string
		before os.FileInfo
	}
	var expected []expectedOutput
	var moved []publication
	var inactive bool
	prepareOutput := func(path, alias string, odf bool) (string, error) {
		target := workspace.Resolve(files.dir, path)
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return "", err
		}
		execution := target
		if _, err := solverEncoding(path); err != nil {
			execution = files.stage(alias)
			moved = append(moved, publication{from: execution, to: target})
			stage := files.stageRelative(alias)
			if odf {
				moved = append(moved, auxiliaryOutputs(files.dir, files.dir, stage, path, false)...)
			}
			path = stage
		}
		previous, _ := os.Stat(execution)
		if !inactive {
			expected = append(expected, expectedOutput{execution, previous})
		}
		return path, nil
	}
	for i := range run.Tasks {
		task := &run.Tasks[i]
		par, err := odfr.ReadPar(workspace.Resolve(files.dir, task.Spectra[0].ParIn))
		if err != nil {
			return -1, err
		}
		inactive = inactive || par.Kcontrol == 1
		alias := fmt.Sprintf("native-task-%d", i+1)
		task.OdfIn, err = files.nativeInput(task.OdfIn, alias+"-odf-in.par")
		if err != nil {
			return -1, err
		}
		task.OdfOut, err = prepareOutput(task.OdfOut, alias+"-odf-out.par", true)
		if err != nil {
			return -1, err
		}
		for j := range task.Spectra {
			spectrum := &task.Spectra[j]
			spec := fmt.Sprintf("%s-%d", alias, j+1)
			spectrum.ParIn, err = files.nativeInput(spectrum.ParIn, spec+"-in.par")
			if err != nil {
				return -1, err
			}
			spectrum.SpecIn, err = files.nativeInput(spectrum.SpecIn, spec+"-in.esr")
			if err != nil {
				return -1, err
			}
			spectrum.ParOut, err = prepareOutput(spectrum.ParOut, spec+"-out.par", false)
			if err != nil {
				return -1, err
			}
			spectrum.SpecOut, err = prepareOutput(spectrum.SpecOut, spec+"-out.dat", false)
			if err != nil {
				return -1, err
			}
		}
	}
	if err := files.writeNam(run); err != nil {
		return -1, err
	}
	code, err := m.execute(ctx, active, files.dir, command, steps, true, spectraPerTask(run), emit)
	if err != nil {
		return code, err
	}
	if stopped, _ := m.stopped(active); !stopped {
		for _, output := range expected {
			info, err := os.Stat(output.path)
			if err != nil || !info.Mode().IsRegular() || info.Size() == 0 ||
				(output.before != nil && info.ModTime().Equal(output.before.ModTime()) && info.Size() == output.before.Size()) {
				return code, fmt.Errorf("ODFR5 did not write %s. See the run log", output.path)
			}
		}
	}
	for _, output := range moved {
		if _, err := os.Stat(output.from); errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err := os.MkdirAll(filepath.Dir(output.to), 0o755); err != nil {
			return code, err
		}
		if err := copyAtomic(output.from, output.to); err != nil {
			return code, err
		}
	}
	return code, nil
}

func signalStop(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", path)
	}
	if data, err := os.ReadFile(path); err == nil && bytes.Equal(bytes.TrimSpace(data), []byte("1")) {
		return nil
	}
	return config.AtomicWrite(path, []byte("1\n"), info.Mode().Perm())
}
