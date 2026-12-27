package workspace

import (
	"bytes"
	"math"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestPromotedESRNoiseIsReproducibleWithExpectedRMS(t *testing.T) {
	const count = 2048
	curve := &odfr.Spectrum{Hmod: make([]float64, count), SmodTotal: make([]float64, count)}
	for i := range count {
		curve.Hmod[i] = 3350 + float64(i)/32
		curve.SmodTotal[i] = 10 * math.Sin(float64(i)*math.Pi/16)
	}
	first := &odfr.ParFile{ShiftExp: 7, KeySpExp: -1}
	generate := func(seed int64) []byte {
		t.Helper()
		out, err := promotedESRData(curve, first, 143, "start", 50, seed)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	a, b, c := generate(math.MaxInt64), generate(math.MaxInt64), generate(math.MinInt64)
	if !bytes.Equal(a, b) || bytes.Equal(a, c) {
		t.Fatal("noise did not reproduce only for the same seed")
	}
	spectrum, err := odfr.ParseESR("generated.esr", a, first.ShiftExp, first.KeySpExp)
	if err != nil {
		t.Fatal(err)
	}
	square, total := 0.0, 0.0
	for i, value := range spectrum.Sexp {
		if spectrum.Hexp[i] != curve.Hmod[i] {
			t.Fatalf("field point %d changed", i)
		}
		delta := value - curve.SmodTotal[i]
		square += delta * delta
		total += delta
	}
	rms, mean := math.Sqrt(square/count), total/count
	if math.Abs(rms-0.2) > 0.015 || math.Abs(mean) > 0.02 {
		t.Fatalf("noise RMS = %.12g, sample mean = %.12g", rms, mean)
	}
	t.Logf("Noise RMS %.8f (expected 0.2), sample mean %.8f", rms, mean)
}

func TestPromotedESRRejectsUnusableModelGrid(t *testing.T) {
	first := &odfr.ParFile{ShiftExp: 7, KeySpExp: 1}
	for _, tc := range []struct {
		name        string
		fields      []float64
		intensities []float64
		match       string
	}{
		{"incomplete", []float64{10, 11, 12}, []float64{1, 2}, "complete model points"},
		{"duplicate", []float64{10, 10}, []float64{1, 2}, "increase strictly"},
		{"descending", []float64{11, 10}, []float64{1, 2}, "increase strictly"},
		{"nonfinite signal", []float64{10, 11}, []float64{1, math.Inf(1)}, "non-finite model value"},
		{"nonfinite field", []float64{10, math.NaN()}, []float64{1, 2}, "non-finite model value"},
		{"actual reader merges first two", []float64{10, 17, 18}, []float64{1, 2, 3}, "would retain only 2 of 3"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			curve := &odfr.Spectrum{Hmod: tc.fields, SmodTotal: tc.intensities}
			if _, err := promotedESRData(curve, first, 9.4, "finish", 0, 1); err == nil || !strings.Contains(err.Error(), tc.match) {
				t.Fatalf("got %v, want %q", err, tc.match)
			}
		})
	}
}
