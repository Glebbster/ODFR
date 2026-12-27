package odfr

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

type Spectrum struct {
	Path          string         `json:"path"`
	SpectrumIndex int            `json:"spectrumIndex"`
	Hexp          []float64      `json:"hExp"`
	Sexp          []float64      `json:"sExp"`
	Hmod          []float64      `json:"hMod"`
	SmodTotal     []float64      `json:"sModTotal"`
	Components    [][]float64    `json:"components"`
	Metadata      map[string]any `json:"metadata"`
}

type OptimizationStep struct {
	Spectrum
	Index       int        `json:"index"`
	Iteration   int        `json:"iteration"`
	Evaluations int        `json:"evaluations"`
	Spectra     []Spectrum `json:"spectra"`
}

var ErrIncompleteStep = errors.New("optimization step is incomplete")

var esrFrequency = regexp.MustCompile(`(?i)\bfreq\.[ \t]*=[ \t]*([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eEdD][+-]?[0-9]+)?)(?:[ \t,;]|$)`)

func ReadESR(path string, shiftExp float64, keySpExp int) (*Spectrum, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseESR(path, data, shiftExp, keySpExp)
}

func ParseESR(path string, data []byte, shiftExp float64, keySpExp int) (*Spectrum, error) {
	doc := newReader(path, data, detectEncoding(data))
	var metadata map[string]any
	for found := false; !found; {
		if doc.pos >= len(doc.source) {
			return nil, fmt.Errorf("%s: Spectr: header missing", path)
		}
		_, start, end := doc.line()
		field := data[start:min(start+12, end)]
		found = strings.TrimRight(string(field), " \r\n") == "Spectr:"
		if !found && metadata == nil {
			line := strings.TrimSpace(string(data[start:end]))
			if matches := esrFrequency.FindStringSubmatch(line); len(matches) > 0 {
				if value, err := readReal(matches[1]); err == nil && finite(value) && value > 0 {
					metadata = map[string]any{"freq_ghz": value}
				}
			}
		}
	}
	var fields, intensities []float64
	for doc.pos < len(data) {
		var field, intensity float64
		doc.row("ESR point", "", &field, &intensity)
		if doc.err != nil {
			break
		}
		fields = append(fields, field)
		intensities = append(intensities, intensity)
		// Only the latest record is needed for error reporting.
		doc.records = doc.records[:0]
	}
	if len(fields) == 0 {
		if doc.err != nil {
			return nil, doc.err
		}
		return nil, fmt.Errorf("%s: no spectrum data after Spectr:", path)
	}
	const maxInput = 4096
	h := make([]float64, maxInput)
	s := make([]float64, maxInput)
	// Match the two-pass read in specread. The initial pass counts
	// records past the storage limit, then a group of stride reads
	// uses a single output slot on the restarted pass. Both passes
	// share the buffers, as in the Fortran EXP common block.
	pass := func(stride int) int {
		h[0], s[0] = fields[0]-shiftExp, intensities[0]
		previous := fields[0] // the first comparison uses the unshifted value
		write, read := 1, 1
		for {
			ended := false
			for j := 0; j < stride; j++ {
				if read >= len(fields) {
					ended = true
					break
				}
				if write < maxInput-1 {
					h[write], s[write] = fields[read]-shiftExp, intensities[read]
					if write > 0 && h[write] == previous {
						write--
						sum := s[write] + intensities[read]
						if math.IsInf(sum, 0) {
							// Preserve the Fortran rounding for ordinary spectra.
							// Halve first only when the intermediate sum overflows.
							s[write] = s[write]/2 + intensities[read]/2
						} else {
							s[write] = sum / 2
						}
					}
					previous = h[write]
				}
				read++
			}
			write++
			if ended {
				return write
			}
		}
	}
	n := pass(1)
	if n > maxInput {
		n = pass(n/maxInput + 1)
	}
	for n > 1 && h[n-1] == 0 {
		n--
	}
	for i := range s[:n] {
		if !finite(h[i]) {
			return nil, fmt.Errorf("%s: shifted experimental field at point %d is out of range", path, i+1)
		}
		s[i] *= float64(keySpExp)
		if !finite(s[i]) {
			return nil, fmt.Errorf("%s: scaled experimental intensity at point %d is out of range", path, i+1)
		}
	}
	return &Spectrum{Path: path, Hexp: h[:n], Sexp: s[:n], Metadata: metadata}, nil
}

