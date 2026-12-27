package app

import (
	"math"

	"odfr-ui/internal/odfr"
)

// SpinFractions reports each model component's share of the total absolute
// double integral. A known site count of one allows using the total trace
// when the DAT does not contain a separate component column.
func SpinFractions(spectrum *odfr.Spectrum, siteCount ...int) []float64 {
	if spectrum == nil || len(spectrum.Hmod) < 2 {
		return nil
	}
	traces := spectrum.Components
	if len(siteCount) > 0 {
		if len(traces) == 0 && siteCount[0] == 1 {
			traces = [][]float64{spectrum.SmodTotal}
		}
		if len(traces) != siteCount[0] {
			return nil
		}
	}
	areas := make([]float64, len(traces))
	var total float64
	for i, trace := range traces {
		area, ok := doubleIntegral(spectrum.Hmod, trace)
		if !ok {
			return nil
		}
		areas[i] = math.Abs(area)
		total += areas[i]
	}
	if total <= 0 || !finiteNumber(total) {
		return nil
	}
	for i, area := range areas {
		areas[i] = 100 * (area / total)
	}
	return areas
}

// Both trapezoid passes start with zero at the low-field end, as in
// doubleIntegral in eprMath.ts. Neither pass removes a baseline.
func doubleIntegral(fields, signal []float64) (float64, bool) {
	if len(fields) < 2 || len(fields) != len(signal) {
		return 0, false
	}
	start, end, step := 0, len(fields)-1, 1
	if fields[start] > fields[end] {
		start, end, step = end, start, -1
	}
	if !finiteNumber(fields[start]) || !finiteNumber(signal[start]) {
		return 0, false
	}
	var integrated, area float64
	for i := start + step; i != end+step; i += step {
		width := fields[i] - fields[i-step]
		if width < 0 {
			return 0, false
		}
		previous := integrated
		integrated += float64(0.5 * (signal[i] + signal[i-step]) * width)
		area += float64(0.5 * (integrated + previous) * width)
		if !finiteNumber(integrated) || !finiteNumber(area) {
			return 0, false
		}
	}
	return area, true
}

func finiteNumber(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0)
}
