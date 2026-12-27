package workspace

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"odfr-ui/internal/odfr"
)

const (
	starterPoints = 1024
	gaussPerGHz   = 714.4773
)

type BlankWorkspaceRequest struct {
	Dir     string  `json:"dir"`
	Preset  string  `json:"preset"`
	B0      float64 `json:"b0,omitempty"`
	FreqGHz float64 `json:"freqGHz,omitempty"`
}

type StarterParRequest struct {
	Dir    string `json:"dir"`
	Preset string `json:"preset"`
}

type starterFile struct {
	name string
	data []byte
}

func CreateBlankWorkspace(req BlankWorkspaceRequest) (*Snapshot, error) {
	site, err := starterSite(req.Preset)
	if err != nil {
		return nil, err
	}
	meanG := (site.G[0].Value + site.G[1].Value + site.G[2].Value) / 3
	var center float64
	var frequency float64
	if req.B0 != 0 {
		if req.B0 <= 0 || !finiteStarter(req.B0) {
			return nil, fmt.Errorf("enter a positive finite center field B0 in Gauss")
		}
		center = req.B0
	} else if req.FreqGHz != 0 {
		if req.FreqGHz <= 0 || !finiteStarter(req.FreqGHz) {
			return nil, fmt.Errorf("enter a positive finite frequency in GHz")
		}
		frequency = req.FreqGHz
		center = gaussPerGHz * frequency / meanG
	} else {
		center = 3350
	}
	// Cover the extreme principal g fields, hyperfine shifts and line wings.
	var gOffset, hyperfine float64
	for i := range site.G {
		gOffset = max(gOffset, math.Abs(center*(meanG/site.G[i].Value-1)))
		hyperfine = max(hyperfine, math.Abs(site.A[i].Value))
	}
	halfWidth := math.Ceil(max(50, gOffset+hyperfine*float64(site.In2)/2+24))
	low, high := center-halfWidth, center+halfWidth
	step := (2 * halfWidth) / (starterPoints - 1)
	if center <= 0 || !finiteStarter(low) || !finiteStarter(high) || low+step <= low || high-step >= high {
		return nil, fmt.Errorf("center field %g G cannot be represented on the starter field grid", center)
	}

	spec := odfr.NamSpectrum{ParIn: "start.par", ParOut: "res.par", SpecIn: "synth.esr", SpecOut: "res.dat"}
	par := starterPar(site, center, -halfWidth, halfWidth, 0)
	var esr strings.Builder
	esr.WriteString("# Synthetic EPR spectrum (ODFR5-UI)\n")
	if frequency > 0 {
		fmt.Fprintf(&esr, "Freq. = %s\n", strconv.FormatFloat(frequency, 'g', -1, 64))
	}
	esr.WriteString("Spectr:\n")
	for i := range starterPoints {
		fmt.Fprintf(&esr, "%.17g 0.0\n", low+float64(i)*step)
	}
	dir, release, err := lockStarterDirectory(req.Dir)
	if err != nil {
		return nil, err
	}
	defer release()
	return writeStarterWorkspace(dir, []odfr.NamSpectrum{spec}, []*odfr.ParFile{par},
		[]starterFile{{spec.SpecIn, []byte(esr.String())}})
}

