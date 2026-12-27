package odfr

import (
	"fmt"
	"math"
	"sync"
)

// ODFDistribution uses degree axes and an alpha-major matrix. A potential
// has unit spherical mean; a tabulated ODF keeps its coefficient scale.
type ODFDistribution struct {
	Mode             string      `json:"mode"`
	Axial            bool        `json:"axial"`
	PotentialKind    string      `json:"potentialKind,omitempty"`
	Alpha            []float64   `json:"alpha"`
	Beta             []float64   `json:"beta"`
	Values           [][]float64 `json:"values"`
	S2               float64     `json:"s2"`
	S4               float64     `json:"s4"`
	MomentsDefined   bool        `json:"momentsDefined"`
	MeanNormalized   bool        `json:"meanNormalized"`
	NegativeFraction float64     `json:"negativeFraction"`
}

type odfTerm struct {
	rank, order int
	value       float64
}

type orientationExpansion struct {
	terms   []odfTerm
	maxRank int
	maxM    int
}

func (expansion *orientationExpansion) add(rank, order int, value float64) {
	if value == 0 {
		return
	}
	expansion.terms = append(expansion.terms, odfTerm{rank, order, value})
	expansion.maxRank = max(expansion.maxRank, rank)
	expansion.maxM = max(expansion.maxM, order)
}

// EvaluateODF evaluates the site selected by the zero-based site index.
// Inactive macro ODFs are uniform. The PAR provides the local or director
// potential in modes without an external coefficient expansion.
func EvaluateODF(par *ParFile, odf *OdfFile, site int) (*ODFDistribution, error) {
	if par == nil || site < 0 || site >= len(par.Sites) {
		return nil, fmt.Errorf("ODF site index %d is outside the PAR sites", site)
	}
	if odf == nil {
		return nil, fmt.Errorf("ODF type is required to evaluate a distribution")
	}
	if odf.OdfType < 0 || odf.OdfType > 3 || odf.Control < 0 || odf.Control > 4 {
		return nil, fmt.Errorf("unsupported ODF type %d or control %d", odf.OdfType, odf.Control)
	}
	if odf.OdfType < 2 {
		return evaluatePotential(par, odf.OdfType, site)
	}
	expansion, uniform, err := macroExpansion(odf, site)
	if err != nil {
		return nil, err
	}
	if uniform {
		return isotropicODF(), nil
	}
	return evaluateMacro(expansion, odf.OdfType)
}

func isotropicODF() *ODFDistribution {
	result := newDistribution("isotropic", true)
	for i := range result.Values[0] {
		result.Values[0][i] = 1
	}
	result.MomentsDefined = true
	result.MeanNormalized = true
	return result
}

func newDistribution(mode string, axial bool) *ODFDistribution {
	const betaSteps = 90
	const alphaSteps = 72
	alphaCount := alphaSteps
	if axial {
		alphaCount = 1
	}
	result := &ODFDistribution{
		Mode: mode, Axial: axial, Alpha: make([]float64, alphaCount),
		Beta: make([]float64, betaSteps+1), Values: make([][]float64, alphaCount),
	}
	for i := range result.Beta {
		result.Beta[i] = 180 * float64(i) / betaSteps
	}
	for i := range result.Alpha {
		result.Alpha[i] = 360 * float64(i) / alphaSteps
		result.Values[i] = make([]float64, len(result.Beta))
	}
	return result
}

