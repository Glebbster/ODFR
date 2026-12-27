package workspace

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

// BuildNamRequest defines a full create-or-update operation from the Task Builder (.nam).
type BuildNamRequest struct {
	Dir             string            `json:"dir"`
	NamFilename     string            `json:"namFilename"`
	OverwriteNam    bool              `json:"overwriteNam"`
	CreateBackup    bool              `json:"createBackup"`
	Nam             odfr.NamFile      `json:"nam"`
	ParSourceMode   string            `json:"parSourceMode"`   // "none" | "preset" | "template"
	ParPreset       string            `json:"parPreset"`       // "singlet" | "nitroxide" | "doublet"
	ParTemplatePath string            `json:"parTemplatePath"` // optional .par path (relative to dir or absolute)
	ParSources      map[string]string `json:"parSources,omitempty"` // optional per-target source .par map: new parIn -> source .par path
	OdfTemplatePath string            `json:"odfTemplatePath"` // optional ODF.par path (relative to dir or absolute)
}

// BuildNamResult reports the written NAM path, optional backup, and any newly generated PAR/ODF files.
type BuildNamResult struct {
	NamPath             string                    `json:"namPath"`
	Backup              string                    `json:"backup,omitempty"`
	CreatedFiles        []string                  `json:"createdFiles,omitempty"`
	WrittenFingerprints map[string][sha256.Size]byte `json:"-"`
}

