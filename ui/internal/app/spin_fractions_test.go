package app

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestSpinFractions(t *testing.T) {
	tests := []struct {
		name     string
		spectrum *odfr.Spectrum
		count    []int
		want     []float64
	}{
		{
			name: "negative area and uneven widths",
			spectrum: &odfr.Spectrum{
				Hmod: []float64{0, 1, 3}, Components: [][]float64{{-2, -2, -2}, {1, 2, 0}},
			},
			want: []float64{100 * (9.0 / 14.75), 100 * (5.75 / 14.75)},
		},
		{
			name: "descending field and uneven widths",
			spectrum: &odfr.Spectrum{
				Hmod: []float64{3, 1, 0}, Components: [][]float64{{-2, -2, -2}, {0, 2, 1}},
			},
			count: []int{2},
			want:  []float64{100 * (9.0 / 14.75), 100 * (5.75 / 14.75)},
		},
		{
			name:     "one known site without components",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 2}, SmodTotal: []float64{-1, -2}},
			count:    []int{1}, want: []float64{100},
		},
		{
			name:     "unknown site count without components",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 2}, SmodTotal: []float64{-1, -2}},
		},
		{
			name:     "mismatched site count",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 2}, Components: [][]float64{{1, 2}}},
			count:    []int{2},
		},
		{
			name:     "mismatched trace length",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 2}, Components: [][]float64{{1}}},
		},
		{
			name:     "field changes direction",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 4, 3}, Components: [][]float64{{1, 2, 3}}},
		},
		{
			name:     "duplicate field point",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 1, 2}, Components: [][]float64{{1, 1, 2}}},
			want:     []float64{100},
		},
		{
			name:     "zero total area",
			spectrum: &odfr.Spectrum{Hmod: []float64{1, 2}, Components: [][]float64{{-1, 1}}},
		},
		{
			name: "no spectrum",
		},
	}
	var cases []spinFractionCase
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := SpinFractions(tt.spectrum, tt.count...)
			checkFractions(t, got, tt.want)
			var count *int
			if len(tt.count) > 0 {
				count = &tt.count[0]
			}
			cases = append(cases, spinFractionCase{Spectrum: tt.spectrum, SiteCount: count, got: got})
		})
	}
	t.Run("typescript", func(t *testing.T) { checkTypeScriptFractions(t, cases) })
}

func TestSpinFractionsRejectsNonFinite(t *testing.T) {
	spectrum := &odfr.Spectrum{Hmod: []float64{0, 1, 3}, Components: [][]float64{{1, math.NaN(), 2}}}
	if got := SpinFractions(spectrum); len(got) != 0 {
		t.Fatalf("non-finite trace returned fractions %v", got)
	}
}

type spinFractionCase struct {
	Spectrum  *odfr.Spectrum `json:"spectrum"`
	SiteCount *int           `json:"siteCount,omitempty"`
	got       []float64
}

func checkTypeScriptFractions(t *testing.T, tests []spinFractionCase) {
	t.Helper()
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("Node is needed for the TypeScript cross-check")
	}
	source, err := filepath.Abs("../../frontend/src/eprMath.ts")
	if err != nil {
		t.Fatal(err)
	}
	typescript := filepath.Join(filepath.Dir(source), "..", "node_modules", "typescript")
	if _, err := os.Stat(typescript); os.IsNotExist(err) {
		t.Skip("frontend node_modules is needed for the TypeScript cross-check")
	}

	// Execute the existing frontend function on the exact same parsed curve
	// data. The TypeScript import is type-only, so a single module is enough.
	const script = `
		const fs = require('node:fs');
		const ts = require(process.argv[1]);
		const source = fs.readFileSync(process.argv[2], 'utf8');
		const code = ts.transpileModule(source, {
			compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
		}).outputText;
		const math = {};
		new Function('exports', code)(math);
		const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
		process.stdout.write(JSON.stringify(cases.map(({spectrum, siteCount}) =>
			math.spinFractions(spectrum, siteCount))));
	`
	data, err := json.Marshal(tests)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(node, "-e", script, typescript, source)
	cmd.Stdin = bytes.NewReader(data)
	raw, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("TypeScript cross-check: %v\n%s", err, raw)
	}
	var want [][]float64
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatalf("invalid TypeScript result: %v", err)
	}
	if len(want) != len(tests) {
		t.Fatalf("TypeScript returned %d results for %d curves", len(want), len(tests))
	}
	var maxDifference float64
	for i, tt := range tests {
		checkFractions(t, tt.got, want[i])
		for j := range tt.got {
			maxDifference = max(maxDifference, math.Abs(tt.got[j]-want[i][j]))
		}
	}
	t.Logf("%d spectra compared directly with eprMath.ts, maximum difference %.12g percentage points", len(tests), maxDifference)
}

func checkFractions(t *testing.T, got, want []float64) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("fractions = %v, want %v", got, want)
	}
	var sum float64
	for i := range want {
		if !finiteNumber(got[i]) || math.Abs(got[i]-want[i]) >= 1e-9 {
			t.Errorf("fraction %d = %.16g, want %.16g", i+1, got[i], want[i])
		}
		sum += got[i]
	}
	if len(got) > 0 && math.Abs(sum-100) >= 1e-9 {
		t.Errorf("sum = %.16g%%, want 100%%", sum)
	}
}