func macroExpansion(odf *OdfFile, site int) (orientationExpansion, bool, error) {
	var expansion orientationExpansion
	if site >= len(odf.Sites) {
		return expansion, false, fmt.Errorf("ODF coefficients for site %d are missing", site+1)
	}
	if odf.Sites[site].KeyOdf < 0 {
		return expansion, true, nil
	}
	// ODFread converts the row storage but leaves ODFtype unchanged.
	// A mismatched NAM type would make ODFLInit interpret the wrong layout.
	if (odf.Control == 3 && odf.OdfType != 3) || (odf.Control == 4 && odf.OdfType != 2) {
		return expansion, false, fmt.Errorf("ODF control %d requires ODFtype %d in the NAM file", odf.Control, 6-odf.Control)
	}
	source := odf.Sites[site]
	if source.KeyOdf > 0 {
		source = odf.Sites[0]
	}
	if source.Jmx < 0 || source.Jmx > MaxOdfRank || len(source.Rows) != source.Jmx/2+1 {
		return expansion, false, fmt.Errorf("invalid ODF rank or row count for site %d", site+1)
	}
	orderStep := 2
	if odfInputUsesOddM(odf.OdfType, odf.Control) {
		orderStep = 1
	}
	coefficients := 0
	for i, row := range source.Rows {
		if row.Rank != 2*i || len(row.Coefficients) != 1+row.Rank/orderStep {
			return expansion, false, fmt.Errorf("invalid ODF coefficient count at rank %d for site %d", row.Rank, site+1)
		}
		switch odf.Control {
		case 3:
			coefficients += row.Rank + 1
		case 4:
			coefficients += row.Rank/2 + 1
		default:
			coefficients += len(row.Coefficients)
		}
		if coefficients > MaxOdfCoefficients {
			return expansion, false, fmt.Errorf("ODF site %d exceeds %d effective coefficients", site+1, MaxOdfCoefficients)
		}
		for i, coefficient := range row.Coefficients {
			order := i * orderStep
			if (odf.Control == 1 && order != 0) || (odf.Control == 4 && order%2 != 0) {
				continue
			}
			if !finite(coefficient.Value) {
				return expansion, false, fmt.Errorf("non-finite ODF coefficient at rank %d, order %d", row.Rank, order)
			}
			// WignerL.for skips coefficients smaller than RNDOFF.
			if math.Abs(coefficient.Value) >= 2.220446049250313e-16 {
				expansion.add(row.Rank, order, coefficient.Value)
			}
		}
	}
	return expansion, false, nil
}

func evaluateMacro(expansion orientationExpansion, odfType int) (*ODFDistribution, error) {
	axisymmetric := expansion.maxM == 0
	mode := "orthorhombic"
	switch {
	case axisymmetric && expansion.maxRank == 0 && len(expansion.terms) == 1:
		mode = "isotropic"
	case axisymmetric:
		mode = "axial"
	case odfType == 3:
		mode = "nonorthorhombic"
	}
	var a0, a2, a4 float64
	for _, term := range expansion.terms {
		if term.order != 0 {
			continue
		}
		switch term.rank {
		case 0:
			a0 = term.value
		case 2:
			a2 = term.value
		case 4:
			a4 = term.value
		}
	}
	result := newDistribution(mode, axisymmetric)
	if a0 != 0 {
		// Orthogonality gives each moment directly as A[J,0]/((2J+1)A000).
		result.S2 = (a2 / 5) / a0
		result.S4 = (a4 / 9) / a0
		result.MomentsDefined = true
		if !finite(result.S2) || !finite(result.S4) {
			return nil, fmt.Errorf("ODF moments exceed the representable range")
		}
	}
	result.MeanNormalized = a0 == 1
	if err := fillDistribution(result, expansion, func(value float64) float64 { return value }); err != nil {
		return nil, err
	}
	result.NegativeFraction = macroNegativeFraction(expansion)
	return result, nil
}

