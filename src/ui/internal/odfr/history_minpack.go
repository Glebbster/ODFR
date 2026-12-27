package odfr

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

type covarianceFormat string

const (
	covarianceNL2SOL covarianceFormat = "nl2sol"
	covarianceT      covarianceFormat = "t"
	covarianceChi    covarianceFormat = "chi"
)

// MinpackConverged recognizes the status text for Fortran MINPACK INFO=1..3.
func MinpackConverged(status string) bool {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "chi-squared convergence", "x vector convergence", "chi-squared/x vector convergence":
		return true
	}
	return false
}

const minpackMatrixWidth = 20

var (
	minpackUncertaintyTitle = regexp.MustCompile(`(?i)^parameter\s+value\s+uncertainty\s*\((t|chi)\s+statistics\)$`)
	minpackUncertaintyRow   = regexp.MustCompile(`^([0-9]+)\s+(\S+)\s+\+/-\s+(\S+)$`)
	minpackConfidence       = regexp.MustCompile(`(?i)^confidence\s*=\s*(\S+)\s+(t-bound|del-chi-sqr)\s*=\s*(\S+)$`)
)

type minpackCovariance struct {
	format             covarianceFormat
	matrix             [][]string
	values, halfWidths []float64
	scale              float64
	invalid            bool
}

func (cov *minpackCovariance) read(line, lower string) {
	if cov.invalid || line == "" || cov.scale > 0 {
		return
	}
	if cov.format == "" {
		if len(cov.matrix) == 0 && strings.HasPrefix(lower, "goodness of fit from chi-squared (q)=") {
			return
		}
		if title := minpackUncertaintyTitle.FindStringSubmatch(lower); title != nil {
			cov.format = covarianceFormat(title[1])
			return
		}
		const maxLines = MaxVariables * ((MaxVariables + minpackMatrixWidth - 1) / minpackMatrixWidth)
		fields := strings.Fields(line)
		if len(cov.matrix) == maxLines || len(fields) > minpackMatrixWidth {
			cov.invalid = true
			return
		}
		cov.matrix = append(cov.matrix, fields)
		return
	}
	if fields := minpackUncertaintyRow.FindStringSubmatch(line); fields != nil {
		index, indexErr := strconv.Atoi(fields[1])
		value, valueErr := readReal(fields[2])
		halfWidth, widthErr := readReal(fields[3])
		if indexErr != nil || index != len(cov.values)+1 || index > MaxVariables ||
			valueErr != nil || !finite(value) || widthErr != nil || !finite(halfWidth) || halfWidth < 0 {
			cov.invalid = true
			return
		}
		cov.values = append(cov.values, value)
		cov.halfWidths = append(cov.halfWidths, halfWidth)
		return
	}
	fields := minpackConfidence.FindStringSubmatch(lower)
	if fields == nil {
		cov.invalid = true
		return
	}
	confidence, confErr := readReal(fields[1])
	bound, boundErr := readReal(fields[3])
	if confErr != nil || !finite(confidence) || confidence <= 0 || confidence >= 1 ||
		boundErr != nil || !finite(bound) {
		cov.invalid = true
		return
	}
	switch {
	case cov.format == covarianceT && fields[2] == "t-bound" && bound != 0:
		cov.scale = math.Abs(bound)
	case cov.format == covarianceChi && fields[2] == "del-chi-sqr" && bound > 0:
		cov.scale = math.Sqrt(bound)
	default:
		cov.invalid = true
	}
}

func (cov *minpackCovariance) summary(report HistoryReport) *CovarianceSummary {
	n := report.Nprm
	if cov.invalid || cov.scale <= 0 || len(cov.values) != n {
		return nil
	}
	sigmas := make([]float64, n)
	for i, width := range cov.halfWidths {
		// covrpt prints a confidence-interval half-width. Remove the T
		// or square-root chi-squared multiplier to recover one sigma.
		sigmas[i] = width / cov.scale
		if !finite(sigmas[i]) || (width > 0 && sigmas[i] == 0) {
			return nil
		}
	}
	pairs, valid := cov.correlations()
	if !valid {
		return nil
	}
	return &CovarianceSummary{HistoryReport: report, Values: cov.values, Sigmas: sigmas, StrongCorrelations: pairs}
}

func (cov *minpackCovariance) correlations() ([]CorrelationPair, bool) {
	n := len(cov.values)
	linesPerRow := (n + minpackMatrixWidth - 1) / minpackMatrixWidth
	if len(cov.matrix) != n*linesPerRow {
		return nil, false
	}
	pairs := []CorrelationPair{}
	for i, line := range cov.matrix {
		row, offset := i/linesPerRow, (i%linesPerRow)*minpackMatrixWidth
		if len(line) != min(minpackMatrixWidth, n-offset) {
			return nil, false
		}
		for j, field := range line {
			column := offset + j
			// covrpt computes only the upper triangle with a nonzero
			// denominator. The remaining Fortran cells may be stale.
			if column < row || cov.halfWidths[row] == 0 || cov.halfWidths[column] == 0 {
				continue
			}
			r, err := readReal(field)
			if err != nil || !finite(r) || math.Abs(r) > 1 || (column == row && r != 1) {
				return nil, false
			}
			if column > row && math.Abs(r) >= strongCorrelation {
				pairs = append(pairs, CorrelationPair{I: row + 1, J: column + 1, R: r})
			}
		}
	}
	return pairs, true
}