func ReadODFRDat(path string) (*Spectrum, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseODFRDat(path, data)
}

var datAssignment = regexp.MustCompile(`([A-Za-z_.]+)\s*=`)
var datCommentPrefix = regexp.MustCompile(`(?i)^(?:c[ 	]+|#[ 	]*)`)
var errNonFiniteDatNumber = errors.New("expected a finite number")

func ParseODFRDat(path string, data []byte) (*Spectrum, error) {
	result := &Spectrum{Path: path, Metadata: make(map[string]any)}
	table := false
	for i, line := range strings.Split(decode(data, detectEncoding(data)), "\n") {
		trimmed := strings.TrimSpace(strings.TrimPrefix(line, "\ufeff"))
		if trimmed == "" {
			continue
		}
		if !table {
			if isDatHeader(trimmed) {
				table = true
			} else if err := readDatMetadata(result, trimmed); err != nil {
				return nil, fmt.Errorf("%s:%d: %w", path, i+1, err)
			}
			continue
		}
		cols, err := datColumns(strings.TrimSuffix(line, "\r"))
		if err != nil || len(cols) < 2 {
			if len(result.Hexp)+len(result.Hmod) > 0 && !errors.Is(err, errNonFiniteDatNumber) &&
				!strings.ContainsAny(trimmed[:1], "+-.0123456789,") {
				break
			}
			if err != nil {
				return nil, fmt.Errorf("%s:%d: %w", path, i+1, err)
			}
			return nil, fmt.Errorf("%s:%d: malformed ODFR spectrum row", path, i+1)
		}
		if cols[0].valid && cols[1].valid {
			result.Hexp = append(result.Hexp, cols[0].value)
			result.Sexp = append(result.Sexp, cols[1].value)
		} else if cols[0].valid || cols[1].valid {
			return nil, fmt.Errorf("%s:%d: incomplete experimental field/signal pair", path, i+1)
		}
		if len(cols) >= 4 && cols[2].valid && cols[3].valid {
			components := cols[4:]
			for len(components) > 0 && !components[len(components)-1].valid {
				components = components[:len(components)-1]
			}
			if len(result.Hmod) == 0 {
				result.Components = make([][]float64, len(components))
			}
			if len(components) != len(result.Components) {
				return nil, fmt.Errorf("%s:%d: inconsistent model component count", path, i+1)
			}
			result.Hmod = append(result.Hmod, cols[2].value)
			result.SmodTotal = append(result.SmodTotal, cols[3].value)
			for index, component := range components {
				if !component.valid {
					return nil, fmt.Errorf("%s:%d: missing model component %d", path, i+1, index+1)
				}
				result.Components[index] = append(result.Components[index], component.value)
			}
		} else if (len(cols) >= 3 && cols[2].valid) || (len(cols) >= 4 && cols[3].valid) {
			return nil, fmt.Errorf("%s:%d: incomplete model field/signal pair", path, i+1)
		}
	}
	if !table {
		return nil, fmt.Errorf("%s: Hexp/Sexp/Hmod/Smod header missing", path)
	}
	if len(result.Hexp)+len(result.Hmod) == 0 {
		return nil, fmt.Errorf("%s: ODFR spectrum table is empty", path)
	}
	return result, nil
}

func isDatHeader(line string) bool {
	fields := strings.Fields(strings.ToLower(strings.ReplaceAll(line, ",", " ")))
	return len(fields) >= 4 && slices.Equal(fields[:4], []string{"hexp", "sexp", "hmod", "smod"})
}

