package app

import (
	"math"
	"testing"
)

func TestResidualAveragesNeighbouringSamples(t *testing.T) {
	x := []float64{3300, 3301, 3302, 3303, 3304, 3305, 3306}
	y := []float64{0, 1, 4, 9, 16, 25, 36}
	got := Residual(x, y, []float64{3300, 3302.5, 3302.25, 3306}, []float64{1, 1, 1, 1}, 2)
	want := []float64{-1, 6.5, 5.25, -1}
	for i := range want {
		if math.Abs(got[i]-want[i]) > 1e-12 {
			t.Errorf("point %d = %g, want %g", i, got[i], want[i])
		}
	}
}
