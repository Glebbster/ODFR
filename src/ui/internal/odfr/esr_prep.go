package odfr

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
)

// EsrPrepOptions configures deterministic ESR spectrum preprocessing.
type EsrPrepOptions struct {
	FieldUnit     string   `json:"fieldUnit"`     // "G" | "mT" | "T"
	CropMin       *float64 `json:"cropMin"`
	CropMax       *float64 `json:"cropMax"`
	Invert        bool     `json:"invert"`
	BaselineOrder int      `json:"baselineOrder"` // -1 | 0 | 1 | 2 | 3
	WingPercent   float64  `json:"wingPercent"`   // 2..50 (50 = full range)
	SgWindow      int      `json:"sgWindow"`      // 0 | 5 | 7 | 11 | 15 | 21
}

// PreparedSpectrum holds the preprocessed ESR grid, fitted baseline, and diagnostics.
type PreparedSpectrum struct {
	H                   []float64    `json:"h"`
	Y                   []float64    `json:"y"`
	Baseline            []float64    `json:"baseline"`
	WingRanges          [][2]float64 `json:"wingRanges"`
	Warnings            []string     `json:"warnings"`
	HasNonPositiveField bool         `json:"hasNonPositiveField"`
}

type prepPoint struct {
	h float64
	y float64
}

// PreprocessSpectrum applies deterministic field-unit conversion, ascending sort
// with duplicate-field averaging, cropping, sign inversion, polynomial baseline
// subtraction, and cubic Savitzky-Golay smoothing.
func PreprocessSpectrum(rawX, rawY []float64, opts EsrPrepOptions) (*PreparedSpectrum, error) {
	if len(rawX) != len(rawY) {
		return nil, fmt.Errorf("длины массивов поля (%d) и сигнала (%d) не совпадают", len(rawX), len(rawY))
	}
	unitFactor, err := fieldUnitToGauss(opts.FieldUnit)
	if err != nil {
		return nil, err
	}
	if opts.BaselineOrder < -1 || opts.BaselineOrder > 3 {
		return nil, fmt.Errorf("недопустимый порядок базовой линии: %d", opts.BaselineOrder)
	}
	if !validSgWindow(opts.SgWindow) {
		return nil, fmt.Errorf("недопустимое окно сглаживания Савицкого–Голея: %d", opts.SgWindow)
	}
	if opts.CropMin != nil && !finite(*opts.CropMin) {
		return nil, errors.New("некорректная левая граница обрезки поля")
	}
	if opts.CropMax != nil && !finite(*opts.CropMax) {
		return nil, errors.New("некорректная правая граница обрезки поля")
	}
	if !finite(opts.WingPercent) {
		return nil, errors.New("некорректная ширина краёв базовой линии")
	}

	// Step 1: convert field to Gauss, verify all finite, stable sort ascending, merge duplicates.
	pts := make([]prepPoint, len(rawX))
	for i := range rawX {
		xVal, yVal := rawX[i], rawY[i]
		if !finite(xVal) || !finite(yVal) {
			return nil, fmt.Errorf("неконечное значение в исходном спектре (точка %d)", i+1)
		}
		hVal := xVal * unitFactor
		if !finite(hVal) {
			return nil, fmt.Errorf("переполнение при переводе поля в Гс (точка %d)", i+1)
		}
		pts[i] = prepPoint{h: hVal, y: yVal}
	}
	slices.SortStableFunc(pts, func(a, b prepPoint) int {
		return cmp.Compare(a.h, b.h)
	})

	mergedH := make([]float64, 0, len(pts))
	mergedY := make([]float64, 0, len(pts))
	for i := 0; i < len(pts); {
		j := i + 1
		for j < len(pts) && pts[j].h == pts[i].h {
			j++
		}
		count := j - i
		var yMean float64
		switch count {
		case 1:
			yMean = pts[i].y
		case 2:
			a, b := pts[i].y, pts[i+1].y
			if sum := a + b; finite(sum) {
				yMean = sum / 2
			} else {
				yMean = a/2 + b/2
			}
		default:
			mean := pts[i].y
			for k := 1; k < count; k++ {
				v := pts[i+k].y
				denom := float64(k + 1)
				if diff := v - mean; finite(diff) {
					mean += diff / denom
				} else {
					mean += v/denom - mean/denom
				}
			}
			yMean = mean
		}
		mergedH = append(mergedH, pts[i].h)
		mergedY = append(mergedY, yMean)
		i = j
	}

	// Step 2: inclusive crop [CropMin, CropMax].
	h := make([]float64, 0, len(mergedH))
	y := make([]float64, 0, len(mergedY))
	for i, field := range mergedH {
		if opts.CropMin != nil && field < *opts.CropMin {
			continue
		}
		if opts.CropMax != nil && field > *opts.CropMax {
			continue
		}
		h = append(h, field)
		y = append(y, mergedY[i])
	}
	if len(h) < 4 {
		return nil, errors.New("После обрезки должно остаться минимум 4 точки")
	}

	// Step 3: sign inversion.
	if opts.Invert {
		for i := range y {
			y[i] = -y[i]
		}
	}

	// Step 4: polynomial baseline subtraction.
	baseline := []float64{}
	wingRanges := [][2]float64{}
	warnings := []string{}
	if opts.BaselineOrder >= 0 {
		var err error
		baseline, wingRanges, err = fitAndSubtractBaseline(h, y, opts.BaselineOrder, opts.WingPercent)
		if err != nil {
			return nil, err
		}
	}

	// Step 5: cubic Savitzky-Golay smoothing.
	if opts.SgWindow > 0 {
		sgOut, sgWarnings, err := applySavitzkyGolay(h, y, opts.SgWindow)
		if err != nil {
			return nil, err
		}
		y = sgOut
		warnings = append(warnings, sgWarnings...)
	}

	// Step 6: post-checks and warnings.
	hasNonPositive := h[0] <= 0
	if hasNonPositive {
		warnings = append(warnings, "В спектре есть неположительные значения поля. Установите Hmin > 0")
	}
	if len(h) > 4096 {
		warnings = append(warnings, fmt.Sprintf("В спектре %d точек (> 4096): решатель ODFR5 проредит сетку при чтении", len(h)))
	}

	return &PreparedSpectrum{
		H:                   h,
		Y:                   y,
		Baseline:            baseline,
		WingRanges:          wingRanges,
		Warnings:            warnings,
		HasNonPositiveField: hasNonPositive,
	}, nil
}

