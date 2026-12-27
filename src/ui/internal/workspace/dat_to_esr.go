package workspace

import (
	"bytes"
	cryptorand "crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

type DatToEsrRequest struct {
	Label        string
	Task         int
	Spectrum     int
	Source       string
	Mode         string
	NewFilename  string
	NoiseSNR     float64
	Seed         int64
	SaveTruthPar bool
}

type PromotedESR struct {
	Filename            string
	Backup              string
	Seed                int64
	WrittenFingerprints map[string][sha256.Size]byte `json:"-"`
}

// PromoteDatToEsr converts a single archived model into experimental input.
// The caller holds the workspace lease through the returned snapshot refresh.
func PromoteDatToEsr(dir string, nam *odfr.NamFile, req DatToEsrRequest) (PromotedESR, error) {
	var result PromotedESR
	if err := validateRunTask(nam, req.Task); err != nil {
		return result, err
	}
	selected := nam.Tasks[req.Task]
	if req.Spectrum < 0 || req.Spectrum >= len(selected.Spectra) {
		return result, errors.New("select an available spectrum")
	}
	if req.Mode != "new" && req.Mode != "replace" {
		return result, fmt.Errorf("unknown ESR destination mode %q", req.Mode)
	}
	if !promotionFinite(req.NoiseSNR) || req.NoiseSNR < 0 {
		return result, errors.New("noise SNR must be a finite nonnegative number")
	}
	if req.Source != "start" && req.Source != "finish" {
		return result, fmt.Errorf("unknown spectrum source %q", req.Source)
	}
	labeled, err := ApplyLabel(nam, req.Label)
	if err != nil {
		return result, err
	}
	input := selected.Spectra[req.Spectrum]
	output := labeled.Tasks[req.Task].Spectra[req.Spectrum]
	datName, truthName := output.SpecOut, output.ParOut
	if req.Source == "start" {
		datName = StartPath(input, output, req.Label, SpectrumCount(nam) > 1)
		truthName = input.ParIn
	}
	if strings.TrimSpace(datName) == "" {
		return result, fmt.Errorf("the selected %s DAT has no filename", req.Source)
	}
	dat, err := odfr.ReadODFRDat(Resolve(dir, datName))
	if err != nil {
		return result, fmt.Errorf("read %s DAT: %w", req.Source, err)
	}

	first, err := odfr.ReadPar(Resolve(dir, selected.Spectra[0].ParIn))
	if err != nil {
		return result, fmt.Errorf("read first input PAR: %w", err)
	}
	// PARreadN always uses the first spectrum's experimental scale and shift,
	// including for later spectra with KeyIparm different from zero.
	if first.KeySpExp == 0 {
		return result, errors.New("KeySpExp must be nonzero to recover the experimental signal")
	}
	current := first
	if req.Spectrum != 0 {
		current, err = odfr.ReadPar(Resolve(dir, input.ParIn))
		if err != nil {
			return result, fmt.Errorf("read selected input PAR: %w", err)
		}
	}
	frequency, err := promotionFrequency(dir, input.SpecIn, first, current)
	if err != nil {
		return result, err
	}
	seed := req.Seed
	if seed == 0 {
		var entropy [8]byte
		if _, err := cryptorand.Read(entropy[:]); err != nil {
			return result, fmt.Errorf("generate noise seed: %w", err)
		}
		seed = int64(binary.LittleEndian.Uint64(entropy[:]))
		if seed == 0 {
			seed = 1
		}
	}
	esr, err := promotedESRData(dat, first, frequency, req.Source, req.NoiseSNR, seed)
	if err != nil {
		return result, err
	}

	var truth []byte
	if req.SaveTruthPar {
		if strings.TrimSpace(truthName) == "" {
			return result, fmt.Errorf("the selected %s truth PAR has no filename", req.Source)
		}
		truthPar, err := odfr.ReadPar(Resolve(dir, truthName))
		if err != nil {
			return result, fmt.Errorf("read %s truth PAR: %w", req.Source, err)
		}
		truth = truthPar.Source
	}

	destination := input.SpecIn
	if req.Mode == "new" {
		destination = req.NewFilename
		if err := ValidateLabel(destination); err != nil {
			return result, fmt.Errorf("invalid new ESR filename: %w", err)
		}
		if destination != filepath.Base(destination) {
			return result, errors.New("new ESR filename must be local to the workspace")
		}
	}
	extension := filepath.Ext(destination)
	if !strings.EqualFold(extension, ".esr") || strings.TrimSuffix(filepath.Base(destination), extension) == "" {
		return result, errors.New("the destination must have an ESR filename")
	}
	target, err := promotionLocalPath(dir, destination)
	if err != nil {
		return result, err
	}
	result = PromotedESR{Filename: target, Seed: seed}

	truthPath := ""
	if truth != nil {
		name := "truth.par"
		if len(selected.Spectra) > 1 {
			name = stem(target) + "_truth.par"
		}
		truthPath = filepath.Join(filepath.Dir(target), name)
	}

	transactional := make(promotionWrites)
	result.WrittenFingerprints = map[string][sha256.Size]byte{target: sha256.Sum256(esr)}
	if truthPath != "" {
		result.WrittenFingerprints[truthPath] = sha256.Sum256(truth)
	}
	if req.Mode == "new" {
		err = promoteNewESR(dir, nam, req, transactional, target, esr, truthPath, truth, result.WrittenFingerprints)
	} else {
		result.Backup, err = replacePromotedESR(transactional, target, esr, truthPath, truth, result.WrittenFingerprints)
	}
	if err != nil {
		return PromotedESR{}, errors.Join(err, transactional.rollback())
	}
	return result, nil
}

func promoteNewESR(dir string, nam *odfr.NamFile, req DatToEsrRequest, writes promotionWrites,
	target string, esr []byte, truthPath string, truth []byte, fingerprints map[string][sha256.Size]byte) error {
	namPath, err := promotionLocalPath(dir, nam.Path)
	if err != nil {
		return err
	}
	next, err := ApplyLabel(nam, "")
	if err != nil {
		return err
	}
	next.Tasks[req.Task].Spectra[req.Spectrum].SpecIn = req.NewFilename
	updated, err := odfr.MarshalNam(next)
	if err != nil {
		return fmt.Errorf("update NAM spectrum path: %w", err)
	}
	if sameCanonicalPath(dir, nam.Path) {
		if err := RecoverSolverNam(dir); err != nil {
			return err
		}
	}
	info, err := unchangedPromotionFile(namPath, nam.Source)
	if err != nil {
		return err
	}
	if err := writes.create(target, esr, 0o644); err != nil {
		return err
	}
	if truth != nil {
		if err := writes.create(truthPath, truth, 0o644); err != nil {
			return err
		}
	}
	// Publish the NAM last, after both new files have been closed successfully.
	fingerprints[namPath] = sha256.Sum256(updated)
	return replacePromotionFile(namPath, nam.Source, updated, info)
}

func replacePromotedESR(writes promotionWrites, target string, esr []byte, truthPath string, truth []byte, fingerprints map[string][sha256.Size]byte) (string, error) {
	info, err := os.Lstat(target)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s must be a regular ESR file", target)
	}
	original, err := os.ReadFile(target)
	if err != nil {
		return "", err
	}
	if truth != nil {
		if err := writes.create(truthPath, truth, 0o644); err != nil {
			return "", err
		}
	}
	var backup string
	if !strings.HasPrefix(strings.ToLower(filepath.Base(target)), "synth") &&
		!bytes.Contains(original, []byte("# Synthetic EPR")) {
		backup, err = writes.backup(target, original, info.Mode().Perm())
		if err != nil {
			return "", err
		}
		fingerprints[backup] = sha256.Sum256(original)
	}
	return backup, replacePromotionFile(target, original, esr, info)
}