func evaluatePotential(par *ParFile, odfType, site int) (*ODFDistribution, error) {
	// PARreadN and xpack copy the molecular potential and dlam from
	// the referenced site for components with additional splittings.
	seen := make(map[int]bool)
	for site > 0 {
		target := par.Sites[site].SiteType - 1
		if target < 0 || target == site {
			break
		}
		if target >= len(par.Sites) {
			return nil, fmt.Errorf("PAR site %d refers to a missing potential source", site+1)
		}
		if seen[site] {
			return nil, fmt.Errorf("cyclic PAR site inheritance for the potential at site %d", site+1)
		}
		seen[site] = true
		site = target
	}
	model := par.Sites[site]
	expansion := orientationExpansion{}
	kind := "local"
	if dlam := model.Pot2[2].Value; odfType == 1 && dlam != 0 {
		if !finite(dlam) {
			return nil, fmt.Errorf("non-finite director potential dlam")
		}
		// momdls calls fu20 with dlam only for type 1. The local
		// molecular potential has a separate frame and distribution.
		kind = "dlam"
		expansion.add(2, 0, dlam)
	} else {
		terms := []odfTerm{
			{2, 0, model.Pot1[0].Value}, {2, 2, model.Pot1[1].Value}, {4, 0, model.Pot1[2].Value},
			{4, 2, model.Pot2[0].Value}, {4, 4, model.Pot2[1].Value},
		}
		for _, term := range terms {
			if !finite(term.value) {
				return nil, fmt.Errorf("non-finite potential coefficient at rank %d, order %d", term.rank, term.order)
			}
			expansion.add(term.rank, term.order, term.value)
		}
	}
	if len(expansion.terms) == 0 {
		return isotropicODF(), nil
	}
	result := newDistribution("potential", expansion.maxM == 0)
	result.PotentialKind = kind
	result.MomentsDefined = true
	result.MeanNormalized = true
	sums, err := potentialMoments(expansion)
	if err != nil {
		return nil, err
	}
	result.S2 = sums.p2 / sums.norm
	result.S4 = sums.p4 / sums.norm
	logNorm := math.Log(sums.norm)
	if err := fillDistribution(result, expansion, func(value float64) float64 {
		return math.Exp(value - sums.shift - logNorm)
	}); err != nil {
		return nil, err
	}
	return result, nil
}

// The associated Legendre recurrence, including the Condon-Shortley sign,
// gives d^J_{m,0}; it is equivalent to Wignermy.f without factorial
// cancellation at the highest ranks supported by ODFR.
func smallDToZero(rank int, x float64) [MaxOdfRank + 1][MaxOdfRank + 1]float64 {
	var d [MaxOdfRank + 1][MaxOdfRank + 1]float64
	sine := math.Sqrt(max(0, (1-x)*(1+x)))
	d[0][0] = 1
	for m := 0; m <= rank; m++ {
		if m > 0 {
			d[m][m] = -math.Sqrt(float64(2*m-1)/float64(2*m)) * sine * d[m-1][m-1]
		}
		if m < rank {
			d[m+1][m] = float64Sqrt(2*m+1) * x * d[m][m]
		}
		for j := m + 2; j <= rank; j++ {
			denominator := float64Sqrt(j*j - m*m)
			d[j][m] = (float64(2*j-1)*x*d[j-1][m] -
				float64Sqrt((j-1)*(j-1)-m*m)*d[j-2][m]) / denominator
		}
	}
	return d
}

func float64Sqrt(v int) float64 { return math.Sqrt(float64(v)) }

type fourierODF [MaxOdfRank + 1]float64

func (expansion orientationExpansion) fourier(x float64) fourierODF {
	wigner := smallDToZero(expansion.maxRank, x)
	var result fourierODF
	for _, term := range expansion.terms {
		value := term.value * wigner[term.rank][term.order]
		if term.order > 0 {
			value *= 2 // MakeODFLReal supplies the negative-m conjugate.
		}
		result[term.order] += value
	}
	return result
}

func (f *fourierODF) value(cosines *fourierODF, maxM int) float64 {
	value := f[0]
	for m := 1; m <= maxM; m++ {
		value += f[m] * cosines[m]
	}
	return value
}

func cosinesAt(alpha float64, maxM int) fourierODF {
	var values fourierODF
	for m := 1; m <= maxM; m++ {
		values[m] = math.Cos(float64(m) * alpha)
	}
	return values
}

func fillDistribution(result *ODFDistribution, expansion orientationExpansion, density func(float64) float64) error {
	const radians = math.Pi / 180
	cosines := make([]fourierODF, len(result.Alpha))
	for i, alpha := range result.Alpha {
		cosines[i] = cosinesAt(alpha*radians, expansion.maxM)
	}
	for j, beta := range result.Beta {
		series := expansion.fourier(math.Cos(beta * radians))
		for i := range result.Alpha {
			value := density(series.value(&cosines[i], expansion.maxM))
			if !finite(value) {
				return fmt.Errorf("ODF density exceeds the representable range")
			}
			result.Values[i][j] = value
		}
	}
	return nil
}

type odfQuadraturePoint struct {
	x, weight float64
}

