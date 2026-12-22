package workspace

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"odfr-ui/internal/odfr"
)

const (
	synthesisTruthName = "synth_truth.par"
	synthesisMetaName  = "synth_meta.json"
	synthesisESRHeader = "# Synthetic EPR spectrum (ODFR5-UI)"
)

type ExportSyntheticRequest struct {
	Dir         string               `json:"dir"`
	NamPath     string               `json:"namPath"`
	Task        int                  `json:"task"`
	Spectrum    int                  `json:"spectrum"`
	Par         odfr.ParFile         `json:"par"`
	FreqGHz     float64              `json:"freqGHz,omitempty"`
	HMod        []float64            `json:"hMod"`
	SModTotal   []float64            `json:"sModTotal"`
	Distortions SynthesisDistortions `json:"distortions"`
	TargetMode  string               `json:"targetMode"`
	SubdirName  string               `json:"subdirName"`
	NewFilename string               `json:"newFilename"`
	StarterMode string               `json:"starterMode"`
}

type SynthesisMeta struct {
	FreqGHz     float64              `json:"freqGHz,omitempty"`
	Distortions SynthesisDistortions `json:"distortions"`
}

type SynthesisState struct {
	Par  *odfr.ParFile  `json:"par"`
	Meta *SynthesisMeta `json:"meta"`
}

type synthesisMetadataFile struct {
	SynthesisMeta
	// Identify the previously exported truth before overwriting either sidecar.
	TruthSHA256 string `json:"truthSha256"`
}

type SyntheticExport struct {
	Dir, NamPath, Filename, Backup, Seed string
	WrittenFingerprints                  map[string][sha256.Size]byte `json:"-"`
}

func LoadSynthesisState(dir string) (*SynthesisState, error) {
	dir, release, err := lockStarterDirectory(dir)
	if err != nil {
		return nil, err
	}
	defer release()
	truth, err := inspectSynthesisFile(filepath.Join(dir, synthesisTruthName))
	if err != nil || truth.info == nil {
		return nil, err
	}
	par, err := odfr.ParsePar(truth.path, truth.source)
	if err != nil {
		return nil, err
	}
	state := &SynthesisState{Par: par}
	meta, err := inspectSynthesisFile(filepath.Join(dir, synthesisMetaName))
	if err != nil {
		return nil, err
	}
	if meta.info != nil {
		state.Meta = &SynthesisMeta{}
		if err := json.Unmarshal(meta.source, state.Meta); err != nil {
			return nil, fmt.Errorf("read %s: %w", meta.path, err)
		}
	}
	return state, nil
}

// ExportSyntheticEsr publishes a complete experiment under the workspace lock.
// Refresh runs before releasing the lock or accepting the transaction.
func ExportSyntheticEsr(req ExportSyntheticRequest, refresh func(dir, namPath string) error) (_ SyntheticExport, err error) {
	if !finiteStarter(req.FreqGHz) || req.FreqGHz < 0 {
		return SyntheticExport{}, errors.New("enter a non-negative finite frequency in GHz")
	}
	if err := resolveSynthesisSeed(&req.Distortions); err != nil {
		return SyntheticExport{}, err
	}
	if err := validateSynthesisGrid(req.HMod, req.SModTotal); err != nil {
		return SyntheticExport{}, err
	}
	signal, err := DistortSpectrum(req.HMod, req.SModTotal, req.Distortions)
	if err != nil {
		return SyntheticExport{}, err
	}
	truth := req.Par
	truth.Path, truth.Raw, truth.Source = synthesisTruthName, "", nil
	truthData, err := odfr.MarshalPar(&truth)
	if err != nil {
		return SyntheticExport{}, err
	}
	metaData, err := json.MarshalIndent(synthesisMetadataFile{
		SynthesisMeta: SynthesisMeta{FreqGHz: req.FreqGHz, Distortions: req.Distortions},
		TruthSHA256:   digest(truthData),
	}, "", "  ")
	if err != nil {
		return SyntheticExport{}, err
	}
	metaData = append(metaData, '\n')

	dir, release, err := lockStarterDirectory(req.Dir)
	if err != nil {
		return SyntheticExport{}, err
	}
	defer release()
	if req.TargetMode == "subdir" {
		var created os.FileInfo
		dir, created, err = makeSynthesisSubdir(dir, req.SubdirName)
		if err != nil {
			return SyntheticExport{}, err
		}
		childRelease, lockErr := Lock(dir)
		if lockErr != nil {
			if created != nil && !errors.Is(lockErr, ErrBusy) {
				lockErr = errors.Join(lockErr, removeCreatedSynthesisDir(dir, created))
			}
			return SyntheticExport{}, lockErr
		}
		defer childRelease()
		defer func() {
			if err != nil && created != nil {
				err = errors.Join(err, removeCreatedSynthesisDir(dir, created))
			}
		}()
		if err := validateEmptySynthesisSubdir(dir); err != nil {
			return SyntheticExport{}, err
		}
	}

	writes := synthesisWrites{created: make(promotionWrites), fingerprints: make(map[string][sha256.Size]byte)}
	defer func() {
		if err != nil {
			err = errors.Join(err, writes.rollback())
		}
	}()
	result := SyntheticExport{Dir: dir, Seed: req.Distortions.Seed}
	switch req.TargetMode {
	case "init", "subdir":
		err = initializeSynthesis(req, signal, truthData, metaData, &result, &writes)
	case "replace", "new":
		err = exportToSynthesisWorkspace(req, signal, truthData, metaData, &result, &writes)
	default:
		err = fmt.Errorf("unknown ESR destination mode %q", req.TargetMode)
	}
	if err != nil {
		return SyntheticExport{}, err
	}
	if refresh != nil {
		if err := refresh(result.Dir, result.NamPath); err != nil {
			return SyntheticExport{}, err
		}
	}
	result.WrittenFingerprints = writes.fingerprints
	return result, nil
}

func resolveSynthesisSeed(d *SynthesisDistortions) error {
	if d.NoiseMode == "" {
		d.NoiseMode = "none"
	}
	d.Seed = strings.TrimSpace(d.Seed)
	if d.Seed == "" {
		var entropy [8]byte
		if _, err := rand.Read(entropy[:]); err != nil {
			return fmt.Errorf("generate noise seed: %w", err)
		}
		d.Seed = strconv.FormatUint(binary.LittleEndian.Uint64(entropy[:]), 10)
		return nil
	}
	seed, err := strconv.ParseUint(d.Seed, 10, 64)
	if err != nil {
		return errors.New("synthesis seed must be a decimal uint64")
	}
	d.Seed = strconv.FormatUint(seed, 10)
	return nil
}

func validateSynthesisGrid(h, signal []float64) error {
	if len(h) < 2 || len(h) != len(signal) {
		return errors.New("synthetic ESR needs at least two complete model points")
	}
	for i, field := range h {
		if !finiteStarter(field) || !finiteStarter(signal[i]) {
			return fmt.Errorf("non-finite model value at point %d", i+1)
		}
		if i > 0 && field <= h[i-1] {
			return fmt.Errorf("the model field must increase strictly at point %d", i+1)
		}
	}
	return nil
}

