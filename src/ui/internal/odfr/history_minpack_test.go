package odfr

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const minpackReport = `
 Simulation 1:
 Final loss reporting:
 SSE_W= 2 SSE_UNW= 1 NPRM=3
 MINPACK completed: X vector convergence
  1.0000 -0.9900 -0.9472
  0.0000  0.0000  0.9812
 -0.9100  0.0000  1.0000
 Parameter      Value             Uncertainty (T statistics)
   1     4.5000 +/- 0.20000D-01
   2     6.0000 +/- 0.0000
   3     8.0000 +/- 0.6000
 Confidence =  0.683   T-bound=  2.0000
 F-bound for confidence region:
 2 parameters: 0.4  3 parameters: 0.7
 Final loss reporting:
 SSE_W= 2 SSE_UNW= 1 NPRM=3
 CPU time: 4.5
`

func TestHistoryMinpackTAndChi(t *testing.T) {
	for _, test := range []struct {
		name, source string
	}{
		{"T", minpackReport},
		{"Chi", strings.NewReplacer(
			"Uncertainty (T statistics)", "Uncertainty (Chi statistics)",
			"T-bound=  2.0000", "Del-Chi-Sqr= 4.0000",
			"F-bound for confidence region:", "Del-Chi-Sqr for confidence regions:",
			"  1.0000 -0.9900", " Goodness of fit from chi-squared (Q)= 0.8\n  1.0000 -0.9900",
		).Replace(minpackReport)},
	} {
		t.Run(test.name, func(t *testing.T) {
			expected := 2.0
			got, err := ParseHistoryCovarianceData("history", []byte(test.source), 3, &expected)
			if err != nil || got == nil {
				t.Fatalf("missing MINPACK report: %+v %v", got, err)
			}
			if !reflect.DeepEqual(got.Sigmas, []float64{0.01, 0, 0.3}) ||
				!reflect.DeepEqual(got.StrongCorrelations, []CorrelationPair{{I: 1, J: 3, R: -.9472}}) ||
				!reflect.DeepEqual(got.Values, []float64{4.5, 6, 8}) ||
				got.CpuSeconds == nil || *got.CpuSeconds != 4.5 {
				t.Fatalf("expected normalized sigmas, true upper-triangle pairs and final loss: %+v", got)
			}
		})
	}
}

func TestHistoryMinpackRequiresCompleteMatchingReport(t *testing.T) {
	for _, test := range []struct {
		name, source string
	}{
		{"missing bound", strings.Replace(minpackReport, "T-bound=  2.0000", "", 1)},
		{"wrong bound", strings.Replace(minpackReport, "T-bound=  2.0000", "Del-Chi-Sqr= 4.0", 1)},
		{"zero bound", strings.Replace(minpackReport, "T-bound=  2.0000", "T-bound= 0", 1)},
		{"nonfinite bound", strings.Replace(minpackReport, "T-bound=  2.0000", "T-bound= Inf", 1)},
		{"incomplete values", strings.Replace(minpackReport, "   2     6.0000 +/- 0.0000\n", "", 1)},
		{"truncated matrix", strings.Replace(minpackReport, " -0.9100  0.0000  1.0000\n", "", 1)},
		{"missing final loss", minpackReport[:strings.LastIndex(minpackReport, "Final loss reporting:")]},
		{"other simulation", strings.Replace(minpackReport, " 3 parameters: 0.7\n Final", " 3 parameters: 0.7\n Simulation 2:\n Final", 1)},
		{"different final loss", minpackReport[:strings.LastIndex(minpackReport, "SSE_W= 2")] + "SSE_W= 4 SSE_UNW= 1 NPRM=3\n"},
		{"different final count", minpackReport[:strings.LastIndex(minpackReport, "SSE_W= 2")] + "SSE_W= 2 SSE_UNW= 1 NPRM=4\n"},
		{"not converged", strings.Replace(minpackReport, "MINPACK completed:", "MINPACK could not find a solution:", 1)},
	} {
		t.Run(test.name, func(t *testing.T) {
			expected := 2.0
			got, err := ParseHistoryCovarianceData("history", []byte(test.source), 3, &expected)
			if err != nil || got != nil {
				t.Fatalf("unexpected covariance from incomplete or mismatched report: %+v %v", got, err)
			}
		})
	}
}

