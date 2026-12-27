package odfr

import (
	"bytes"
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func writeBinaryNumbers(t *testing.T, order binary.ByteOrder, format string, vals []float64) []byte {
	t.Helper()
	var buf bytes.Buffer
	for _, v := range vals {
		var err error
		switch format {
		case "D":
			err = binary.Write(&buf, order, v)
		case "F":
			err = binary.Write(&buf, order, float32(v))
		case "I":
			err = binary.Write(&buf, order, int32(v))
		case "S":
			err = binary.Write(&buf, order, int16(v))
		default:
			t.Fatalf("unknown format %q", format)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	return buf.Bytes()
}

func TestReadBES3TFormatsAndEndianness(t *testing.T) {
	cases := []struct {
		name      string
		irfmt     string
		bseq      string
		order     binary.ByteOrder
		xuni      string
		wantUnit  string
		values    []float64
		tolerance float64
	}{
		{"float64-big-default", "D", "", binary.BigEndian, "'G'", "G", []float64{-12.5, 0, 4.25, 19.75}, 1e-12},
		{"float64-lit-mT", "D", "LIT", binary.LittleEndian, "'mT'", "mT", []float64{1.25, -3.5, 0.5, 8.0}, 1e-12},
		{"float32-big-T", "F", "BIG", binary.BigEndian, "T", "T", []float64{-1.5, 2.25, 0, 3.75}, 1e-6},
		{"int32-lit-default-unit", "I", "LIT", binary.LittleEndian, "", "G", []float64{-1000, 0, 500, 123456}, 0},
		{"int16-big", "S", "BIG", binary.BigEndian, "'G'", "G", []float64{-32000, -1, 0, 32000}, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			var dsc strings.Builder
			dsc.WriteString("#DESC 1.2 *\n")
			dsc.WriteString("IKKF REAL\n")
			dsc.WriteString("XTYP IDX\n")
			dsc.WriteString("IRFMT " + tc.irfmt + "\n")
			if tc.bseq != "" {
				dsc.WriteString("BSEQ " + tc.bseq + "\n")
			}
			dsc.WriteString("XPTS 4\n")
			dsc.WriteString("XMIN 3300.0\n")
			dsc.WriteString("XWID 150.0\n")
			if tc.xuni != "" {
				dsc.WriteString("XUNI " + tc.xuni + "\n")
			}
			dsc.WriteString("#SPL\n")
			dsc.WriteString("MWFQ 9.423500e+09\n")

			dtaPath := filepath.Join(dir, "sample.dta")
			dscPath := filepath.Join(dir, "SAMPLE.DSC")
			if err := os.WriteFile(dscPath, []byte(dsc.String()), 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(dtaPath, writeBinaryNumbers(t, tc.order, tc.irfmt, tc.values), 0o644); err != nil {
				t.Fatal(err)
			}

			for _, openPath := range []string{dtaPath, dscPath} {
				raw, err := ReadBES3T(openPath)
				if err != nil {
					t.Fatalf("ReadBES3T(%s): %v", openPath, err)
				}
				if raw.Format != "bes3t" || raw.DetectedUnit != tc.wantUnit || raw.ColumnCount != 2 || raw.XCol != 0 || raw.YCol != 1 {
					t.Fatalf("unexpected header metadata: %+v", raw)
				}
				if math.Abs(raw.FreqGHz-9.4235) > 1e-9 {
					t.Fatalf("FreqGHz = %v, want 9.4235", raw.FreqGHz)
				}
				if len(raw.Warnings) != 0 {
					t.Fatalf("unexpected warnings: %v", raw.Warnings)
				}
				wantX := []float64{3300, 3350, 3400, 3450}
				for i := range wantX {
					if math.Abs(raw.X[i]-wantX[i]) > 1e-12 {
						t.Fatalf("X[%d] = %v, want %v", i, raw.X[i], wantX[i])
					}
					if math.Abs(raw.Y[i]-tc.values[i]) > tc.tolerance {
						t.Fatalf("Y[%d] = %v, want %v", i, raw.Y[i], tc.values[i])
					}
				}
			}
		})
	}
}

func TestReadBES3TComplexAnd2DAndFrequencyMonFallback(t *testing.T) {
	dir := t.TempDir()
	dsc := strings.Join([]string{
		"#DESC 1.2 *",
		"* Comment line",
		"BSEQ LIT",
		"IKKF CPLX",
		"IRFMT D",
		"XTYP IDX",
		"XPTS 4",
		"YPTS 5",
		"XMIN 330.0",
		"XWID 15.0",
		"XUNI 'mT'",
		"XNAM 'Magnetic Field'",
		"YNAM 'EPR Signal'",
		"#DSL",
		"FrequencyMon 9.854321 GHz",
	}, "\r\n")
	// 5 slices of 4 complex points = 40 float64 numbers.
	// First slice real parts: 10, 20, 30, 40; imag parts: 99, 98, 97, 96.
	vals := []float64{
		10, 99, 20, 98, 30, 97, 40, 96,
		1, 2, 3, 4, 5, 6, 7, 8,
	}
	if err := os.WriteFile(filepath.Join(dir, "twoD.DSC"), []byte(dsc), 0o644); err != nil {
		t.Fatal(err)
	}
	dtaPath := filepath.Join(dir, "TwoD.dta")
	if err := os.WriteFile(dtaPath, writeBinaryNumbers(t, binary.LittleEndian, "D", vals), 0o644); err != nil {
		t.Fatal(err)
	}

	raw, err := ReadBES3T(dtaPath)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(raw.Y, []float64{10, 20, 30, 40}) {
		t.Fatalf("Y = %v, want [10 20 30 40]", raw.Y)
	}
	if math.Abs(raw.FreqGHz-9.854321) > 1e-9 {
		t.Fatalf("FreqGHz = %v, want 9.854321", raw.FreqGHz)
	}
	if !slices.Equal(raw.ColumnNames, []string{"Magnetic Field", "EPR Signal"}) {
		t.Fatalf("ColumnNames = %v", raw.ColumnNames)
	}
	wantWarnings := []string{
		"2D BES3T (YPTS=5): загружен первый срез",
		"Комплексный BES3T (CPLX): использована действительная часть",
	}
	if !slices.Equal(raw.Warnings, wantWarnings) {
		t.Fatalf("warnings = %v, want %v", raw.Warnings, wantWarnings)
	}
}

func TestReadBES3TIGDWithXGF(t *testing.T) {
	dir := t.TempDir()
	dsc := "BSEQ BIG\nIKKF REAL\nIRFMT F\nXTYP IGD\nXFMT D\nXPTS 4\nXUNI 'G'\nMWFQ 3.4e10\n"
	xAxis := []float64{12000, 12050, 12120, 12200}
	yVals := []float64{-2.5, 4.0, -1.0, 0.5}
	if err := os.WriteFile(filepath.Join(dir, "qband.dsc"), []byte(dsc), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "QBAND.DTA"), writeBinaryNumbers(t, binary.BigEndian, "F", yVals), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "QBand.XGF"), writeBinaryNumbers(t, binary.BigEndian, "D", xAxis), 0o644); err != nil {
		t.Fatal(err)
	}

	raw, err := ReadBES3T(filepath.Join(dir, "qband.dsc"))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(raw.X, xAxis) || !slices.Equal(raw.Y, yVals) {
		t.Fatalf("got X=%v Y=%v, want X=%v Y=%v", raw.X, raw.Y, xAxis, yVals)
	}
	if math.Abs(raw.FreqGHz-34.0) > 1e-9 {
		t.Fatalf("FreqGHz = %v, want 34", raw.FreqGHz)
	}
}

func TestReadBES3TErrors(t *testing.T) {
	t.Run("missing-dsc", func(t *testing.T) {
		dir := t.TempDir()
		dta := filepath.Join(dir, "only.DTA")
		if err := os.WriteFile(dta, make([]byte, 32), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := ReadBES3T(dta); err == nil || !strings.Contains(err.Error(), ".DSC") {
			t.Fatalf("expected missing .DSC error, got %v", err)
		}
	})
	t.Run("truncated-dta", func(t *testing.T) {
		dir := t.TempDir()
		dsc := filepath.Join(dir, "short.DSC")
		dta := filepath.Join(dir, "short.DTA")
		_ = os.WriteFile(dsc, []byte("XPTS 10\nIRFMT D\nXMIN 3300\nXWID 100\n"), 0o644)
		_ = os.WriteFile(dta, make([]byte, 16), 0o644)
		if _, err := ReadBES3T(dta); err == nil {
			t.Fatal("expected truncated .DTA error")
		}
	})
	t.Run("non-finite-dta", func(t *testing.T) {
		dir := t.TempDir()
		dsc := filepath.Join(dir, "nan.DSC")
		dta := filepath.Join(dir, "nan.DTA")
		_ = os.WriteFile(dsc, []byte("XPTS 4\nIRFMT D\nBSEQ LIT\nXMIN 3300\nXWID 100\n"), 0o644)
		_ = os.WriteFile(dta, writeBinaryNumbers(t, binary.LittleEndian, "D", []float64{1, math.NaN(), 2, 3}), 0o644)
		if _, err := ReadBES3T(dta); err == nil {
			t.Fatal("expected non-finite error")
		}
	})
	t.Run("missing-xgf", func(t *testing.T) {
		dir := t.TempDir()
		dsc := filepath.Join(dir, "igd.DSC")
		dta := filepath.Join(dir, "igd.DTA")
		_ = os.WriteFile(dsc, []byte("XPTS 4\nIRFMT D\nXTYP IGD\n"), 0o644)
		_ = os.WriteFile(dta, make([]byte, 32), 0o644)
		if _, err := ReadBES3T(dta); err == nil || !strings.Contains(err.Error(), ".XGF") {
			t.Fatalf("expected missing .XGF error, got %v", err)
		}
	})
	t.Run("directory-rejected", func(t *testing.T) {
		dir := t.TempDir()
		if _, err := ReadBES3T(dir); err == nil {
			t.Fatal("expected error for directory")
		}
	})
	t.Run("out-of-range-frequency-ignored", func(t *testing.T) {
		dir := t.TempDir()
		dsc := filepath.Join(dir, "badfreq.DSC")
		dta := filepath.Join(dir, "badfreq.DTA")
		_ = os.WriteFile(dsc, []byte("XPTS 4\nIRFMT D\nBSEQ LIT\nXMIN 3300\nXWID 100\nMWFQ 1000\n"), 0o644)
		_ = os.WriteFile(dta, writeBinaryNumbers(t, binary.LittleEndian, "D", []float64{1, 2, 3, 4}), 0o644)
		raw, err := ReadBES3T(dta)
		if err != nil {
			t.Fatal(err)
		}
		if raw.FreqGHz != 0 {
			t.Fatalf("out-of-range MWFQ should yield 0, got %v", raw.FreqGHz)
		}
	})
}