var (
	axialQuadrature = sync.OnceValue(func() []odfQuadraturePoint { return odfQuadrature(512) })
	meshQuadrature  = sync.OnceValue(func() []odfQuadraturePoint { return odfQuadrature(256) })
)

// Gauss–Legendre quadrature on x=cos(beta), with weights summing to
// one. This includes the spherical sin(beta) measure exactly in x.
func odfQuadrature(n int) []odfQuadraturePoint {
	result := make([]odfQuadraturePoint, n)
	for i := 0; i < (n+1)/2; i++ {
		x := math.Cos(math.Pi * (float64(i) + 0.75) / (float64(n) + 0.5))
		for {
			p, derivative := legendreDerivative(n, x)
			difference := p / derivative
			x -= difference
			if math.Abs(difference) < 2e-15 {
				break
			}
		}
		_, derivative := legendreDerivative(n, x)
		weight := 1 / ((1 - x*x) * derivative * derivative)
		result[i] = odfQuadraturePoint{-x, weight}
		result[n-1-i] = odfQuadraturePoint{x, weight}
	}
	return result
}

func legendreDerivative(n int, x float64) (float64, float64) {
	p0, p1 := 0.0, 1.0
	for i := 1; i <= n; i++ {
		p0, p1 = p1, (float64(2*i-1)*x*p1-float64(i-1)*p0)/float64(i)
	}
	return p1, float64(n) * (p0 - x*p1) / (1 - x*x)
}

// Visit quadrature points and the sphere-average weights, with periodic
// trapezoidal integration over alpha when any m is nonzero.
func (expansion orientationExpansion) integrate(visit func(x, weight, value float64)) {
	var points []odfQuadraturePoint
	count := 1
	if expansion.maxM == 0 {
		points = axialQuadrature()
	} else {
		points = meshQuadrature()
		count = max(144, 16*expansion.maxM)
	}
	cosines := make([]fourierODF, count)
	for i := range cosines {
		cosines[i] = cosinesAt(2*math.Pi*float64(i)/float64(count), expansion.maxM)
	}
	for _, sample := range points {
		f := expansion.fourier(sample.x)
		weight := sample.weight / float64(count)
		for i := range cosines {
			visit(sample.x, weight, f.value(&cosines[i], expansion.maxM))
		}
	}
}

func macroNegativeFraction(expansion orientationExpansion) float64 {
	scale := 0.0
	for _, term := range expansion.terms {
		scale = max(scale, math.Abs(term.value))
	}
	if scale == 0 {
		return 0
	}
	scaled := orientationExpansion{maxRank: expansion.maxRank, maxM: expansion.maxM}
	scaled.terms = make([]odfTerm, len(expansion.terms))
	for i, term := range expansion.terms {
		term.value /= scale
		scaled.terms[i] = term
	}
	var absolute, negative float64
	scaled.integrate(func(_, weight, value float64) {
		absolute += weight * math.Abs(value)
		negative += weight * max(0, -value)
	})
	if absolute == 0 {
		return 0
	}
	// Integrate (|P|-P)/2 directly to avoid cancellation for small deficits.
	return negative / absolute
}

type integratedPotential struct {
	shift, norm, p2, p4 float64
}

func potentialMoments(expansion orientationExpansion) (integratedPotential, error) {
	sums := integratedPotential{shift: math.Inf(-1)}
	invalid := false
	expansion.integrate(func(x, weight, logDensity float64) {
		if !finite(logDensity) {
			invalid = true
			return
		}
		if logDensity > sums.shift {
			factor := math.Exp(sums.shift - logDensity)
			sums.norm *= factor
			sums.p2 *= factor
			sums.p4 *= factor
			sums.shift = logDensity
		}
		mass := math.Exp(logDensity-sums.shift) * weight
		x2 := x * x
		sums.norm += mass
		sums.p2 += mass * (3*x2 - 1) / 2
		sums.p4 += mass * ((35*x2-30)*x2 + 3) / 8
	})
	if invalid || sums.norm <= 0 || !finite(sums.norm) {
		return sums, fmt.Errorf("cannot normalize the director or molecular potential")
	}
	return sums, nil
}