func GenerateStarterPar(req StarterParRequest) (*Snapshot, error) {
	site, err := starterSite(req.Preset)
	if err != nil {
		return nil, err
	}
	dir, release, err := lockStarterDirectory(req.Dir)
	if err != nil {
		return nil, err
	}
	defer release()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(filepath.Ext(entry.Name()), ".nam") {
			return nil, fmt.Errorf("%s already contains a NAM file: %s", dir, entry.Name())
		}
	}
	scan, err := Scan(dir)
	if err != nil {
		return nil, err
	}
	if len(scan.Spectra) == 0 || len(scan.Spectra) > odfr.MaxSpectra || len(scan.Pars) > 0 {
		return nil, fmt.Errorf("select a folder with 1 to %d ESR files and no input PAR files", odfr.MaxSpectra)
	}

	spectra := make([]odfr.NamSpectrum, 0, len(scan.Spectra))
	pars := make([]*odfr.ParFile, 0, len(scan.Spectra))
	for i, path := range scan.Spectra {
		exp, err := odfr.ReadESR(Resolve(dir, path), 0, 1)
		if err != nil {
			return nil, err
		}
		if len(exp.Hexp) < 2 {
			return nil, fmt.Errorf("%s: need at least two experimental field points", path)
		}
		for j := 1; j < len(exp.Hexp); j++ {
			if exp.Hexp[j] <= exp.Hexp[j-1] {
				return nil, fmt.Errorf("%s: experimental field must increase for ODFR", path)
			}
		}
		low, high := exp.Hexp[0], exp.Hexp[len(exp.Hexp)-1]
		center := low/2 + high/2
		if center <= 0 || !(low < center && center < high) {
			return nil, fmt.Errorf("%s: invalid experimental field range", path)
		}

		calibrated := site
		frequency, hasFrequency := exp.Metadata["freq_ghz"].(float64)
		if hasFrequency {
			// PAR has no frequency field. Preserve the preset anisotropy
			// while matching the measured frequency at the window midpoint.
			meanG := (site.G[0].Value + site.G[1].Value + site.G[2].Value) / 3
			deltaG := (gaussPerGHz/center)*frequency - meanG
			for j := range calibrated.G {
				calibrated.G[j].Value += deltaG
				if calibrated.G[j].Value <= 0 || !finiteStarter(calibrated.G[j].Value) {
					return nil, fmt.Errorf("%s: frequency does not match the experimental field range", path)
				}
			}
		}
		// In MULTI, a secondary spectrum can have a different field grid.
		keyIparm := 0
		if i > 0 {
			keyIparm = 1
			calibrated.Content.Flag = 11
			if calibrated.Shift.Flag == 1 {
				calibrated.Shift.Flag = 11
			}
			if hasFrequency {
				// Local flags keep this spectrum's calibration when PARreadN
				// inherits shared parameters from the first spectrum.
				for j := range calibrated.G {
					calibrated.G[j].Flag += 10
				}
			}
		}
		spec := odfr.NamSpectrum{ParIn: "start.par", ParOut: "res.par", SpecIn: path, SpecOut: "res.dat"}
		if len(scan.Spectra) > 1 {
			base := strings.TrimSuffix(path, filepath.Ext(path))
			spec.ParIn = base + ".par"
			spec.ParOut = "Result_params/" + base + ".par"
			spec.SpecOut = "Result_data/" + base + ".dat"
		}
		spectra = append(spectra, spec)
		pars = append(pars, starterPar(calibrated, center, low-center, high-center, keyIparm))
	}
	return writeStarterWorkspace(dir, spectra, pars, nil)
}

func starterSite(preset string) (odfr.SiteParams, error) {
	site := odfr.SiteParams{
		Nort: 1, Cgtol: 1e-5, Basis: [5]int{20, 11, 10, 4, 0},
		// At fixed B0, ODFR cannot distinguish different absolute g
		// values of a single isotropic site. The field shift is identifiable.
		G:       [3]odfr.ParamVal{{Value: 2.006}, {Value: 2.006}, {Value: 2.006}},
		Shift:   odfr.ParamVal{Flag: 1},
		W:       [3]odfr.ParamVal{{Value: 1.5, Flag: 1}, {Value: 1.5, Flag: 5}, {Value: 1.5, Flag: 5}},
		D:       [3]odfr.ParamVal{{Value: 1e8}, {Value: 1e8}, {Value: 1e8}},
		Gib0:    odfr.ParamVal{Value: 1},
		Content: odfr.ParamVal{Value: 1, Flag: 1},
	}
	switch strings.ToLower(strings.TrimSpace(preset)) {
	case "", "singlet":
	case "nitroxide":
		site.In2 = 2
		site.Shift.Flag = 0
		site.G = [3]odfr.ParamVal{{Value: 2.0088, Flag: 2}, {Value: 2.0061}, {Value: 2.0022}}
		site.A = [3]odfr.ParamVal{{Value: 6}, {Value: 6}, {Value: 34}}
	case "doublet":
		site.In2 = 1
		site.A = [3]odfr.ParamVal{{Value: 15}, {Value: 15}, {Value: 15}}
	default:
		return odfr.SiteParams{}, fmt.Errorf("unknown starter PAR preset %q", preset)
	}
	site.Basis[4] = site.In2
	if site.In2 != 0 {
		site.Nstep = 1000
	}
	return site, nil
}

