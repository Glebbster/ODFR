package odfr

import "testing"

func TestDatSolverMode(t *testing.T) {
	for _, tc := range []struct{ line, mode, status string }{
		{"Forward calculation (no fit)", "forward", ""},
		{"NL2SNO mode (see history for solver status)", "nl2sno", ""},
		{"MINPACK returned: X vector convergence", "minpack", "X vector convergence"},
		{"MINPACK returned: Does not complete", "", "Does not complete"},
	} {
		s := Spectrum{Metadata: map[string]any{}}
		for _, line := range []string{"ODFR5, x.esr, start.par, model.odf", tc.line} {
			if err := readDatMetadata(&s, line); err != nil {
				t.Fatal(err)
			}
		}
		if s.Metadata["program"] != "ODFR5" {
			t.Fatal(s.Metadata)
		}
		mode, _ := s.Metadata["solver_mode"].(string)
		status, _ := s.Metadata["fit_status"].(string)
		if mode != tc.mode || status != tc.status {
			t.Fatalf("%s: %v", tc.line, s.Metadata)
		}
	}
}

func TestNL2TerminalStatusStaysInItsReport(t *testing.T) {
	report := "\n Final loss reporting:\n SSE_W= 1.0 SSE_UNW= 1.2\n N_TOTAL= 1024 NPRM= 2 DOF= 1022\n CPU time: 0.1\n"
	first := " Simulation   1:\n False convergence." + report
	for _, last := range []string{
		"", "X-convergence.", "False convergence.", "Iteration limit.",
		"Bad parameters to ASSESS.", "J could not be computed.", "Initial sum of squares overflows.",
		"IV(1) =    16", "IV(1) =    -1",
	} {
		r := ParseHistoryReport([]byte(first + " Simulation   2:\n " + last + report))
		if r == nil || r.NL2Status != last {
			t.Fatalf("expected %q, got %+v", last, r)
		}
	}
}

func TestNL2IgnoresUnrelatedIVLines(t *testing.T) {
	for _, line := range []string{"IV(1) =     2", "IV(1) =    15", "IV(1) = ****", "IV(1) = 16 in example", "IV(1) = 16.5"} {
		if isNL2Status(line) {
			t.Errorf("unexpected terminal status %q", line)
		}
	}
}
