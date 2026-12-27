package runner

import "testing"

func TestSolverLossParserSeparatesTasksAndSpectrumContributions(t *testing.T) {
	parser := solverLossParser{taskSpectra: []int{2, 1}}
	type want struct {
		task int
		iter int
		loss float64
	}
	lines := []string{
		"Simulation   1:", "it        LOSS_W        LOSS_UNW   (spectrum contrib below)",
		"1 5.51354E+00 5.50100D+00", "Spectrum SSE contributions:", "1 4.00100E+00 4.00100E+00",
		"2 1.51254E+00 1.50000E+00", "2 5.67007E-01 5.66e-1", "Final loss reporting:", "99 23 14",
		"Simulation   2:", "it LOSS_W LOSS_UNW", "1 NaN 12", "1 0.0 0.0",
	}
	var actual []want
	for _, line := range lines {
		if task, point := parser.line(line); point != nil {
			actual = append(actual, want{task, point.Iter, point.SSEW})
			if point.SSEUnw == nil || point.Sampled {
				t.Fatalf("lost measured unweighted loss: %+v", point)
			}
		}
	}
	expected := []want{{1, 1, 5.51354}, {1, 2, 0.567007}, {2, 1, 0}}
	if len(actual) != len(expected) {
		t.Fatalf("points = %+v, want %+v", actual, expected)
	}
	for i := range actual {
		if actual[i] != expected[i] {
			t.Errorf("point %d = %+v, want %+v", i, actual[i], expected[i])
		}
	}
}