func promotionLocalPath(dir, name string) (string, error) {
	target := Resolve(dir, name)
	inside := func(root, path string) bool {
		rel, err := filepath.Rel(root, path)
		return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
	}
	if !inside(dir, target) {
		return "", fmt.Errorf("%s is outside the workspace", target)
	}
	root, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	parent, err := filepath.EvalSymlinks(filepath.Dir(target))
	if err != nil {
		return "", err
	}
	if !inside(root, parent) {
		return "", fmt.Errorf("%s is outside the workspace", target)
	}
	return filepath.Join(parent, filepath.Base(target)), nil
}

func unchangedPromotionFile(path string, original []byte) (os.FileInfo, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%s must be a regular file", path)
	}
	current, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if !bytes.Equal(current, original) {
		return nil, fmt.Errorf("file changed before spectrum promotion: %s", path)
	}
	return info, nil
}

func replacePromotionFile(path string, original, updated []byte, info os.FileInfo) error {
	current, err := unchangedPromotionFile(path, original)
	if err != nil {
		return err
	}
	if !os.SameFile(info, current) {
		return fmt.Errorf("file was replaced before spectrum promotion: %s", path)
	}
	return config.AtomicWrite(path, updated, current.Mode().Perm())
}

type promotionWrites map[string]os.FileInfo

