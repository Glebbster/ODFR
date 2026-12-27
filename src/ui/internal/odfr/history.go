package odfr

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
)

const (
	historyLossTolerance = 1e-4
	strongCorrelation    = 0.85
)

// CorrelationPair uses one-based optimizer indices, with I < J.
type CorrelationPair struct {
	I int     `json:"i"`
	J int     `json:"j"`
	R float64 `json:"r"`
}

type HistoryReport struct {
	NL2Status  string   `json:"nl2Status,omitempty"`
	Nprm       int      `json:"nprm"`
	SSEW       float64  `json:"sseW"`
	SSEUnw     float64  `json:"sseUnw"`
	CpuSeconds *float64 `json:"cpuSeconds,omitempty"`
}

type CovarianceSummary struct {
	HistoryReport
	Values             []float64         `json:"values"`
	Sigmas             []float64         `json:"sigmas"`
	StrongCorrelations []CorrelationPair `json:"strongCorrelations"`
}

// ParseHistoryCovariance returns the last matching completed report. A history
// without a matching covariance block returns nil and no error.
func ParseHistoryCovariance(path string, expectedNprm int, expectedSSEW *float64) (*CovarianceSummary, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return parseHistoryCovariance(path, file, expectedNprm, expectedSSEW, nil, "")
}

func ParseHistoryCovarianceData(path string, data []byte, expectedNprm int, expectedSSEW *float64) (*CovarianceSummary, error) {
	return parseHistoryCovariance(path, bytes.NewReader(data), expectedNprm, expectedSSEW, nil, "")
}

// ParseFitHistoryCovariance matches the covariance format and both losses
// of the official fit within a single already-matched simulation block.
func ParseFitHistoryCovariance(path string, data []byte, final HistoryReport, par *ParFile) (*CovarianceSummary, error) {
	var format covarianceFormat
	switch par.Kcontrol {
	case 0:
		format = covarianceT
		if par.Iwflag != 0 {
			format = covarianceChi
		}
	case 3:
		format = covarianceNL2SOL
	default:
		return nil, nil
	}
	return parseHistoryCovariance(path, bytes.NewReader(data), final.Nprm, &final.SSEW, &final.SSEUnw, format)
}

func ParseHistoryReport(data []byte) *HistoryReport {
	var last *HistoryReport
	_ = scanHistory(bytes.NewReader(data), func(run historyRun) {
		report := run.report
		last = &report
	})
	return last
}

func parseHistoryCovariance(path string, input io.Reader, expectedNprm int, expectedSSEW, expectedSSEUnw *float64,
	format covarianceFormat) (*CovarianceSummary, error) {
	var last *CovarianceSummary
	err := scanHistory(input, func(run historyRun) {
		if format != "" {
			// A matched simulation must use its last report. A preliminary
			// covariance cannot describe a later result with the same loss.
			last = nil
		}
		if expectedNprm <= 0 || run.report.Nprm != expectedNprm ||
			(expectedSSEW != nil && !sameHistorySSE(run.report.SSEW, *expectedSSEW)) ||
			(expectedSSEUnw != nil && !sameHistorySSE(run.report.SSEUnw, *expectedSSEUnw)) {
			return
		}
		if run.minpack != nil {
			if format == "" || (format == run.minpack.format && run.report.CpuSeconds != nil) {
				if valid := run.minpack.summary(run.report); valid != nil {
					last = valid
				}
			}
		} else if format == "" || format == covarianceNL2SOL {
			cov := run.covariance
			if len(cov.values) != expectedNprm || cov.invalid {
				return
			}
			pairs := cov.strong
			if pairs == nil || cov.badMatrix || cov.row != expectedNprm+1 {
				pairs = []CorrelationPair{}
			}
			last = &CovarianceSummary{
				HistoryReport: run.report,
				Values:        cov.values, Sigmas: cov.sigmas, StrongCorrelations: pairs,
			}
		}
	})
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return last, nil
}

func sameHistorySSE(actual, expected float64) bool {
	if !finite(expected) || expected < 0 {
		return false
	}
	if expected == 0 {
		return actual == 0
	}
	return math.Abs(actual-expected)/expected <= historyLossTolerance
}

// Only accept terminal lines written by ITSMRY in the same simulation.
func isNL2Status(line string) bool {
	switch line {
	case "X-convergence.", "Relative function convergence.", "X- and relative function convergence.",
		"Absolute function convergence.", "Singular convergence.", "False convergence.",
		"Function evaluation limit.", "Iteration limit.", "Stopx.",
		"Bad parameters to ASSESS.", "J could not be computed.", "Initial sum of squares overflows.":
		return true
	}
	// ITSMRY prints an out-of-range return code with Fortran (a,i5).
	if raw, ok := strings.CutPrefix(line, "IV(1) = "); ok && len(raw) == 5 {
		code, err := strconv.Atoi(strings.TrimSpace(raw))
		return err == nil && (code < 2 || code > 15) && raw == fmt.Sprintf("%5d", code)
	}
	return false
}

type historyRun struct {
	report                      HistoryReport
	covariance                  historyCovariance
	minpack                     *minpackCovariance
	inReport                    bool
	hasSSEW, hasSSEUnw, hasNprm bool
}