func starterPar(site odfr.SiteParams, center, lower, upper float64, keyIparm int) *odfr.ParFile {
	return &odfr.ParFile{
		Kcontrol: 3, KeyIparm: keyIparm, KeyCov: 3, Nfld: starterPoints, Naver: 1,
		KeySpExp: 1, KeySpCalc: 1, Rmsn: 1, B0: center, FieldI: lower, FieldF: upper,
		Xtol: 1e-5, Ftol: 1e-5, Gtol: 1e-6, Sites: []odfr.SiteParams{site},
	}
}

func finiteStarter(x float64) bool {
	return !math.IsNaN(x) && !math.IsInf(x, 0)
}

func lockStarterDirectory(path string) (string, func() error, error) {
	if strings.TrimSpace(path) == "" {
		return "", nil, fmt.Errorf("select a workspace directory")
	}
	dir, err := filepath.Abs(path)
	if err != nil {
		return "", nil, err
	}
	info, err := os.Stat(dir)
	if err != nil {
		return "", nil, err
	}
	if !info.IsDir() {
		return "", nil, fmt.Errorf("%s is not a workspace directory", dir)
	}
	release, err := Lock(dir)
	return dir, release, err
}

func writeStarterWorkspace(dir string, spectra []odfr.NamSpectrum, pars []*odfr.ParFile, files []starterFile) (_ *Snapshot, err error) {
	task := odfr.NamTask{Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par", Spectra: spectra}
	odf := odfr.MinimalOdf(0, 1)
	odf.Control = 1
	odfr.RecomputeFileNprm(pars, odf)
	for i, par := range pars {
		data, err := odfr.MarshalPar(par)
		if err != nil {
			return nil, err
		}
		files = append(files, starterFile{spectra[i].ParIn, data})
	}
	odfData, err := odfr.MarshalOdf(odf)
	if err != nil {
		return nil, err
	}
	nam := &odfr.NamFile{Path: Resolve(dir, CanonicalNam), Tasks: []odfr.NamTask{task}}
	namData, err := odfr.MarshalNam(nam)
	if err != nil {
		return nil, err
	}
	files = append(files, starterFile{task.OdfIn, odfData}, starterFile{CanonicalNam, namData})

	seen := make(map[string]bool, len(files))
	for _, file := range files {
		key := strings.ToLower(file.name)
		if seen[key] {
			return nil, fmt.Errorf("more than one starter input maps to %q", file.name)
		}
		seen[key] = true
		path := Resolve(dir, file.name)
		if _, err := os.Lstat(path); err == nil {
			return nil, fmt.Errorf("%s: %w", path, os.ErrExist)
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
	}
	created := make([]string, 0, len(files))
	defer func() {
		if err != nil {
			for i := len(created) - 1; i >= 0; i-- {
				err = errors.Join(err, os.Remove(created[i]))
			}
		}
	}()
	for _, file := range files[:len(files)-1] {
		path := Resolve(dir, file.name)
		if err := createExclusive(path, file.data, 0o644); err != nil {
			return nil, err
		}
		created = append(created, path)
	}
	// Match the existing NAM creation path. The native runner needs to replace
	// this file immediately, which can fail transiently on Windows when it was
	// published using a hard link.
	if err := writeExclusive(nam.Path, namData, 0o644); err != nil {
		return nil, err
	}
	created = append(created, nam.Path)
	return Open(dir, CanonicalNam)
}

// createExclusive publishes the closed temporary file without replacing an
// existing destination. O_EXCL provides the same collision protection on
// filesystems that do not support hard links.
func createExclusive(path string, data []byte, mode os.FileMode) error {
	temp, err := os.CreateTemp(filepath.Dir(path), ".odfr-create-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if err = temp.Chmod(mode); err == nil {
		_, err = temp.Write(data)
	}
	if err = errors.Join(err, temp.Close()); err != nil {
		return err
	}
	if err = os.Link(temp.Name(), path); err == nil || errors.Is(err, os.ErrExist) {
		return err
	}
	return writeExclusive(path, data, mode)
}

func writeExclusive(path string, data []byte, mode os.FileMode) error {
	out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	_, err = out.Write(data)
	if err = errors.Join(err, out.Close()); err != nil {
		return errors.Join(err, os.Remove(path))
	}
	return nil
}