func synthesisESR(req ExportSyntheticRequest, signal []float64, shift float64, scale int) ([]byte, error) {
	if scale == 0 {
		return nil, errors.New("KeySpExp in PAR #1 must be nonzero to recover the experimental signal")
	}
	var data bytes.Buffer
	d := req.Distortions
	fmt.Fprintf(&data, "%s\n# noiseMode=%s noiseSNR=%g noiseSigma=%g seed=%s baselineC0=%g baselineC1=%g baselineC2=%g\n",
		synthesisESRHeader, d.NoiseMode, d.NoiseSNR, d.NoiseSigma, d.Seed, d.BaselineC0, d.BaselineC1, d.BaselineC2)
	if req.FreqGHz > 0 {
		fmt.Fprintf(&data, "Freq. = %g\n", req.FreqGHz)
	}
	data.WriteString("Spectr:\n")
	for i, field := range req.HMod {
		storedField := field + shift
		storedSignal := signal[i] / float64(scale)
		if !finiteStarter(storedField) || !finiteStarter(storedSignal) {
			return nil, fmt.Errorf("experimental field or signal cannot be represented at point %d", i+1)
		}
		fmt.Fprintf(&data, "%g %g\n", storedField, storedSignal)
	}
	roundTrip, err := odfr.ParseESR("synthetic ESR", data.Bytes(), shift, scale)
	if err != nil {
		return nil, err
	}
	if len(roundTrip.Hexp) != len(req.HMod) {
		return nil, fmt.Errorf("ODFR would retain only %d of %d synthetic ESR points", len(roundTrip.Hexp), len(req.HMod))
	}
	if err := validateSynthesisGrid(roundTrip.Hexp, roundTrip.Sexp); err != nil {
		return nil, fmt.Errorf("the ESR grid is invalid after ShiftExp and KeySpExp: %w", err)
	}
	return data.Bytes(), nil
}

func validateSynthesisName(name string) error {
	if name == "" || strings.Contains(name, "..") || name != filepath.Base(name) {
		return fmt.Errorf("invalid local name %q", name)
	}
	if err := ValidateLabel(name); err != nil {
		return fmt.Errorf("invalid local name %q", name)
	}
	// Win32 also accepts a device name followed by spaces or an extension.
	device, _, _ := strings.Cut(name, ".")
	switch strings.ToUpper(strings.TrimRight(device, " ")) {
	case "CONIN$", "CONOUT$":
		return fmt.Errorf("invalid local name %q", name)
	}
	if err := ValidateLabel(strings.TrimRight(device, " ")); err != nil {
		return fmt.Errorf("invalid local name %q", name)
	}
	return nil
}

func makeSynthesisSubdir(parent, name string) (string, os.FileInfo, error) {
	if err := validateSynthesisName(name); err != nil {
		return "", nil, err
	}
	dir := filepath.Join(parent, name)
	err := os.Mkdir(dir, 0o755)
	if err != nil && !errors.Is(err, os.ErrExist) {
		return "", nil, fmt.Errorf("create synthesis folder: %w", err)
	}
	info, statErr := os.Lstat(dir)
	if statErr != nil {
		return "", nil, statErr
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return "", nil, fmt.Errorf("%s must be a regular directory", dir)
	}
	if errors.Is(err, os.ErrExist) {
		canonicalParent, err := filepath.EvalSymlinks(parent)
		if err != nil {
			return "", nil, err
		}
		canonicalDir, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return "", nil, err
		}
		if !sameSynthesisPath(canonicalDir, filepath.Join(canonicalParent, name)) {
			return "", nil, fmt.Errorf("%s redirects outside the intended synthesis path", dir)
		}
		return dir, nil, nil
	}
	return dir, info, nil
}

func validateEmptySynthesisSubdir(dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	if len(entries) != 0 {
		return fmt.Errorf("synthesis folder %s is already in use", dir)
	}
	return nil
}

func removeCreatedSynthesisDir(dir string, created os.FileInfo) error {
	info, err := os.Lstat(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !os.SameFile(info, created) {
		return fmt.Errorf("synthesis folder was replaced before rollback: %s", dir)
	}
	return os.Remove(dir)
}

func initializeSynthesis(req ExportSyntheticRequest, signal []float64, truthData, metaData []byte,
	result *SyntheticExport, writes *synthesisWrites) error {
	entries, err := os.ReadDir(result.Dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if strings.EqualFold(filepath.Ext(entry.Name()), ".nam") {
			return fmt.Errorf("%s already contains a NAM file: %s", result.Dir, entry.Name())
		}
	}
	par, err := synthesisStarter(req.Par, req.StarterMode)
	if err != nil {
		return err
	}
	spec := odfr.NamSpectrum{ParIn: "start.par", ParOut: "res.par", SpecIn: "synth.esr", SpecOut: "res.dat"}
	task := odfr.NamTask{Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par", Spectra: []odfr.NamSpectrum{spec}}
	odf := odfr.MinimalOdf(0, len(par.Sites))
	odf.Control = 1
	odfr.RecomputeFileNprm([]*odfr.ParFile{par}, odf)
	for _, issue := range odfr.ValidateTask([]*odfr.ParFile{par}, odf) {
		if issue.Severity == "error" {
			return fmt.Errorf("invalid start.par (%s): %s", issue.Path, issue.Message)
		}
	}
	parData, err := odfr.MarshalPar(par)
	if err != nil {
		return err
	}
	odfData, err := odfr.MarshalOdf(odf)
	if err != nil {
		return err
	}
	result.NamPath = filepath.Join(result.Dir, CanonicalNam)
	namData, err := odfr.MarshalNam(&odfr.NamFile{Path: result.NamPath, Tasks: []odfr.NamTask{task}})
	if err != nil {
		return err
	}
	esr, err := synthesisESR(req, signal, par.ShiftExp, par.KeySpExp)
	if err != nil {
		return err
	}
	result.Filename = filepath.Join(result.Dir, spec.SpecIn)
	files := []starterFile{
		{spec.SpecIn, esr}, {spec.ParIn, parData}, {task.OdfIn, odfData},
		{synthesisTruthName, truthData}, {synthesisMetaName, metaData}, {CanonicalNam, namData},
	}
	for _, file := range files {
		if err := requireAbsentSynthesisFile(filepath.Join(result.Dir, file.name)); err != nil {
			return err
		}
	}
	for _, name := range []string{spec.ParOut, spec.SpecOut, task.OdfOut} {
		if err := requireAbsentSynthesisFile(filepath.Join(result.Dir, name)); err != nil {
			return err
		}
	}
	for _, file := range files {
		if err := writes.create(filepath.Join(result.Dir, file.name), file.data); err != nil {
			return err
		}
	}
	return nil
}

func synthesisStarter(model odfr.ParFile, mode string) (*odfr.ParFile, error) {
	var par *odfr.ParFile
	switch mode {
	case "", "singlet":
		site, err := starterSite("singlet")
		if err != nil {
			return nil, err
		}
		par = starterPar(site, model.B0, model.FieldI, model.FieldF, 0)
		par.Nfld = model.Nfld
	case "truth", "perturbed":
		copied := synthesisModelCopy(model)
		par = &copied
		par.Kcontrol, par.KeyIparm, par.KeyCov = 3, 0, 3
		par.Naver, par.KeySpExp, par.KeySpCalc = 1, 1, 1
		par.ShiftExp, par.Rmsn, par.Iwflag = 0, 1, 0
	default:
		return nil, fmt.Errorf("unknown starter PAR mode %q", mode)
	}
	for i := range par.Sites {
		site := &par.Sites[i]
		site.Shift.Flag, site.Content.Flag, site.Gib0.Flag = 1, 1, 1
		site.W[0].Flag = 1
		for axis := 1; axis < len(site.W); axis++ {
			if site.W[axis].Value == site.W[0].Value {
				site.W[axis].Flag = 5
			}
		}
		if mode == "perturbed" {
			site.Shift.Value += 1
			site.Content.Value *= 0.85
			for axis := range site.W {
				site.W[axis].Value *= 1.15
				if site.In2 > 0 {
					site.D[axis].Value *= 1.25
				}
			}
		}
	}
	return par, nil
}

func exportToSynthesisWorkspace(req ExportSyntheticRequest, signal []float64, truthData, metaData []byte,
	result *SyntheticExport, writes *synthesisWrites) error {
	snapshot, err := Open(result.Dir, req.NamPath)
	if err != nil {
		return err
	}
	nam := snapshot.Nam
	if err := validateRunTask(nam, req.Task); err != nil {
		return err
	}
	task := nam.Tasks[req.Task]
	if req.Spectrum < 0 || req.Spectrum >= len(task.Spectra) {
		return errors.New("select an available spectrum")
	}
	result.NamPath, err = promotionLocalPath(result.Dir, nam.Path)
	if err != nil {
		return err
	}
	currentNam, err := inspectSynthesisFile(result.NamPath)
	if err != nil {
		return err
	}
	input := task.Spectra[req.Spectrum].SpecIn
	if req.TargetMode == "new" {
		input = req.NewFilename
		if err := validateSynthesisName(input); err != nil {
			return err
		}
	}
	if !strings.EqualFold(filepath.Ext(input), ".esr") || stem(input) == "" {
		return errors.New("the destination must have an ESR filename")
	}
	result.Filename, err = promotionLocalPath(result.Dir, input)
	if err != nil {
		return err
	}
	target, err := inspectSynthesisFile(result.Filename)
	if err != nil {
		return err
	}
	if req.TargetMode == "replace" && target.info == nil {
		return fmt.Errorf("replace spectrum %s: %w", target.path, os.ErrNotExist)
	}
	if req.TargetMode == "new" && target.info != nil {
		return fmt.Errorf("create spectrum %s: %w", target.path, os.ErrExist)
	}
	files := Files(result.Dir, nam)
	for _, file := range files {
		if req.TargetMode == "replace" && file.Role == "specIn" {
			continue
		}
		if synthesisReferences(result.Dir, file.Path, target.path) {
			return fmt.Errorf("%s is already used by the workspace", target.path)
		}
	}

	first, err := odfr.ReadPar(Resolve(result.Dir, task.Spectra[0].ParIn))
	if err != nil {
		return fmt.Errorf("read first input PAR: %w", err)
	}
	esr, err := synthesisESR(req, signal, first.ShiftExp, first.KeySpExp)
	if err != nil {
		return err
	}
	// Another NAM in the same folder can use the sidecar names as genuine
	// inputs or outputs even when the current setup uses unrelated names.
	for _, name := range snapshot.NamFiles {
		path := Resolve(result.Dir, name)
		if sameSynthesisPath(path, nam.Path) {
			continue
		}
		if other, err := odfr.ReadNam(path); err == nil {
			files = append(files, Files(result.Dir, other)...)
		}
	}
	truth, meta, err := synthesisSidecars(result.Dir, files)
	if err != nil {
		return err
	}

	var nextNam []byte
	if req.TargetMode == "new" {
		if sameCanonicalPath(result.Dir, nam.Path) {
			if err := RecoverSolverNam(result.Dir); err != nil {
				return err
			}
			currentNam, err = inspectSynthesisFile(result.NamPath)
			if err != nil {
				return err
			}
		}
		if currentNam.info == nil || !bytes.Equal(currentNam.source, nam.Source) {
			return fmt.Errorf("NAM changed before ESR export: %s", result.NamPath)
		}
		nam.Tasks[req.Task].Spectra[req.Spectrum].SpecIn = input
		nextNam, err = odfr.MarshalNam(nam)
		if err != nil {
			return fmt.Errorf("update NAM spectrum path: %w", err)
		}
	}
	if target.info != nil && !generatedSynthesisESR(target.source) {
		// A read-only original can block replacement on Windows. The backup
		// stays removable during rollback in that case.
		result.Backup, err = writes.created.backup(target.path, target.source, target.info.Mode().Perm()|0o200)
		if err != nil {
			return err
		}
		writes.fingerprints[result.Backup] = sha256.Sum256(target.source)
	}
	if err := writes.publish(truth, truthData); err != nil {
		return err
	}
	if err := writes.publish(meta, metaData); err != nil {
		return err
	}
	if err := writes.publish(target, esr); err != nil {
		return err
	}
	if nextNam != nil {
		return writes.publish(currentNam, nextNam)
	}
	return nil
}

func generatedSynthesisESR(data []byte) bool {
	first, _, _ := bytes.Cut(data, []byte("\n"))
	first = bytes.TrimSuffix(first, []byte("\r"))
	return bytes.Equal(first, []byte(synthesisESRHeader)) ||
		bytes.HasPrefix(first, []byte("# Synthetic EPR spectrum from ODFR5-UI ("))
}

func synthesisSidecars(dir string, files []FileStatus) (synthesisFile, synthesisFile, error) {
	truth, err := inspectSynthesisFile(filepath.Join(dir, synthesisTruthName))
	if err != nil {
		return truth, synthesisFile{}, err
	}
	meta, err := inspectSynthesisFile(filepath.Join(dir, synthesisMetaName))
	if err != nil {
		return truth, meta, err
	}
	for _, file := range files {
		for _, path := range []string{truth.path, meta.path} {
			if synthesisReferences(dir, file.Path, path) {
				return truth, meta, fmt.Errorf("%s is an active workspace file", path)
			}
		}
	}
	if truth.info != nil || meta.info != nil {
		var previous synthesisMetadataFile
		if truth.info == nil || meta.info == nil || json.Unmarshal(meta.source, &previous) != nil ||
			previous.TruthSHA256 != digest(truth.source) {
			return truth, meta, errors.New("synthesis sidecars already exist and do not match a prior export")
		}
	}
	return truth, meta, nil
}

func synthesisReferences(dir, reference, target string) bool {
	path := Resolve(dir, reference)
	if sameSynthesisPath(path, target) {
		return true
	}
	path, err := filepath.EvalSymlinks(path)
	return err == nil && sameSynthesisPath(path, target)
}

func sameSynthesisPath(left, right string) bool {
	return left == right || os.PathSeparator == '\\' && strings.EqualFold(left, right)
}

type synthesisFile struct {
	path   string
	source []byte
	info   os.FileInfo
}

func inspectSynthesisFile(path string) (synthesisFile, error) {
	out := synthesisFile{path: path}
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	if !info.Mode().IsRegular() {
		return out, fmt.Errorf("%s must be a regular file", path)
	}
	out.info = info
	out.source, err = os.ReadFile(path)
	return out, err
}

func requireAbsentSynthesisFile(path string) error {
	_, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err == nil {
		err = fmt.Errorf("%s: %w", path, os.ErrExist)
	}
	return err
}

type synthesisWrites struct {
	created      promotionWrites
	restore      []func() error
	fingerprints map[string][sha256.Size]byte
}

func (w *synthesisWrites) create(path string, data []byte) error {
	// A later export or solver can replace these files immediately on
	// Windows. Match the starter NAM's exclusive creation without hard links.
	if err := writeExclusive(path, data, 0o644); err != nil {
		return fmt.Errorf("create %s: %w", path, err)
	}
	info, err := os.Lstat(path)
	if err == nil {
		w.created[path] = info
		w.fingerprints[path] = sha256.Sum256(data)
	}
	return err
}

func (w *synthesisWrites) publish(file synthesisFile, data []byte) error {
	if file.info == nil {
		return w.create(file.path, data)
	}
	if bytes.Equal(file.source, data) {
		_, err := unchangedPromotionFile(file.path, file.source)
		return err
	}
	if err := replacePromotionFile(file.path, file.source, data, file.info); err != nil {
		return err
	}
	w.fingerprints[file.path] = sha256.Sum256(data)
	info, err := os.Lstat(file.path)
	if err != nil {
		return err
	}
	w.restore = append(w.restore, func() error {
		return replacePromotionFile(file.path, data, file.source, info)
	})
	return nil
}

func (w *synthesisWrites) rollback() error {
	var err error
	for i := len(w.restore) - 1; i >= 0; i-- {
		err = errors.Join(err, w.restore[i]())
	}
	return errors.Join(err, w.created.rollback())
}