func fieldUnitToGauss(unit string) (float64, error) {
	switch unit {
	case "", "G":
		return 1, nil
	case "mT":
		return 10, nil
	case "T":
		return 10000, nil
	default:
		return 0, fmt.Errorf("неизвестная единица поля %q", unit)
	}
}

func validSgWindow(window int) bool {
	switch window {
	case 0, 5, 7, 11, 15, 21:
		return true
	default:
		return false
	}
}

func fitAndSubtractBaseline(h, y []float64, degree int, wingPercent float64) ([]float64, [][2]float64, error) {
	n := len(h)
	t := make([]float64, n)
	span := h[n-1] - h[0]
	if finite(span) && span > 0 {
		for i, field := range h {
			t[i] = 2*((field-h[0])/span) - 1
		}
	} else {
		// Overflow-safe fallback for extreme spans near float64 limits.
		halfSpan := h[n-1]/2 - h[0]/2
		mid := h[0]/2 + h[n-1]/2
		for i, field := range h {
			t[i] = (field - mid) / halfSpan
		}
	}

	wp := math.Min(50, math.Max(2, wingPercent))
	k := max(degree+1, int(math.Round(float64(n)*wp/100)))
	var fitIndices []int
	wingRanges := [][2]float64{}
	if wp < 50 && 2*k < n {
		fitIndices = make([]int, 0, 2*k)
		for i := range k {
			fitIndices = append(fitIndices, i)
		}
		for i := n - k; i < n; i++ {
			fitIndices = append(fitIndices, i)
		}
		wingRanges = [][2]float64{
			{h[0], h[k-1]},
			{h[n-k], h[n-1]},
		}
	} else {
		fitIndices = make([]int, n)
		for i := range n {
			fitIndices[i] = i
		}
	}

	peak := 0.0
	for _, idx := range fitIndices {
		if a := math.Abs(y[idx]); a > peak {
			peak = a
		}
	}
	baseline := make([]float64, n)
	if peak == 0 {
		return baseline, wingRanges, nil
	}
	scale := 1.0
	if peak > 1e100 || peak < 1e-100 {
		scale = peak
	}

	m := degree + 1
	mat := make([][]float64, m)
	for r := range m {
		mat[r] = make([]float64, m)
	}
	rhs := make([]float64, m)
	powers := make([]float64, 2*degree+1)
	for _, idx := range fitIndices {
		ti := t[idx]
		yi := y[idx] / scale
		powers[0] = 1
		for p := 1; p < len(powers); p++ {
			powers[p] = powers[p-1] * ti
		}
		for r := range m {
			rhs[r] += powers[r] * yi
			for c := range m {
				mat[r][c] += powers[r+c]
			}
		}
	}

	coeff, err := solveLinear(mat, rhs)
	if err != nil {
		return nil, nil, err
	}
	for i, ti := range t {
		bVal := evalPoly(coeff, ti) * scale
		if !finite(bVal) || !finite(y[i]-bVal) {
			return nil, nil, fmt.Errorf("переполнение при вычитании базовой линии в точке %d", i+1)
		}
		baseline[i] = bVal
		y[i] -= bVal
	}
	return baseline, wingRanges, nil
}