func (w promotionWrites) create(path string, data []byte, mode os.FileMode) error {
	if err := createExclusive(path, data, mode); err != nil {
		return fmt.Errorf("create %s: %w", path, err)
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	w[path] = info
	return nil
}

func (w promotionWrites) backup(target string, data []byte, mode os.FileMode) (string, error) {
	path := target + ".bak"
	if err := w.create(path, data, mode); !errors.Is(err, os.ErrExist) {
		return path, err
	}
	timed := path + "." + time.Now().UTC().Format("20060102T150405.000000000Z")
	path = timed
	for i := 1; ; i++ {
		if err := w.create(path, data, mode); !errors.Is(err, os.ErrExist) {
			return path, err
		}
		path = fmt.Sprintf("%s.%d", timed, i)
	}
}

func (w promotionWrites) rollback() error {
	var failures error
	for path, created := range w {
		info, err := os.Lstat(path)
		switch {
		case errors.Is(err, os.ErrNotExist):
			continue
		case err != nil:
			failures = errors.Join(failures, err)
		case !os.SameFile(created, info):
			failures = errors.Join(failures, fmt.Errorf("file replaced before rollback: %s", path))
		default:
			failures = errors.Join(failures, os.Remove(path))
		}
	}
	return failures
}

func promotionFrequency(dir, previous string, first, selected *odfr.ParFile) (float64, error) {
	path := Resolve(dir, previous)
	if previous != "" && regularFile(path) {
		if spectrum, err := odfr.ReadESR(path, 0, 1); err == nil {
			if freq, ok := spectrum.Metadata["freq_ghz"].(float64); ok {
				return freq, nil
			}
		}
	}
	b0 := selected.B0
	g := selected.Sites[0].G
	if selected != first {
		inherited := odfr.ComputeInheritance([]*odfr.ParFile{first, selected})[1]
		if inherited["b0"] {
			b0 = first.B0
		}
		for i := range g {
			if inherited[fmt.Sprintf("sites.0.g.%d.value", i)] {
				g[i] = first.Sites[0].G[i]
			}
		}
	}
	average := 0.0
	for _, component := range g {
		if !promotionFinite(component.Value) || component.Value <= 0 {
			return 0, errors.New("the original ESR has no frequency and the input g components must be positive")
		}
		average += component.Value / 3
	}
	freq := average * (b0 / gaussPerGHz)
	if !promotionFinite(freq) || freq <= 0 {
		return 0, errors.New("the original ESR has no frequency and B0 does not yield a positive frequency")
	}
	return freq, nil
}

func promotedESRData(curve *odfr.Spectrum, first *odfr.ParFile, frequency float64, source string, snr float64, seed int64) ([]byte, error) {
	points := len(curve.Hmod)
	if points < 2 || points != len(curve.SmodTotal) {
		return nil, errors.New("the DAT must contain at least two complete model points")
	}
	if expected, ok := curve.Metadata["points"].(int); ok && expected != points {
		return nil, fmt.Errorf("the DAT declares %d model points but contains %d", expected, points)
	}
	peak := 0.0
	for i, field := range curve.Hmod {
		if !promotionFinite(field) || !promotionFinite(curve.SmodTotal[i]) {
			return nil, fmt.Errorf("non-finite model value at point %d", i+1)
		}
		if i > 0 && field <= curve.Hmod[i-1] {
			return nil, fmt.Errorf("the model field must increase strictly at point %d", i+1)
		}
		peak = max(peak, math.Abs(curve.SmodTotal[i]))
	}
	var sigma float64
	if snr > 0 {
		sigma = peak / snr
		if !promotionFinite(sigma) {
			return nil, errors.New("the noise amplitude is out of range")
		}
	}
	noise := rand.New(rand.NewPCG(uint64(seed), 0))
	var out bytes.Buffer
	fmt.Fprintf(&out, "# Synthetic EPR spectrum from ODFR5-UI (source=%s, snr=%g, seed=%d)\nFreq. = %g\nSpectr:\n", source, snr, seed, frequency)
	previous := math.Inf(-1)
	for i, field := range curve.Hmod {
		storedField := field + first.ShiftExp
		signal := curve.SmodTotal[i]
		if sigma != 0 {
			signal += sigma * noise.NormFloat64()
		}
		signal /= float64(first.KeySpExp)
		if !promotionFinite(storedField) || !promotionFinite(signal) || storedField <= previous {
			return nil, fmt.Errorf("experimental field or signal cannot be represented at point %d", i+1)
		}
		fmt.Fprintf(&out, "%g %g\n", storedField, signal)
		previous = storedField
	}
	roundTrip, err := odfr.ParseESR("promoted ESR", out.Bytes(), first.ShiftExp, first.KeySpExp)
	if err != nil {
		return nil, err
	}
	if len(roundTrip.Hexp) != points {
		return nil, fmt.Errorf("ODFR would retain only %d of %d model points when reading the ESR", len(roundTrip.Hexp), points)
	}
	return out.Bytes(), nil
}

func promotionFinite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }
