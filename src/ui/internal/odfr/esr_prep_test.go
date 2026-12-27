package odfr

import (
	"encoding/json"
	"math"
	"os"
	"slices"
	"testing"
)

type esrPrepGoldenVector struct {
	Name  string `json:"name"`
	Input struct {
		X []float64 `json:"x"`
		Y []float64 `json:"y"`
	} `json:"input"`
	Options  EsrPrepOptions   `json:"options"`
	Expected PreparedSpectrum `json:"expected"`
}

func ptrFloat(v float64) *float64 { return &v }

func TestPreprocessSpectrumGolden(t *testing.T) {
	data, err := os.ReadFile("../../testdata/esr_prep_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []esrPrepGoldenVector
	if err := json.Unmarshal(data, &vectors); err != nil {
		t.Fatal(err)
	}
	if len(vectors) != 3 {
		t.Fatalf("expected 3 golden vectors, got %d", len(vectors))
	}
	for _, vec := range vectors {
		t.Run(vec.Name, func(t *testing.T) {
			got, err := PreprocessSpectrum(vec.Input.X, vec.Input.Y, vec.Options)
			if err != nil {
				t.Fatal(err)
			}
			assertFloatSliceClose(t, "h", got.H, vec.Expected.H, 1e-12)
			assertFloatSliceClose(t, "y", got.Y, vec.Expected.Y, 1e-10)
			assertFloatSliceClose(t, "baseline", got.Baseline, vec.Expected.Baseline, 1e-10)
			if len(got.WingRanges) != len(vec.Expected.WingRanges) {
				t.Fatalf("wingRanges len = %d, want %d", len(got.WingRanges), len(vec.Expected.WingRanges))
			}
			for i := range got.WingRanges {
				if math.Abs(got.WingRanges[i][0]-vec.Expected.WingRanges[i][0]) > 1e-12 ||
					math.Abs(got.WingRanges[i][1]-vec.Expected.WingRanges[i][1]) > 1e-12 {
					t.Fatalf("wingRanges[%d] = %v, want %v", i, got.WingRanges[i], vec.Expected.WingRanges[i])
				}
			}
			if !slices.Equal(got.Warnings, vec.Expected.Warnings) {
				t.Fatalf("warnings = %q, want %q", got.Warnings, vec.Expected.Warnings)
			}
			if got.HasNonPositiveField != vec.Expected.HasNonPositiveField {
				t.Fatalf("hasNonPositiveField = %v, want %v", got.HasNonPositiveField, vec.Expected.HasNonPositiveField)
			}
		})
	}
}

func assertFloatSliceClose(t *testing.T, label string, got, want []float64, tol float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s len = %d, want %d", label, len(got), len(want))
	}
	for i := range want {
		if delta := math.Abs(got[i] - want[i]); delta > tol {
			t.Fatalf("%s[%d] = %.17g, want %.17g (delta %g > %g)", label, i, got[i], want[i], delta, tol)
		}
	}
}

func TestPreprocessSpectrumPolynomialBaselineExactness(t *testing.T) {
	n := 40
	x := make([]float64, n)
	for i := range n {
		x[i] = 3300 + float64(i)*2.5
	}
	for order := 0; order <= 3; order++ {
		y := make([]float64, n)
		for i := range n {
			u := 2*float64(i)/float64(n-1) - 1
			val := 3.5
			if order >= 1 {
				val += -2.1 * u
			}
			if order >= 2 {
				val += 4.7 * u * u
			}
			if order >= 3 {
				val += -1.3 * u * u * u
			}
			y[i] = val
		}
		got, err := PreprocessSpectrum(x, y, EsrPrepOptions{
			FieldUnit:     "G",
			BaselineOrder: order,
			WingPercent:   15,
			SgWindow:      0,
		})
		if err != nil {
			t.Fatalf("order %d: %v", order, err)
		}
		if len(got.WingRanges) != 2 {
			t.Fatalf("order %d: expected 2 wing ranges, got %v", order, got.WingRanges)
		}
		for i := range n {
			if math.Abs(got.Y[i]) > 1e-11 {
				t.Fatalf("order %d point %d: residual %g not zero", order, i, got.Y[i])
			}
			if math.Abs(got.Baseline[i]-y[i]) > 1e-11 {
				t.Fatalf("order %d point %d: baseline %g != %g", order, i, got.Baseline[i], y[i])
			}
		}
	}
}