func stripExtendedDrivePrefix(p string) string {
	if runtime.GOOS == "windows" && len(p) >= 6 && strings.HasPrefix(p, `\\?\`) && p[5] == ':' {
		return p[4:]
	}
	return p
}

// resolveExistingLinks resolves both symlinks and Windows directory junctions
// (which Go 1.23+ reports as ModeIrregular rather than ModeSymlink in filepath.EvalSymlinks).
func resolveExistingLinks(existing string) (string, error) {
	cur := filepath.Clean(existing)
	const maxHops = 64
	hops := 0

restart:
	vol := filepath.VolumeName(cur)
	rest := strings.TrimPrefix(cur[len(vol):], string(filepath.Separator))
	var rebuilt string
	if vol != "" {
		rebuilt = vol + string(filepath.Separator)
	} else if strings.HasPrefix(cur, string(filepath.Separator)) {
		rebuilt = string(filepath.Separator)
	}
	if rest != "" {
		parts := strings.Split(rest, string(filepath.Separator))
		for i, part := range parts {
			if part == "" || part == "." {
				continue
			}
			if rebuilt == "" || strings.HasSuffix(rebuilt, string(filepath.Separator)) {
				rebuilt += part
			} else {
				rebuilt += string(filepath.Separator) + part
			}
			fi, err := os.Lstat(rebuilt)
			if err != nil {
				return "", err
			}
			if fi.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
				target, rlErr := os.Readlink(rebuilt)
				if rlErr == nil {
					hops++
					if hops > maxHops {
						return "", fmt.Errorf("too many symbolic links or junctions in %q", existing)
					}
					target = stripExtendedDrivePrefix(target)
					if !filepath.IsAbs(target) {
						target = filepath.Join(filepath.Dir(rebuilt), target)
					}
					if i+1 < len(parts) {
						remaining := append([]string{target}, parts[i+1:]...)
						cur = filepath.Clean(filepath.Join(remaining...))
					} else {
						cur = filepath.Clean(target)
					}
					goto restart
				}
			}
		}
	}
	if normalized, err := filepath.EvalSymlinks(rebuilt); err == nil {
		return filepath.Clean(normalized), nil
	}
	return filepath.Clean(rebuilt), nil
}

func resolveCanonicalPath(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	clean := filepath.Clean(abs)
	var tail []string
	cur := clean
	for {
		_, statErr := os.Lstat(cur)
		if statErr == nil {
			resolved, linkErr := resolveExistingLinks(cur)
			if linkErr != nil {
				return "", linkErr
			}
			parts := make([]string, 0, len(tail)+1)
			parts = append(parts, resolved)
			for i := len(tail) - 1; i >= 0; i-- {
				parts = append(parts, tail[i])
			}
			return filepath.Clean(filepath.Join(parts...)), nil
		}
		if !errors.Is(statErr, os.ErrNotExist) && !errors.Is(statErr, syscall.ENOTDIR) {
			return "", statErr
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return clean, nil
		}
		tail = append(tail, filepath.Base(cur))
		cur = parent
	}
}

func pathCollisionKey(path string) string {
	clean := filepath.Clean(path)
	if canon, err := resolveCanonicalPath(clean); err == nil {
		clean = canon
	}
	if runtime.GOOS == "windows" {
		return strings.ToLower(clean)
	}
	return clean
}

func ensureInsideDir(dir, target, label string) error {
	canonDir, err := resolveCanonicalPath(dir)
	if err != nil {
		return fmt.Errorf("%s %q: %w", label, target, err)
	}
	canonTarget, err := resolveCanonicalPath(target)
	if err != nil {
		return fmt.Errorf("%s %q: %w", label, target, err)
	}
	rel, err := filepath.Rel(canonDir, canonTarget)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return fmt.Errorf("%s %q must stay inside workspace %s", label, target, dir)
	}
	return nil
}

func mkdirAllTracked(rootDir, targetDir string, createdDirs *[]string) error {
	cleanTarget := filepath.Clean(targetDir)
	cleanRoot := filepath.Clean(rootDir)
	if cleanTarget == cleanRoot {
		return nil
	}
	if st, err := os.Stat(cleanTarget); err == nil {
		if !st.IsDir() {
			return fmt.Errorf("%s exists and is not a directory", cleanTarget)
		}
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var missing []string
	cur := cleanTarget
	for {
		if _, err := os.Lstat(cur); err == nil {
			break
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
		missing = append(missing, cur)
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	for i := len(missing) - 1; i >= 0; i-- {
		if err := os.Mkdir(missing[i], 0o755); err != nil {
			if st, statErr := os.Stat(missing[i]); statErr == nil && st.IsDir() {
				continue
			}
			return err
		}
		*createdDirs = append(*createdDirs, missing[i])
	}
	return nil
}

func normalizeNamFilename(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" {
		name = CanonicalNam
	}
	if strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") {
		return "", fmt.Errorf("NAM filename %q must be a file name inside the workspace folder", raw)
	}
	if !strings.EqualFold(filepath.Ext(name), ".nam") {
		name += ".nam"
	}
	stem := strings.TrimSuffix(name, filepath.Ext(name))
	if err := ValidateLabel(stem); err != nil {
		return "", fmt.Errorf("invalid NAM filename %q: %w", name, err)
	}
	return name, nil
}

func nextNamBackupPath(path string) (string, error) {
	base := path + ".bak"
	if _, err := os.Lstat(base); errors.Is(err, os.ErrNotExist) {
		return base, nil
	} else if err != nil {
		return "", err
	}
	for i := 1; i < 1000; i++ {
		candidate := fmt.Sprintf("%s.%d", base, i)
		if _, err := os.Lstat(candidate); errors.Is(err, os.ErrNotExist) {
			return candidate, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", fmt.Errorf("too many backup files for %s", filepath.Base(path))
}

func cloneParForSeries(template *odfr.ParFile, center, low, high float64, keyIparm int, keepTemplateGrid bool) *odfr.ParFile {
	cloned := *template
	cloned.Raw = ""
	cloned.Source = nil
	cloned.Path = ""
	cloned.KeyIparm = keyIparm
	if !keepTemplateGrid {
		cloned.B0 = center
		cloned.FieldI = low - center
		cloned.FieldF = high - center
	}
	cloned.Sites = make([]odfr.SiteParams, len(template.Sites))
	for i, site := range template.Sites {
		copySite := site
		if len(site.AddNuclei) > 0 {
			copySite.AddNuclei = slices.Clone(site.AddNuclei)
		}
		cloned.Sites[i] = copySite
	}
	return &cloned
}

func readEsrFieldSummary(path string, shiftExp float64, keySpExp int) (center, low, high, freqGHz float64, hasFreq bool, err error) {
	exp, err := odfr.ReadESR(path, shiftExp, keySpExp)
	if err != nil {
		return 0, 0, 0, 0, false, err
	}
	if len(exp.Hexp) < 2 {
		return 0, 0, 0, 0, false, fmt.Errorf("%s: need at least two experimental field points", filepath.Base(path))
	}
	for j := 1; j < len(exp.Hexp); j++ {
		if exp.Hexp[j] <= exp.Hexp[j-1] {
			return 0, 0, 0, 0, false, fmt.Errorf("%s: experimental field must increase for ODFR", filepath.Base(path))
		}
	}
	low, high = exp.Hexp[0], exp.Hexp[len(exp.Hexp)-1]
	center = low/2 + high/2
	if center <= 0 || !(low < center && center < high) {
		return 0, 0, 0, 0, false, fmt.Errorf("%s: invalid experimental field range", filepath.Base(path))
	}
	freq, ok := exp.Metadata["freq_ghz"].(float64)
	if ok && freq > 0 && finiteStarter(freq) {
		return center, low, high, freq, true, nil
	}
	return center, low, high, 0, false, nil
}

func sameFieldRange(aLow, aHigh, bLow, bHigh float64) bool {
	tol := 1e-4 * max(1.0, math.Abs(aHigh-aLow), math.Abs(bHigh-bLow))
	return math.Abs(aLow-bLow) <= tol && math.Abs(aHigh-bHigh) <= tol
}

// BuildNam validates a complete multi-task/series NAM layout, generates any missing
// PAR/ODF inputs without ever overwriting existing PAR/ODF files, backs up an
// overwritten NAM when requested, and publishes all files atomically with rollback.
func BuildNam(req BuildNamRequest) (_ *BuildNamResult, err error) {
	if strings.TrimSpace(req.Dir) == "" {
		return nil, errors.New("select a workspace directory")
	}
	dir, err := filepath.Abs(req.Dir)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(dir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("%s is not a workspace directory", dir)
	}
	namFilename, err := normalizeNamFilename(req.NamFilename)
	if err != nil {
		return nil, err
	}
	namPath := Resolve(dir, namFilename)
	if err := ensureInsideDir(dir, namPath, "NAM file"); err != nil {
		return nil, err
	}

	unlock, err := Lock(dir)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, unlock()) }()

	if strings.EqualFold(namFilename, CanonicalNam) {
		if err := RecoverSolverNam(dir); err != nil {
			return nil, err
		}
	}

	var existingNamBytes []byte
	var existingNamMode os.FileMode = 0o644
	namExists := false
	if st, statErr := os.Lstat(namPath); statErr == nil {
		if !st.Mode().IsRegular() {
			return nil, fmt.Errorf("%s is not a regular file", namFilename)
		}
		if !req.OverwriteNam {
			return nil, fmt.Errorf("%s already exists; choose a different name or allow overwrite", namFilename)
		}
		existingNamBytes, err = os.ReadFile(namPath)
		if err != nil {
			return nil, err
		}
		existingNamMode = st.Mode().Perm()
		namExists = true
	} else if !errors.Is(statErr, os.ErrNotExist) {
		return nil, statErr
	}

	nam := req.Nam
	nam.Path = namPath
	// Clear Source so structural edits (task/spectrum additions, removals, reordering) serialize cleanly.
	nam.Source = nil
	if len(nam.Tasks) == 0 || len(nam.Tasks) > odfr.MaxTasks {
		return nil, fmt.Errorf("select between 1 and %d tasks", odfr.MaxTasks)
	}

	parMode := strings.ToLower(strings.TrimSpace(req.ParSourceMode))
	if parMode == "" {
		parMode = "none"
	}
	if parMode != "none" && parMode != "preset" && parMode != "template" {
		return nil, fmt.Errorf("unknown PAR generation mode %q", req.ParSourceMode)
	}

	// Validate NAM structure, output collisions, and input presence.
	outputSeen := make(map[string]string)
	inputSeen := map[string]bool{pathCollisionKey(namPath): true}
	recordOutput := func(raw, label string) error {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return fmt.Errorf("%s must not be empty", label)
		}
		resolved := Resolve(dir, trimmed)
		key := pathCollisionKey(resolved)
		if prev, dup := outputSeen[key]; dup {
			return fmt.Errorf("duplicate output path %q (%s collides with %s)", trimmed, label, prev)
		}
		outputSeen[key] = label
		return nil
	}

	var firstExistingParInWorkspace string
	for ti := range nam.Tasks {
		task := &nam.Tasks[ti]
		task.Index = ti + 1
		task.OdfIn = strings.TrimSpace(task.OdfIn)
		task.OdfOut = strings.TrimSpace(task.OdfOut)
		if task.OdfIn == "" || task.OdfOut == "" {
			return nil, fmt.Errorf("task %d: both ODF input and ODF output paths are required", ti+1)
		}
		if len(task.Spectra) == 0 || len(task.Spectra) > odfr.MaxSpectra {
			return nil, fmt.Errorf("task %d: select between 1 and %d spectra", ti+1, odfr.MaxSpectra)
		}
		inputSeen[pathCollisionKey(Resolve(dir, task.OdfIn))] = true
		if err := recordOutput(task.OdfOut, fmt.Sprintf("task %d ODF output", ti+1)); err != nil {
			return nil, err
		}
		for si := range task.Spectra {
			sp := &task.Spectra[si]
			sp.ParIn = strings.TrimSpace(sp.ParIn)
			sp.ParOut = strings.TrimSpace(sp.ParOut)
			sp.SpecIn = strings.TrimSpace(sp.SpecIn)
			sp.SpecOut = strings.TrimSpace(sp.SpecOut)
			if sp.ParIn == "" || sp.SpecIn == "" {
				return nil, fmt.Errorf("task %d spectrum %d: both ESR and PAR input paths are required", ti+1, si+1)
			}
			if sp.OdfType < 0 || sp.OdfType > 3 {
				return nil, fmt.Errorf("task %d spectrum %d: ODF type must be between 0 and 3", ti+1, si+1)
			}
			specAbs := Resolve(dir, sp.SpecIn)
			if !regularFile(specAbs) {
				return nil, fmt.Errorf("task %d spectrum %d: experimental spectrum %q was not found", ti+1, si+1, sp.SpecIn)
			}
			parAbs := Resolve(dir, sp.ParIn)
			if regularFile(parAbs) && firstExistingParInWorkspace == "" {
				firstExistingParInWorkspace = parAbs
			}
			inputSeen[pathCollisionKey(specAbs)] = true
			inputSeen[pathCollisionKey(parAbs)] = true
			if err := recordOutput(sp.ParOut, fmt.Sprintf("task %d spectrum %d PAR output", ti+1, si+1)); err != nil {
				return nil, err
			}
			if err := recordOutput(sp.SpecOut, fmt.Sprintf("task %d spectrum %d DAT output", ti+1, si+1)); err != nil {
				return nil, err
			}
		}
	}
	for outKey, outLabel := range outputSeen {
		if inputSeen[outKey] {
			return nil, fmt.Errorf("%s must not overwrite an input or NAM file", outLabel)
		}
	}

	namData, err := odfr.MarshalNam(&nam)
	if err != nil {
		return nil, err
	}

	var presetSite odfr.SiteParams
	if parMode == "preset" {
		presetSite, err = starterSite(req.ParPreset)
		if err != nil {
			return nil, err
		}
	}

	var explicitTemplatePar *odfr.ParFile
	if parMode == "template" && strings.TrimSpace(req.ParTemplatePath) != "" {
		tplAbs := Resolve(dir, strings.TrimSpace(req.ParTemplatePath))
		explicitTemplatePar, err = odfr.ReadPar(tplAbs)
		if err != nil {
			return nil, fmt.Errorf("read PAR template %q: %w", req.ParTemplatePath, err)
		}
	}

	rawParSources := make(map[string]string, len(req.ParSources))
	loadedSourcePars := make(map[string]*odfr.ParFile)
	if parMode == "template" {
		for rawTarget, rawSrc := range req.ParSources {
			targetTrim := strings.TrimSpace(rawTarget)
			srcTrim := strings.TrimSpace(rawSrc)
			if targetTrim == "" || srcTrim == "" {
				continue
			}
			targetKey := pathCollisionKey(Resolve(dir, targetTrim))
			if prev, dup := rawParSources[targetKey]; dup && !strings.EqualFold(prev, srcTrim) {
				return nil, fmt.Errorf("conflicting source PAR mappings for %q (%q vs %q)", targetTrim, prev, srcTrim)
			}
			rawParSources[targetKey] = srcTrim
		}
	}

	var explicitTemplateOdfBytes []byte
	var explicitTemplateOdfPath string
	if strings.TrimSpace(req.OdfTemplatePath) != "" {
		explicitTemplateOdfPath = Resolve(dir, strings.TrimSpace(req.OdfTemplatePath))
		explicitTemplateOdfBytes, err = os.ReadFile(explicitTemplateOdfPath)
		if err != nil {
			return nil, fmt.Errorf("read ODF template %q: %w", req.OdfTemplatePath, err)
		}
	}

	type plannedWrite struct {
		absPath string
		relPath string
		data    []byte
	}
	plannedPars := make(map[string]*odfr.ParFile) // collisionKey -> planned PAR model
	plannedParOrder := []string{}
	plannedParPaths := make(map[string]string) // collisionKey -> absPath
	type plannedOdfMeta struct {
		absPath string
		kind    int
		sites   int
		data    []byte
	}
	plannedOdfs := make(map[string]plannedOdfMeta)
	plannedOdfOrder := []string{}

	for ti, task := range nam.Tasks {
		// Determine template PAR for this task (explicit > first existing PAR in task > first existing PAR in workspace).
		var taskTemplatePar *odfr.ParFile
		if parMode == "template" {
			if explicitTemplatePar != nil {
				taskTemplatePar = explicitTemplatePar
			} else {
				for _, sp := range task.Spectra {
					pAbs := Resolve(dir, sp.ParIn)
					if regularFile(pAbs) {
						taskTemplatePar, err = odfr.ReadPar(pAbs)
						if err != nil {
							return nil, fmt.Errorf("task %d: read base PAR %q: %w", ti+1, sp.ParIn, err)
						}
						break
					}
				}
				if taskTemplatePar == nil && firstExistingParInWorkspace != "" {
					taskTemplatePar, err = odfr.ReadPar(firstExistingParInWorkspace)
					if err != nil {
						return nil, fmt.Errorf("read base PAR %q: %w", firstExistingParInWorkspace, err)
					}
				}
			}
		}

		taskPars := make([]*odfr.ParFile, len(task.Spectra))
		var firstLow, firstHigh float64
		var haveFirstRange bool

		for si, sp := range task.Spectra {
			parAbs := Resolve(dir, sp.ParIn)
			parKey := pathCollisionKey(parAbs)
			if regularFile(parAbs) {
				if srcRel, hasMappedSource := rawParSources[parKey]; hasMappedSource {
					srcAbs := Resolve(dir, srcRel)
					if pathCollisionKey(srcAbs) != parKey {
						return nil, fmt.Errorf("task %d spectrum %d: planned new PAR %q already exists on disk (refusing to silently replace source %q)", ti+1, si+1, sp.ParIn, srcRel)
					}
				}
				parsed, readErr := odfr.ReadPar(parAbs)
				if readErr != nil {
					return nil, fmt.Errorf("task %d spectrum %d: read %q: %w", ti+1, si+1, sp.ParIn, readErr)
				}
				taskPars[si] = parsed
				if si == 0 {
					firstLow, firstHigh, haveFirstRange = parsed.B0+parsed.FieldI, parsed.B0+parsed.FieldF, true
				}
				continue
			}
			if _, statErr := os.Lstat(parAbs); !errors.Is(statErr, os.ErrNotExist) {
				return nil, fmt.Errorf("task %d spectrum %d: PAR path %q is inaccessible", ti+1, si+1, sp.ParIn)
			}
			if err := ensureInsideDir(dir, parAbs, "new PAR file"); err != nil {
				return nil, err
			}
			if _, ok := plannedPars[parKey]; ok {
				return nil, fmt.Errorf("task %d spectrum %d: generated PAR path %q is already assigned to another spectrum (use a unique .par path for each spectrum)", ti+1, si+1, sp.ParIn)
			}
			if parMode == "none" {
				return nil, fmt.Errorf("task %d spectrum %d: PAR file %q does not exist (choose PAR generation mode or pick an existing file)", ti+1, si+1, sp.ParIn)
			}

			var sourcePar *odfr.ParFile
			hasExplicitSource := false
			if parMode == "template" {
				if srcRel, ok := rawParSources[parKey]; ok {
					srcAbs := Resolve(dir, srcRel)
					srcKey := pathCollisionKey(srcAbs)
					if cached, hit := loadedSourcePars[srcKey]; hit {
						sourcePar = cached
					} else {
						parsedSrc, readErr := odfr.ReadPar(srcAbs)
						if readErr != nil {
							return nil, fmt.Errorf("task %d spectrum %d: read source PAR %q: %w", ti+1, si+1, srcRel, readErr)
						}
						loadedSourcePars[srcKey] = parsedSrc
						sourcePar = parsedSrc
					}
					hasExplicitSource = true
				} else if explicitTemplatePar != nil {
					sourcePar = explicitTemplatePar
				} else if si > 0 && taskPars[0] != nil {
					sourcePar = taskPars[0]
				} else {
					sourcePar = taskTemplatePar
				}
				if sourcePar == nil {
					return nil, fmt.Errorf("task %d spectrum %d: select a template PAR file to generate %q", ti+1, si+1, sp.ParIn)
				}
			}

			// Match Fortran PARreadN.for: spectra after the first inherit ShiftExp/KeySpExp from spectrum 1.
			// KeySpExp = 0 is a valid explicit intensity multiplier; only a fresh preset with no source defaults to 1.
			effectiveShiftExp := 0.0
			effectiveKeySpExp := 1
			if si > 0 && taskPars[0] != nil {
				effectiveShiftExp = taskPars[0].ShiftExp
				effectiveKeySpExp = taskPars[0].KeySpExp
			} else if parMode == "template" && sourcePar != nil {
				effectiveShiftExp = sourcePar.ShiftExp
				effectiveKeySpExp = sourcePar.KeySpExp
			}

			center, low, high, freqGHz, hasFreq, esrErr := readEsrFieldSummary(Resolve(dir, sp.SpecIn), effectiveShiftExp, effectiveKeySpExp)
			if esrErr != nil {
				return nil, fmt.Errorf("task %d spectrum %d: %w", ti+1, si+1, esrErr)
			}
			if si == 0 {
				firstLow, firstHigh, haveFirstRange = low, high, true
			}
			keyIparm := 0
			if si > 0 && haveFirstRange && !sameFieldRange(low, high, firstLow, firstHigh) {
				keyIparm = 1
			}

			var generated *odfr.ParFile
			if parMode == "preset" {
				calibrated := presetSite
				if hasFreq {
					meanG := (presetSite.G[0].Value + presetSite.G[1].Value + presetSite.G[2].Value) / 3
					deltaG := (gaussPerGHz/center)*freqGHz - meanG
					for j := range calibrated.G {
						calibrated.G[j].Value += deltaG
						if calibrated.G[j].Value <= 0 || !finiteStarter(calibrated.G[j].Value) {
							return nil, fmt.Errorf("task %d spectrum %d: frequency %g GHz does not match ESR field range", ti+1, si+1, freqGHz)
						}
					}
				}
				if si > 0 {
					calibrated.Content.Flag = 11
					if calibrated.Shift.Flag == 1 {
						calibrated.Shift.Flag = 11
					}
					if hasFreq {
						for j := range calibrated.G {
							calibrated.G[j].Flag += 10
						}
					}
				}
				generated = starterPar(calibrated, center, low-center, high-center, keyIparm)
				generated.ShiftExp = effectiveShiftExp
				generated.KeySpExp = effectiveKeySpExp
			} else {
				tplLow := sourcePar.B0 + sourcePar.FieldI
				tplHigh := sourcePar.B0 + sourcePar.FieldF
				keepGrid := sameFieldRange(low, high, tplLow, tplHigh)
				effectiveKeyIparm := keyIparm
				if hasExplicitSource {
					if tplHigh > low && tplLow < high {
						keepGrid = true
						effectiveKeyIparm = sourcePar.KeyIparm
					} else if si == 0 {
						effectiveKeyIparm = sourcePar.KeyIparm
					}
				}
				generated = cloneParForSeries(sourcePar, center, low, high, effectiveKeyIparm, keepGrid)
				generated.ShiftExp = effectiveShiftExp
				generated.KeySpExp = effectiveKeySpExp
			}
			generated.Path = parAbs
			plannedPars[parKey] = generated
			plannedParPaths[parKey] = parAbs
			plannedParOrder = append(plannedParOrder, parKey)
			taskPars[si] = generated
		}

		// Resolve or plan ODF for this task.
		odfAbs := Resolve(dir, task.OdfIn)
		odfKey := pathCollisionKey(odfAbs)
		first := task.Spectra[0]
		siteCount := len(taskPars[0].Sites)
		var taskOdf *odfr.OdfFile

		if regularFile(odfAbs) {
			data, readErr := os.ReadFile(odfAbs)
			if readErr != nil {
				return nil, fmt.Errorf("task %d: read %q: %w", ti+1, task.OdfIn, readErr)
			}
			if parsedOdf, parseErr := odfr.ParseOdf(odfAbs, data, first.OdfType, siteCount); parseErr == nil {
				taskOdf = parsedOdf
			}
		} else {
			if _, statErr := os.Lstat(odfAbs); !errors.Is(statErr, os.ErrNotExist) {
				return nil, fmt.Errorf("task %d: ODF input %q is inaccessible", ti+1, task.OdfIn)
			}
			if err := ensureInsideDir(dir, odfAbs, "new ODF file"); err != nil {
				return nil, err
			}
			if _, collide := plannedPars[odfKey]; collide {
				return nil, fmt.Errorf("task %d: new ODF path %q collides with a generated PAR path", ti+1, task.OdfIn)
			}
			if prev, exists := plannedOdfs[odfKey]; exists {
				if prev.kind != first.OdfType || prev.sites != siteCount {
					return nil, fmt.Errorf("task %d: incompatible tasks share missing ODF input %q", ti+1, task.OdfIn)
				}
				taskOdf, _ = odfr.ParseOdf(odfAbs, prev.data, prev.kind, prev.sites)
			} else {
				var odfBytes []byte
				if len(explicitTemplateOdfBytes) > 0 {
					parsed, parseErr := odfr.ParseOdf(explicitTemplateOdfPath, explicitTemplateOdfBytes, first.OdfType, siteCount)
					if parseErr != nil {
						return nil, fmt.Errorf("task %d: ODF template %q does not match ODF type %d and %d site(s): %w",
							ti+1, req.OdfTemplatePath, first.OdfType, siteCount, parseErr)
					}
					taskOdf = parsed
					odfBytes = explicitTemplateOdfBytes
				} else {
					model := odfr.MinimalOdf(first.OdfType, siteCount)
					model.Control = 1
					model.Path = odfAbs
					odfBytes, err = odfr.MarshalOdf(model)
					if err != nil {
						return nil, err
					}
					taskOdf = model
				}
				plannedOdfs[odfKey] = plannedOdfMeta{absPath: odfAbs, kind: first.OdfType, sites: siteCount, data: odfBytes}
				plannedOdfOrder = append(plannedOdfOrder, odfKey)
			}
		}

		if taskOdf != nil {
			// Recompute FileNprm only across newly generated PARs (never mutate existing PARs).
			odfr.RecomputeFileNprm(taskPars, taskOdf)
		}
	}

	// Marshal all newly planned PAR and ODF files before writing anything.
	writes := make([]plannedWrite, 0, len(plannedParOrder)+len(plannedOdfOrder))
	for _, key := range plannedParOrder {
		absPath := plannedParPaths[key]
		data, marshalErr := odfr.MarshalPar(plannedPars[key])
		if marshalErr != nil {
			return nil, fmt.Errorf("marshal %s: %w", filepath.Base(absPath), marshalErr)
		}
		rel, _ := filepath.Rel(dir, absPath)
		writes = append(writes, plannedWrite{absPath: absPath, relPath: filepath.ToSlash(rel), data: data})
	}
	for _, key := range plannedOdfOrder {
		meta := plannedOdfs[key]
		rel, _ := filepath.Rel(dir, meta.absPath)
		writes = append(writes, plannedWrite{absPath: meta.absPath, relPath: filepath.ToSlash(rel), data: meta.data})
	}

	createdAbs := make([]string, 0, len(writes)+2)
	createdDirs := make([]string, 0, len(writes))
	createdRel := make([]string, 0, len(writes))
	fingerprints := make(map[string][sha256.Size]byte, len(writes)+1)
	namReplaced := false
	backupAbs := ""
	defer func() {
		if err == nil {
			return
		}
		if namReplaced && namExists {
			_ = config.AtomicWrite(namPath, existingNamBytes, existingNamMode)
		}
		for i := len(createdAbs) - 1; i >= 0; i-- {
			_ = os.Remove(createdAbs[i])
		}
		for i := len(createdDirs) - 1; i >= 0; i-- {
			_ = os.Remove(createdDirs[i])
		}
	}()

	for _, item := range writes {
		if mkErr := mkdirAllTracked(dir, filepath.Dir(item.absPath), &createdDirs); mkErr != nil {
			return nil, mkErr
		}
		if wErr := writeExclusive(item.absPath, item.data, 0o644); wErr != nil {
			return nil, wErr
		}
		createdAbs = append(createdAbs, item.absPath)
		createdRel = append(createdRel, item.relPath)
		fingerprints[item.absPath] = sha256.Sum256(item.data)
	}

	var backupRel string
	if namExists {
		if req.CreateBackup {
			backupAbs, err = nextNamBackupPath(namPath)
			if err != nil {
				return nil, err
			}
			if err = writeExclusive(backupAbs, existingNamBytes, existingNamMode); err != nil {
				return nil, err
			}
			createdAbs = append(createdAbs, backupAbs)
			if rel, relErr := filepath.Rel(dir, backupAbs); relErr == nil {
				backupRel = filepath.ToSlash(rel)
			} else {
				backupRel = filepath.Base(backupAbs)
			}
		}
		if err = config.AtomicWrite(namPath, namData, existingNamMode); err != nil {
			return nil, err
		}
		namReplaced = true
	} else {
		if err = writeExclusive(namPath, namData, 0o644); err != nil {
			return nil, err
		}
		createdAbs = append(createdAbs, namPath)
	}
	fingerprints[namPath] = sha256.Sum256(namData)

	return &BuildNamResult{
		NamPath:             namPath,
		Backup:              backupRel,
		CreatedFiles:        createdRel,
		WrittenFingerprints: fingerprints,
	}, nil
}
