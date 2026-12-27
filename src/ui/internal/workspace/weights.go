package workspace

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
)

type WeightState struct {
	Path                string                       `json:"path"`
	Exists              bool                         `json:"exists"`
	ExpectedPoints      int                          `json:"expectedPoints"`
	ActualPoints        int                          `json:"actualPoints"`
	Valid               bool                         `json:"valid"`
	Spectra             [][]float64                  `json:"spectra"`
	Issues              []string                     `json:"issues"`
	WrittenFingerprints map[string][sha256.Size]byte `json:"-"`
}

// PARreadN caps each input at MXSPT, then inherits the first spectrum's
// integer settings where keyiparm=0. ODFR4 sums those effective NFLD values.
func weightPointCounts(dir string, nam *odfr.NamFile, task int) ([]int, error) {
	const maxSpectrumPoints = 4096
	if err := validateRunTask(nam, task); err != nil {
		return nil, err
	}
	spectra := nam.Tasks[task].Spectra
	counts := make([]int, len(spectra))
	for i, spec := range spectra {
		par, err := odfr.ReadPar(Resolve(dir, spec.ParIn))
		if err != nil {
			return nil, fmt.Errorf("spectrum %d: %w", i+1, err)
		}
		if par.Nfld <= 0 {
			return nil, fmt.Errorf("spectrum %d: NFLD must be positive", i+1)
		}
		counts[i] = min(par.Nfld, maxSpectrumPoints)
		if i > 0 && par.KeyIparm == 0 {
			counts[i] = counts[0]
		}
	}
	return counts, nil
}

// LoadWeights mirrors the solver's weight, then weight.dat search. Once a file
// is opened, invalid contents do not cause the second name to be tried.
func LoadWeights(dir string, nam *odfr.NamFile, task int) (*WeightState, error) {
	counts, err := weightPointCounts(dir, nam, task)
	if err != nil {
		return nil, err
	}
	state := &WeightState{Path: Resolve(dir, "weight"), Issues: []string{}}
	for _, count := range counts {
		state.ExpectedPoints += count
	}
	for _, name := range []string{"weight", "weight.dat"} {
		path := Resolve(dir, name)
		data, err := readWeightFile(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			if !state.Exists {
				state.Path = path
				state.Exists = true
			}
			state.Issues = append(state.Issues, err.Error())
			continue
		}
		state.Exists, state.Path = true, path
		values, issues := odfr.ParseWeightRecords(path, data)
		state.Issues = append([]string{}, issues...)
		state.ActualPoints = len(values)
		state.Valid = len(issues) == 0 && len(values) == state.ExpectedPoints
		if !state.Valid && len(values) != state.ExpectedPoints {
			state.Issues = append(state.Issues, fmt.Sprintf("Expected %d weights, found %d.", state.ExpectedPoints, len(values)))
		}
		if state.Valid {
			state.Spectra = splitWeights(values, counts)
		}
		break
	}
	if !state.Valid {
		state.Spectra = splitWeights(nil, counts)
	}
	return state, nil
}

func readWeightFile(path string) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%s is not a regular file", path)
	}
	return os.ReadFile(path)
}

func splitWeights(values []float64, counts []int) [][]float64 {
	spectra := make([][]float64, len(counts))
	offset := 0
	for i, count := range counts {
		spectra[i] = make([]float64, count)
		if values == nil {
			for j := range spectra[i] {
				spectra[i][j] = 1
			}
		} else {
			copy(spectra[i], values[offset:offset+count])
		}
		offset += count
	}
	return spectra
}

// SaveWeights expects the application to hold the workspace lock. It validates
// each spectrum before preparing the single Fortran weight file.
func SaveWeights(dir string, nam *odfr.NamFile, task int, spectra [][]float64) (*WeightState, error) {
	counts, err := weightPointCounts(dir, nam, task)
	if err != nil {
		return nil, err
	}
	if len(spectra) != len(counts) {
		return nil, fmt.Errorf("expected weights for %d spectra, got %d", len(counts), len(spectra))
	}
	var data []byte
	points := 0
	for i, spectrum := range spectra {
		if len(spectrum) != counts[i] {
			return nil, fmt.Errorf("spectrum %d: expected %d weights (NFLD), got %d", i+1, counts[i], len(spectrum))
		}
		for j, weight := range spectrum {
			if math.IsNaN(weight) || math.IsInf(weight, 0) {
				return nil, fmt.Errorf("spectrum %d point %d: expected a finite weight", i+1, j+1)
			}
			data = strconv.AppendFloat(data, weight, 'g', -1, 64)
			data = append(data, '\n')
		}
		points += len(spectrum)
	}
	path, target, mode, err := weightWritePath(dir)
	if err != nil {
		return nil, err
	}
	if err := config.AtomicWrite(target, data, mode); err != nil {
		return nil, err
	}
	sum := sha256.Sum256(data)
	return &WeightState{Path: path, Exists: true, ExpectedPoints: points, ActualPoints: points,
		Valid: true, Spectra: spectra, Issues: []string{},
		WrittenFingerprints: map[string][sha256.Size]byte{path: sum, target: sum}}, nil
}

func weightWritePath(dir string) (path, target string, mode os.FileMode, err error) {
	for _, name := range []string{"weight", "weight.dat"} {
		path := Resolve(dir, name)
		if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
			continue
		} else if err != nil {
			return "", "", 0, err
		}
		target, err := filepath.EvalSymlinks(path)
		if err != nil {
			return "", "", 0, err
		}
		info, err := os.Stat(target)
		if err != nil {
			return "", "", 0, err
		}
		if !info.Mode().IsRegular() {
			return "", "", 0, fmt.Errorf("%s is not a regular file", path)
		}
		return path, target, info.Mode().Perm(), nil
	}
	path = Resolve(dir, "weight")
	return path, path, 0o644, nil
}