func applySavitzkyGolay(h, y []float64, window int) ([]float64, []string, error) {
	n := len(y)
	warnings := []string{}
	if n < window {
		warnings = append(warnings, fmt.Sprintf("Для окна SG=%d недостаточно точек (%d)", window, n))
		return y, warnings, nil
	}

	minStep := math.Inf(1)
	maxStep := 0.0
	for i := 1; i < n; i++ {
		step := h[i] - h[i-1]
		if step < minStep {
			minStep = step
		}
		if step > maxStep {
			maxStep = step
		}
	}
	if minStep > 0 && maxStep/minStep > 1.05 {
		warnings = append(warnings, "Сетка поля неравномерна — сглаживание Савицкого–Голея предполагает равномерный шаг")
	}

	const sgDegree = 3
	const mSize = sgDegree + 1
	half := window / 2

	// Build 4x4 normal matrix M = J^T J on local offsets u = -half..half.
	normalMat := make([][]float64, mSize)
	for r := range mSize {
		normalMat[r] = make([]float64, mSize)
	}
	for k := range window {
		u := float64(k - half)
		var pow [2*sgDegree + 1]float64
		pow[0] = 1
		for p := 1; p < len(pow); p++ {
			pow[p] = pow[p-1] * u
		}
		for r := range mSize {
			for c := range mSize {
				normalMat[r][c] += pow[r+c]
			}
		}
	}

	// Center weights via row 0 of M^{-1} (M is symmetric, so row 0 = M^{-1} * e_0).
	invRow0, err := solveLinear(normalMat, []float64{1, 0, 0, 0})
	if err != nil {
		return nil, nil, err
	}
	weights := make([]float64, window)
	for k := range window {
		u := float64(k - half)
		weights[k] = evalPoly(invRow0, u)
	}

	peak := 0.0
	for _, v := range y {
		if a := math.Abs(v); a > peak {
			peak = a
		}
	}
	convScale := 1.0
	if peak > 1e150 || (peak > 0 && peak < 1e-150) {
		convScale = peak
	}

	out := make([]float64, n)
	for i := half; i < n-half; i++ {
		acc := 0.0
		for k := range window {
			acc += weights[k] * (y[i-half+k] / convScale)
		}
		val := acc * convScale
		if !finite(val) {
			return nil, nil, fmt.Errorf("переполнение при сглаживании Савицкого–Голея в точке %d", i+1)
		}
		out[i] = val
	}

	// Left edge 0..half-1 via degree-3 fit on 0..window-1.
	leftCoeff, leftScale, err := fitSGEdge(normalMat, y[:window], half)
	if err != nil {
		return nil, nil, err
	}
	for i := range half {
		val := evalPoly(leftCoeff, float64(i-half)) * leftScale
		if !finite(val) {
			return nil, nil, fmt.Errorf("переполнение на левом крае сглаживания (точка %d)", i+1)
		}
		out[i] = val
	}

	// Right edge n-half..n-1 via degree-3 fit on n-window..n-1.
	base := n - window
	rightCoeff, rightScale, err := fitSGEdge(normalMat, y[base:n], half)
	if err != nil {
		return nil, nil, err
	}
	for i := n - half; i < n; i++ {
		u := float64((i - base) - half)
		val := evalPoly(rightCoeff, u) * rightScale
		if !finite(val) {
			return nil, nil, fmt.Errorf("переполнение на правом крае сглаживания (точка %d)", i+1)
		}
		out[i] = val
	}

	return out, warnings, nil
}

