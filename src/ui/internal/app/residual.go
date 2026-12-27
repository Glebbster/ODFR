package app

import (
	"math"
	"sort"
)

// Residual uses the local line fitted in choiceExp.for across 2*naver points.
// Centering X at the requested field avoids cancellation near the EPR field.
// ODFR uses zero experimental intensity outside its usable interpolation range.
func Residual(x, y, modelX, modelY []float64, naver int) []float64 {
	if len(x) != len(y) || len(x) < 2 || len(modelX) != len(modelY) || naver < 1 || naver > len(x)/2 || !sort.Float64sAreSorted(x) {
		return nil
	}
	n := 2 * naver
	r := make([]float64, len(modelX))
	for i, field := range modelX {
		r[i] = -modelY[i]
		if field < x[naver-1] || field > x[len(x)-naver-1] {
			continue
		}
		j := sort.SearchFloat64s(x, field)
		left := j - naver
		if left < 0 {
			left = 0
		}
		if left+n > len(x) {
			left = len(x) - n
		}
		var sx, sy, sxx, sxy float64
		for k := left; k < left+n; k++ {
			dx := x[k] - field
			sx += dx
			sy += y[k]
			sxx += dx * dx
			sxy += dx * y[k]
		}
		denom := float64(n)*sxx - sx*sx
		if denom <= 0 || math.IsNaN(denom) {
			return nil
		}
		r[i] += (sy*sxx - sx*sxy) / denom
	}
	return r
}