func TestHistoryMinpackWrappedMatrix(t *testing.T) {
	const n = 41
	var report strings.Builder
	report.WriteString("Simulation 1:\nMINPACK completed: X vector convergence\n")
	for i := 1; i <= n; i++ {
		for j := 1; j <= n; j++ {
			if j > 1 && (j-1)%20 == 0 {
				report.WriteByte('\n')
			}
			r := 0.0
			switch {
			case i == j:
				r = 1
			case i == 19 && j == 21:
				r = -0.9521
			case i == 21 && j == 41:
				r = 0.912
			case i == 41 && j == 21:
				r = -0.912
			}
			fmt.Fprintf(&report, " %8.4f", r)
		}
		report.WriteByte('\n')
	}
	report.WriteString("Parameter Value Uncertainty (T statistics)\n")
	for i := 1; i <= n; i++ {
		fmt.Fprintf(&report, "%d %d +/- 0.25\n", i, i)
	}
	fmt.Fprintf(&report, "Confidence= 0.683 T-bound= 1.25\nFinal loss reporting: SSE_W= 1 SSE_UNW= 1 NPRM=%d\n", n)
	got, err := ParseHistoryCovarianceData("history", []byte(report.String()), n, nil)
	want := []CorrelationPair{{I: 19, J: 21, R: -0.9521}, {I: 21, J: 41, R: 0.912}}
	if err != nil || got == nil || !reflect.DeepEqual(got.StrongCorrelations, want) ||
		len(got.Sigmas) != n || got.Sigmas[40] != 0.2 {
		t.Fatalf("incorrect MINPACK matrix wrap: %+v %v", got, err)
	}
}

func TestHistoryMinpackHGOGolden(t *testing.T) {
	root := os.Getenv("ODFR_UI_MINPACK_GOLDEN_DIR")
	if root == "" {
		t.Skip("set ODFR_UI_MINPACK_GOLDEN_DIR to run the real MINPACK fixture")
	}
	dat, err := ReadODFRDat(filepath.Join(root, "final1.dat"))
	if err != nil {
		t.Fatal(err)
	}
	loss := dat.Metadata["sse_w"].(float64)
	got, err := ParseHistoryCovariance(filepath.Join(root, "history"), 15, &loss)
	if err != nil || got == nil {
		t.Fatalf("HGO MINPACK: %+v %v", got, err)
	}
	if len(got.Sigmas) != 15 || math.Abs(got.Sigmas[0]-0.01774870/1.0011) > 1e-12 ||
		got.Sigmas[2] != 0 || got.Sigmas[5] != 0 || len(got.StrongCorrelations) != 17 ||
		got.StrongCorrelations[0] != (CorrelationPair{I: 1, J: 2, R: -0.9171}) {
		t.Fatalf("unexpected HGO MINPACK covariance: %+v", got)
	}
}

func TestHistoryMinpackMatchesOfficialFitModeAndFinalLoss(t *testing.T) {
	final := HistoryReport{Nprm: 3, SSEW: 2, SSEUnw: 1}
	for _, test := range []struct {
		name, source    string
		control, iwflag int
		want            bool
	}{
		{"unweighted MINPACK", minpackReport, 0, 0, true},
		{"wrong optimizer", minpackReport, 3, 0, false},
		{"wrong weighting mode", minpackReport, 0, 1, false},
		{"unweighted loss mismatch", strings.ReplaceAll(minpackReport, "SSE_UNW= 1", "SSE_UNW= 3"), 0, 0, false},
		{"truncated after final loss", strings.TrimSuffix(minpackReport, " CPU time: 4.5\n"), 0, 0, false},
		{"later loss report", minpackReport + " Final loss reporting: SSE_W= 2 SSE_UNW= 1 NPRM=3\n CPU time: 5\n", 0, 0, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			par := &ParFile{Kcontrol: test.control, Iwflag: test.iwflag}
			got, err := ParseFitHistoryCovariance("history", []byte(test.source), final, par)
			if err != nil || (got != nil) != test.want {
				t.Fatalf("unexpected match for official fit: %+v %v", got, err)
			}
		})
	}
}