func fitSGEdge(normalMat [][]float64, seg []float64, half int) ([]float64, float64, error) {
	peak := 0.0
	for _, v := range seg {
		if a := math.Abs(v); a > peak {
			peak = a
		}
	}
	if peak == 0 {
		return []float64{0, 0, 0, 0}, 1, nil
	}
	scale := 1.0
	if peak > 1e100 || peak < 1e-100 {
		scale = peak
	}
	rhs := make([]float64, 4)
	for k, v := range seg {
		u := float64(k - half)
		ys := v / scale
		p := 1.0
		for r := range 4 {
			rhs[r] += p * ys
			p *= u
		}
	}
	coeff, err := solveLinear(normalMat, rhs)
	if err != nil {
		return nil, 0, err
	}
	return coeff, scale, nil
}

func evalPoly(coeff []float64, x float64) float64 {
	acc := 0.0
	for i := len(coeff) - 1; i >= 0; i-- {
		acc = acc*x + coeff[i]
	}
	return acc
}

func solveLinear(a [][]float64, b []float64) ([]float64, error) {
	m := len(b)
	mat := make([][]float64, m)
	rhs := make([]float64, m)
	for r := range m {
		mat[r] = append([]float64(nil), a[r]...)
		rhs[r] = b[r]
	}
	for col := range m {
		pivot := col
		best := math.Abs(mat[col][col])
		for r := col + 1; r < m; r++ {
			if cand := math.Abs(mat[r][col]); cand > best {
				best = cand
				pivot = r
			}
		}
		if !finite(best) || best <= 1e-30 {
			return nil, errors.New("вырожденная система линейных уравнений при аппроксимации")
		}
		if pivot != col {
			mat[col], mat[pivot] = mat[pivot], mat[col]
			rhs[col], rhs[pivot] = rhs[pivot], rhs[col]
		}
		diag := mat[col][col]
		for r := col + 1; r < m; r++ {
			factor := mat[r][col] / diag
			mat[r][col] = 0
			for c := col + 1; c < m; c++ {
				mat[r][c] -= factor * mat[col][c]
			}
			rhs[r] -= factor * rhs[col]
		}
	}
	x := make([]float64, m)
	for r := m - 1; r >= 0; r-- {
		sum := rhs[r]
		for c := r + 1; c < m; c++ {
			sum -= mat[r][c] * x[c]
		}
		x[r] = sum / mat[r][r]
		if !finite(x[r]) {
			return nil, errors.New("неконечное решение системы линейных уравнений")
		}
	}
	return x, nil
}
