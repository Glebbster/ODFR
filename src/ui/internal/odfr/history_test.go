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

func TestHistoryCovarianceSelectsMatchingRun(t *testing.T) {
	first := ` ODFR5 version 5.1.0
 Simulation 1:
 var=  +2.5000D+00 Sigma=  2.0-002
 var= -1.32        Sigma=  0.5000
 var=  9.0         Sigma=  0.22
 C 1.000;
 C -0.85; 1.000;
 C  undefined   , 0.8499; 1.000;
 Final loss reporting:
   SSE_W= 1.00009E-6 SSE_UNW= 2.0D-6
   N_TOTAL=100 NPRM=3 DOF=97
   CPU time: 4.875
`
	second := ` Simulation 1:
 var= 30 Sigma= 1
 var= 40 Sigma= 2
 var= 50 Sigma= 3
 Final loss reporting: SSE_W= 1.00011E-6 SSE_UNW= 2D-6 NPRM=3
 CPU time: 20
`
	third := ` Simulation   2:
 Final loss reporting: SSE_W= 1.00000E-6 SSE_UNW= 2E-6 NPRM=3
 CPU time: 30
`
	interrupted := ` Simulation   1:
 var= 10 Sigma= 4
 Final loss reporting: SSE_W= 1.0e-6
`
	data := []byte(first + second + third + interrupted)
	expected := 1e-6
	got, err := ParseHistoryCovarianceData("history", data, 3, &expected)
	if err != nil || got == nil {
		t.Fatalf("matching history: %+v %v", got, err)
	}
	if !reflect.DeepEqual(got.Values, []float64{2.5, -1.32, 9}) ||
		!reflect.DeepEqual(got.Sigmas, []float64{.02, .5, .22}) ||
		!reflect.DeepEqual(got.StrongCorrelations, []CorrelationPair{{I: 1, J: 2, R: -.85}}) ||
		got.CpuSeconds == nil || *got.CpuSeconds != 4.875 {
		t.Fatalf("unexpected covariance %+v", got)
	}
	latest, err := ParseHistoryCovarianceData("history", data, 3, nil)
	if err != nil || latest == nil || latest.Values[0] != 30 || len(latest.StrongCorrelations) != 0 {
		t.Fatalf("count-only lookup should return latest covariance: %+v %v", latest, err)
	}
	report := ParseHistoryReport(data)
	if report == nil || report.SSEW != 1e-6 || report.Nprm != 3 || report.CpuSeconds == nil || *report.CpuSeconds != 30 {
		t.Fatalf("expected latest complete loss report without covariance, got %+v", report)
	}
	zero := 0.0
	none, err := ParseHistoryCovarianceData("history", data, 3, &zero)
	if err != nil || none != nil {
		t.Fatalf("nonzero loss matched zero: %+v %v", none, err)
	}
	invalid := first + strings.Replace(second, "var= 40 Sigma= 2", "var= 40 Sigma= ***********", 1)
	got, err = ParseHistoryCovarianceData("history", []byte(invalid), 3, nil)
	if err != nil || got == nil || got.Values[0] != 2.5 {
		t.Fatalf("partially invalid covariance must not supersede earlier block: %+v %v", got, err)
	}
	brokenLoss := strings.Replace(first, "1.00009E-6", "1.00009E-6oops", 1)
	got, err = ParseHistoryCovarianceData("history", []byte(brokenLoss), 3, &expected)
	if err != nil || got != nil {
		t.Fatalf("malformed history loss must not match by numeric prefix: %+v %v", got, err)
	}
}

func TestHistoryWrappedCorrelations(t *testing.T) {
	const n = 82
	var history strings.Builder
	for i := 1; i <= n; i++ {
		fmt.Fprintf(&history, " var= %d Sigma= 0.1\n", i)
	}
	for row := 1; row <= n; row++ {
		history.WriteString(" C ")
		for col := 1; col <= row; col++ {
			// Fortran reverts the inner 40-field format in a new record;
			// accept either a repeated C or the bare continuation.
			if col == 41 {
				history.WriteString("\n    ")
			}
			if col == 81 {
				history.WriteString("\n C ")
			}
			switch {
			case row == 82 && col == 41:
				history.WriteString(" undefined   ,")
			case row == 82 && col == 81:
				history.WriteString("  -0.9800;")
			case col == row:
				history.WriteString("   1.0000;")
			default:
				history.WriteString("   0.0000;")
			}
		}
		history.WriteByte('\n')
	}
	history.WriteString("Final loss reporting:\nSSE_W=0 SSE_UNW=0 NPRM=82\n")
	zero := 0.0
	got, err := ParseHistoryCovarianceData("history", []byte(history.String()), n, &zero)
	if err != nil || got == nil || !reflect.DeepEqual(got.StrongCorrelations, []CorrelationPair{{I: 81, J: 82, R: -.98}}) {
		t.Fatalf("wrapped triangle: %+v %v", got, err)
	}
	// Missing parts must not shift later correlation endpoints.
	broken := strings.Replace(history.String(), "  -0.9800;", "  ********; ", 1)
	got, err = ParseHistoryCovarianceData("history", []byte(broken), n, &zero)
	if err != nil || got == nil || len(got.StrongCorrelations) != 0 || len(got.Sigmas) != n {
		t.Fatalf("malformed triangle should retain sigmas alone: %+v %v", got, err)
	}
}

func TestHistoryPy40Golden(t *testing.T) {
	root := os.Getenv("ODFR_GOLDEN_DIR")
	if root == "" {
		t.Skip("set ODFR_GOLDEN_DIR to run the real ODFR5 fixtures")
	}
	for _, folder := range []string{"fixtures/py40", "test-runs/v2-a-xpack-py40"} {
		t.Run(folder, func(t *testing.T) {
			dir := filepath.Join(root, folder)
			if _, err := os.Stat(dir); os.IsNotExist(err) && folder != "fixtures/py40" {
				t.Skip("optional direct v2 xpack solver run unavailable")
			}
			dat, err := ReadODFRDat(filepath.Join(dir, "res.dat"))
			if err != nil {
				t.Fatal(err)
			}
			sseW, ok := dat.Metadata["sse_w"].(float64)
			if !ok {
				t.Fatalf("no SSE_W in %s", dat.Path)
			}
			got, err := ParseHistoryCovariance(filepath.Join(dir, "history"), 18, &sseW)
			if err != nil || got == nil {
				t.Fatalf("missing Py40 covariance: %+v %v", got, err)
			}
			if len(got.Sigmas) != 18 || got.Values[0] != 3.095 || got.Sigmas[17] != 2.203 || got.CpuSeconds == nil ||
				len(got.StrongCorrelations) != 8 || math.Abs(got.SSEW-sseW)/sseW > 3e-7 {
				t.Fatalf("unexpected Py40 covariance: %+v relative SSE error %g", got, math.Abs(got.SSEW-sseW)/sseW)
			}
		})
	}
}