// DatMode distinguishes a solver mode from an actual convergence report.
// Older solvers wrote a MINPACK placeholder even for Kcontrol 2 and 3.
func DatMode(line string) (mode, status string) {
	line = strings.TrimSpace(line)
	switch lower := strings.ToLower(line); {
	case lower == "forward calculation (no fit)":
		return "forward", ""
	case lower == "nl2sno mode (see history for solver status)":
		return "nl2sno", ""
	case strings.HasPrefix(lower, "minpack returned:"):
		status = strings.TrimSpace(line[len("minpack returned:"):])
		if strings.EqualFold(status, "Does not complete") {
			return "", status
		}
		return "minpack", status
	}
	return "", ""
}

func readDatMetadata(out *Spectrum, line string) error {
	if mode, status := DatMode(line); mode != "" || status != "" {
		if mode != "" {
			out.Metadata["solver_mode"] = mode
		}
		if status != "" {
			out.Metadata["fit_status"] = status
		}
		return nil
	}
	lower := strings.ToLower(line)
	switch {
	case strings.HasPrefix(lower, "eff. g:"), strings.HasPrefix(lower, "eff. a:"):
		name := line[:len("eff. g")]
		fields := strings.Fields(line[len("eff. g:"):])
		if len(fields) != 3 {
			return fmt.Errorf("%s: expected three finite numbers", name)
		}
		values := make([]float64, 3)
		for i, field := range fields {
			value, err := readReal(field)
			if err != nil || !finite(value) {
				return fmt.Errorf("%s (%d): %w", name, i+1, errNonFiniteDatNumber)
			}
			values[i] = value
		}
		key := "effective_" + lower[5:6]
		previous, _ := out.Metadata[key].([][]float64)
		out.Metadata[key] = append(previous, values)
	case strings.HasPrefix(lower, "odfr"):
		parts := strings.SplitN(line, ",", 4)
		keys := []string{"program", "experimental_file", "parameter_file", "odf_file"}
		for i, part := range parts {
			out.Metadata[keys[i]] = strings.TrimSpace(part)
		}
	default:
		return readDatAssignments(out, datCommentPrefix.ReplaceAllString(line, ""))
	}
	return nil
}

func datNumericMetadata(key string) bool {
	switch key {
	case "spectrum", "npts", "sse_w", "sse_unw", "red_w", "red_unw", "sse_w_sp", "sse_unw_sp",
		"sumrsq", "sprsq", "unweigh.nev", "weigh.nev", "pure.nev":
		return true
	}
	return false
}

func readDatAssignments(out *Spectrum, line string) error {
	entries := datAssignment.FindAllStringSubmatchIndex(line, -1)
	// A metadata record starts with a known assignment. Free-form comments
	// and older files without these records are valid.
	if len(entries) == 0 || entries[0][0] != 0 || !datNumericMetadata(strings.ToLower(line[entries[0][2]:entries[0][3]])) {
		return nil
	}
	for i, entry := range entries {
		name := line[entry[2]:entry[3]]
		key := strings.ToLower(name)
		if !datNumericMetadata(key) {
			continue
		}
		end := len(line)
		if i+1 < len(entries) {
			end = entries[i+1][0]
		}
		fields := strings.Fields(line[entry[1]:end])
		if len(fields) == 0 {
			return fmt.Errorf("%s: %w", name, errNonFiniteDatNumber)
		}
		value, err := readReal(strings.TrimSuffix(fields[0], ","))
		if err != nil || !finite(value) {
			return fmt.Errorf("%s: %w", name, errNonFiniteDatNumber)
		}
		switch key {
		case "spectrum":
			out.SpectrumIndex = int(value)
			out.Metadata["spectrum_index"] = int(value)
		case "npts":
			out.Metadata["points"] = int(value)
		default:
			out.Metadata[key] = value
		}
	}
	return nil
}

type datNumber struct {
	value float64
	valid bool
}

func parseDatNumber(raw string) (datNumber, error) {
	if raw == "" || raw == "," {
		return datNumber{}, nil
	}
	value, err := readReal(raw)
	if !finite(value) || strings.Trim(raw, "*") == "" {
		return datNumber{}, errNonFiniteDatNumber
	}
	if err != nil {
		return datNumber{}, errors.New("expected a finite number in the spectrum row")
	}
	return datNumber{value, true}, nil
}

