package runner

import (
	"slices"
	"testing"
	"time"

	"odfr-ui/internal/odfr"
)

func TestLiveFrameSamplerKeepsLastAndSpacedSamples(t *testing.T) {
	start := time.Now()
	state := &fitProgress{}
	for i, elapsed := range []time.Duration{0, 200 * time.Millisecond, time.Second, 1100 * time.Millisecond, 2100 * time.Millisecond, 2300 * time.Millisecond} {
		step := &odfr.OptimizationStep{Iteration: i, Spectra: []odfr.Spectrum{
			{SpectrumIndex: 2, Hmod: []float64{22}, SmodTotal: []float64{float64(i + 10)}},
			{SpectrumIndex: 1, Hmod: []float64{11}, SmodTotal: []float64{float64(i)}},
		}}
		state.frames.observe(start.Add(elapsed), step)
		step.Spectra[0].SmodTotal[0] = -1
	}
	frames := fitLiveFrames(map[int]*fitProgress{2: state})[2]
	var iterations []int
	for _, frame := range frames {
		iterations = append(iterations, frame.Iteration)
	}
	if !slices.Equal(iterations, []int{2, 4, 5}) {
		t.Fatalf("expected spaced iterations and the latest frame, got %v", iterations)
	}
	if !slices.Equal(frames[2].Spectra[0].Hmod, []float64{11}) || !slices.Equal(frames[2].Spectra[1].SmodTotal, []float64{15}) {
		t.Fatal("spectrum order or ownership changed")
	}
	state.frames.observe(start.Add(3*time.Second), &odfr.OptimizationStep{Iteration: 6, Spectra: []odfr.Spectrum{
		{SpectrumIndex: 1, Hmod: []float64{1}},
	}})
	if state.frames.latest.Iteration != 5 {
		t.Fatal("an incomplete frame displaced the latest complete frame")
	}
}