func TestPreprocessSpectrumSavitzkyGolayPreservesCubicAndKnownWeights(t *testing.T) {
	// Verify classic 5-point SG weights [-3, 12, 17, 12, -3] / 35 on unit impulse.
	x := []float64{3300, 3301, 3302, 3303, 3304, 3305, 3306, 3307, 3308}
	impulse := []float64{0, 0, 0, 0, 1, 0, 0, 0, 0}
	got, err := PreprocessSpectrum(x, impulse, EsrPrepOptions{
		FieldUnit:     "G",
		BaselineOrder: -1,
		WingPercent:   50,
		SgWindow:      5,
	})
	if err != nil {
		t.Fatal(err)
	}
	wantCenter := []float64{-3.0 / 35.0, 12.0 / 35.0, 17.0 / 35.0, 12.0 / 35.0, -3.0 / 35.0}
	assertFloatSliceClose(t, "sg5 impulse", got.Y[2:7], wantCenter, 1e-13)
	if len(got.Baseline) != 0 {
		t.Fatalf("baseline should be empty when BaselineOrder=-1, got %v", got.Baseline)
	}

	// Verify cubic polynomial preservation (including edges) across all valid SG windows.
	const n = 30
	xc := make([]float64, n)
	yc := make([]float64, n)
	for i := range n {
		xc[i] = 3300 + float64(i)
		u := float64(i) - 14.5
		yc[i] = 1.2 - 0.5*u + 0.07*u*u - 0.004*u*u*u
	}
	for _, w := range []int{5, 7, 11, 15, 21} {
		res, err := PreprocessSpectrum(xc, yc, EsrPrepOptions{
			FieldUnit:     "G",
			BaselineOrder: -1,
			WingPercent:   50,
			SgWindow:      w,
		})
		if err != nil {
			t.Fatalf("SG=%d: %v", w, err)
		}
		assertFloatSliceClose(t, "cubic preservation", res.Y, yc, 1e-10)
		if len(res.Warnings) != 0 {
			t.Fatalf("SG=%d: unexpected warnings %v", w, res.Warnings)
		}
	}
}

func TestPreprocessSpectrumEdgeCasesAndWarnings(t *testing.T) {
	t.Run("crop-too-few-points", func(t *testing.T) {
		x := []float64{3300, 3310, 3320, 3330, 3340}
		y := []float64{1, 2, 3, 4, 5}
		_, err := PreprocessSpectrum(x, y, EsrPrepOptions{
			FieldUnit:     "G",
			CropMin:       ptrFloat(3310),
			CropMax:       ptrFloat(3330),
			BaselineOrder: -1,
		})
		if err == nil || err.Error() != "После обрезки должно остаться минимум 4 точки" {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("sg-window-too-large-warns-and-skips", func(t *testing.T) {
		x := []float64{3300, 3301, 3302, 3303, 3304, 3305}
		y := []float64{1, -2, 3, -4, 5, -6}
		res, err := PreprocessSpectrum(x, y, EsrPrepOptions{
			FieldUnit:     "G",
			BaselineOrder: -1,
			SgWindow:      11,
		})
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(res.Y, y) {
			t.Fatalf("expected SG to be skipped, got %v", res.Y)
		}
		wantWarn := []string{"Для окна SG=11 недостаточно точек (6)"}
		if !slices.Equal(res.Warnings, wantWarn) {
			t.Fatalf("warnings = %v, want %v", res.Warnings, wantWarn)
		}
	})

	t.Run("overflow-safe-duplicates-and-extreme-amplitude", func(t *testing.T) {
		big := 1e307
		x := []float64{3302, 3300, 3300, 3301, 3301, 3301, 3303}
		y := []float64{big, big, big, big, -big, big, 0}
		res, err := PreprocessSpectrum(x, y, EsrPrepOptions{
			FieldUnit:     "G",
			BaselineOrder: 1,
			WingPercent:   50,
			SgWindow:      0,
		})
		if err != nil {
			t.Fatal(err)
		}
		if len(res.H) != 4 || !finite(res.Y[0]) || !finite(res.Baseline[0]) {
			t.Fatalf("unexpected overflow result: %+v", res)
		}
	})

	t.Run("gt-4096-points-warning", func(t *testing.T) {
		const n = 4100
		x := make([]float64, n)
		y := make([]float64, n)
		for i := range n {
			x[i] = 3200 + float64(i)*0.1
			y[i] = math.Sin(float64(i) * 0.01)
		}
		res, err := PreprocessSpectrum(x, y, EsrPrepOptions{
			FieldUnit:     "G",
			BaselineOrder: -1,
			SgWindow:      0,
		})
		if err != nil {
			t.Fatal(err)
		}
		wantWarn := []string{"В спектре 4100 точек (> 4096): решатель ODFR5 проредит сетку при чтении"}
		if !slices.Equal(res.Warnings, wantWarn) {
			t.Fatalf("warnings = %v, want %v", res.Warnings, wantWarn)
		}
	})

	t.Run("invalid-options-rejected", func(t *testing.T) {
		x := []float64{3300, 3301, 3302, 3303}
		y := []float64{1, 2, 3, 4}
		for _, opts := range []EsrPrepOptions{
			{FieldUnit: "kG", BaselineOrder: -1},
			{FieldUnit: "G", BaselineOrder: 4},
			{FieldUnit: "G", BaselineOrder: -2},
			{FieldUnit: "G", BaselineOrder: -1, SgWindow: 9},
			{FieldUnit: "G", BaselineOrder: -1, CropMin: ptrFloat(math.NaN())},
		} {
			if _, err := PreprocessSpectrum(x, y, opts); err == nil {
				t.Errorf("accepted invalid options %+v", opts)
			}
		}
	})
}