func datColumnName(index int) string {
	if index < 4 {
		return [4]string{"Hexp", "Sexp", "Hmod", "Smod"}[index]
	}
	return fmt.Sprintf("component %d", index-3)
}

func datColumns(line string) ([]datNumber, error) {
	if len(line) >= 64 && line[0] == ' ' && strings.Contains(line, ",") {
		// SpecOut uses fixed 16-byte fields, with a comma in a missing
		// field. Reading those slots preserves holes after numeric fields.
		var slots []datNumber
		for i := 1; i < len(line); i += 16 {
			value, err := parseDatNumber(strings.TrimSpace(line[i:min(i+16, len(line))]))
			if errors.Is(err, errNonFiniteDatNumber) {
				return nil, fmt.Errorf("%s: %w", datColumnName(len(slots)), err)
			}
			if err != nil {
				slots = nil
				break
			}
			slots = append(slots, value)
		}
		if len(slots) >= 4 {
			return slots, nil
		}
	}
	var values []datNumber
	for _, part := range strings.Split(line, ",") {
		fields := strings.Fields(part)
		if len(fields) == 0 {
			values = append(values, datNumber{})
		}
		for _, raw := range fields {
			value, err := parseDatNumber(raw)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", datColumnName(len(values)), err)
			}
			values = append(values, value)
		}
	}
	return values, nil
}

func ReadOptimizationStep(path string) (*OptimizationStep, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseOptimizationStep(path, data)
}

func ParseOptimizationStep(path string, data []byte) (*OptimizationStep, error) {
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if strings.TrimSpace(lines[len(lines)-1]) != "# complete" {
		return nil, ErrIncompleteStep
	}
	result := &OptimizationStep{}
	name := filepath.Base(path)
	result.Index, _ = strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(name, "step_"), ".dat"))
	metadata := make(map[string]any)
	series := make(map[int]*Spectrum)
	for i, line := range lines[:len(lines)-1] {
		parts := strings.Fields(line)
		if len(parts) == 0 {
			continue
		}
		if parts[0] == "#" {
			if len(parts) < 3 {
				continue
			}
			switch parts[1] {
			case "iteration":
				result.Iteration, _ = strconv.Atoi(parts[2])
			case "evaluation":
				result.Evaluations, _ = strconv.Atoi(parts[2])
			case "SSE_W", "SSE_UNW":
				value, err := readReal(parts[2])
				if err == nil && finite(value) {
					metadata[strings.ToLower(parts[1])] = value
				}
			case "x_optimizer":
				var vector []float64
				for _, field := range parts[2:] {
					value, err := readReal(field)
					if err != nil || !finite(value) {
						return nil, fmt.Errorf("%s:%d: invalid optimizer coordinate", path, i+1)
					}
					vector = append(vector, value)
				}
				metadata["x_optimizer"] = vector
			}
			continue
		}
		if len(parts) != 3 {
			return nil, fmt.Errorf("%s:%d: expected spectrum index, field and model", path, i+1)
		}
		index, indexErr := strconv.Atoi(parts[0])
		field, fieldErr := readReal(parts[1])
		value, valueErr := readReal(parts[2])
		if indexErr != nil || fieldErr != nil || valueErr != nil || index < 1 || !finite(field) || !finite(value) {
			return nil, fmt.Errorf("%s:%d: invalid optimization spectrum row", path, i+1)
		}
		if series[index] == nil {
			series[index] = &Spectrum{Path: path, SpectrumIndex: index, Metadata: metadata}
		}
		series[index].Hmod = append(series[index].Hmod, field)
		series[index].SmodTotal = append(series[index].SmodTotal, value)
	}
	var indices []int
	for index := range series {
		indices = append(indices, index)
	}
	if len(indices) == 0 {
		return nil, fmt.Errorf("%s: optimization spectrum table is empty", path)
	}
	slices.Sort(indices)
	for _, index := range indices {
		result.Spectra = append(result.Spectra, *series[index])
	}
	result.Spectrum = result.Spectra[0]
	return result, nil
}

func finite(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0)
}