// scanHistory streams simulation reports in their on-disk order. A report
// owns the covariance just before it and the subsequent CPU line, if present.
func scanHistory(input io.Reader, visit func(historyRun)) error {
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 4096), 1<<20)
	var current historyRun
	flush := func() {
		if current.hasSSEW && current.hasSSEUnw && current.hasNprm {
			visit(current)
		}
		current = historyRun{}
	}
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		lower := strings.ToLower(line)
		switch {
		case historySimulation.MatchString(line) || strings.HasPrefix(lower, "odfr") && strings.Contains(lower, " version "):
			flush()
		case isNL2Status(line) && !current.inReport:
			current.report.NL2Status = line
		case strings.HasPrefix(lower, "final loss reporting:"):
			if current.inReport {
				flush()
			}
			current.inReport = true
			current.readReport(line)
		case strings.HasPrefix(lower, "cpu time:"):
			if value, err := readReal(strings.TrimSpace(line[len("cpu time:"):])); err == nil && finite(value) && value >= 0 {
				current.report.CpuSeconds = &value
			}
			flush()
		case strings.HasPrefix(lower, "minpack completed:"):
			// MINPACK prints another loss report before computing covariance.
			// The report following the uncertainty table is the final one.
			flush()
			if MinpackConverged(line[len("minpack completed:"):]) {
				current.minpack = &minpackCovariance{}
			}
		case current.minpack != nil && !current.inReport:
			current.minpack.read(line, lower)
		case historyVariableLine.MatchString(line):
			if current.inReport {
				flush()
			}
			current.covariance.readVariable(line)
		case current.inReport:
			current.readReport(line)
		case len(current.covariance.values) > 0:
			if tail, marked := correlationLine(line); marked {
				current.covariance.readCorrelation(tail, true)
			} else if strings.ContainsAny(line, ";,") && current.covariance.inRow > 0 {
				current.covariance.readCorrelation(line, false)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	flush()
	return nil
}

func (run *historyRun) readReport(line string) {
	for _, field := range historyKeyValue.FindAllStringSubmatch(line, -1) {
		switch strings.ToUpper(field[1]) {
		case "NPRM":
			if n, err := strconv.Atoi(field[2]); err == nil && n >= 0 {
				run.report.Nprm = n
				run.hasNprm = true
			}
		case "SSE_W", "SSE_UNW":
			if v, err := readReal(field[2]); err == nil && finite(v) && v >= 0 {
				if strings.EqualFold(field[1], "SSE_W") {
					run.report.SSEW = v
					run.hasSSEW = true
				} else {
					run.report.SSEUnw = v
					run.hasSSEUnw = true
				}
			}
		}
	}
}

var (
	historySimulation   = regexp.MustCompile(`(?i)^simulation\s+[0-9]+\s*:`)
	historyKeyValue     = regexp.MustCompile(`([A-Za-z_]+)\s*=\s*([^\s=]+)`)
	historyVariableLine = regexp.MustCompile(`(?i)^var\s*=`)
	historyVariable     = regexp.MustCompile(`(?i)^var\s*=\s*(\S+)\s+sigma\s*=\s*(\S+)\s*$`)
)

type historyCovariance struct {
	values, sigmas     []float64
	strong             []CorrelationPair
	row, inRow         int
	invalid, badMatrix bool
}

func (cov *historyCovariance) readVariable(line string) {
	match := historyVariable.FindStringSubmatch(line)
	if len(match) != 3 || cov.row > 0 {
		cov.invalid = true
		return
	}
	value, valueErr := readReal(match[1])
	sigma, sigmaErr := readReal(match[2])
	if valueErr != nil || sigmaErr != nil || !finite(value) || !finite(sigma) || sigma < 0 {
		cov.invalid = true
		return
	}
	cov.values = append(cov.values, value)
	cov.sigmas = append(cov.sigmas, sigma)
}

func correlationLine(line string) (string, bool) {
	if len(line) > 1 && (line[0] == 'C' || line[0] == 'c') && (line[1] == ' ' || line[1] == '\t') &&
		strings.ContainsAny(line, ";,") {
		return strings.TrimSpace(line[1:]), true
	}
	return "", false
}

func (cov *historyCovariance) readCorrelation(line string, marked bool) {
	if cov.badMatrix {
		return
	}
	if cov.row == 0 {
		cov.row = 1
	}
	// FORMAT(1x,'C',1x,40(A14)) wraps rows longer than 40 values.
	// An unmarked continuation must belong to a row already in progress.
	if !marked && cov.inRow == 0 || cov.inRow%40 != 0 || cov.row > len(cov.values) {
		cov.badMatrix = true
		return
	}
	cells := strings.Split(strings.ReplaceAll(line, ",", ";"), ";")
	if strings.TrimSpace(cells[len(cells)-1]) == "" {
		cells = cells[:len(cells)-1]
	}
	if len(cells) == 0 || cov.inRow+len(cells) > cov.row || len(cells) > 40 {
		cov.badMatrix = true
		return
	}
	for _, cell := range cells {
		cov.inRow++
		cell = strings.TrimSpace(cell)
		if strings.EqualFold(cell, "undefined") {
			continue
		}
		value, err := readReal(cell)
		if err != nil || !finite(value) {
			cov.badMatrix = true
			return
		}
		if cov.inRow < cov.row && math.Abs(value) >= strongCorrelation {
			cov.strong = append(cov.strong, CorrelationPair{I: cov.inRow, J: cov.row, R: value})
		}
	}
	if cov.inRow == cov.row {
		cov.row++
		cov.inRow = 0
	}
}
