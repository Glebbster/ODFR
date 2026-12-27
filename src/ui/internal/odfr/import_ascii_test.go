package odfr

import (
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestInspectRawSpectrumDelegatesToBES3T(t *testing.T) {
	dir := t.TempDir()
	dsc := "BSEQ LIT\nIKKF REAL\nIRFMT D\nXTYP IDX\nXPTS 4\nXMIN 330\nXWID 30\nXUNI 'mT'\nMWFQ 9.40e+09\n"
	dtaPath := filepath.Join(dir, "spec.DTA")
	if err := os.WriteFile(filepath.Join(dir, "spec.DSC"), []byte(dsc), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dtaPath, writeBinaryNumbers(t, binary.LittleEndian, "D", []float64{1, 2, -1, 0}), 0o644); err != nil {
		t.Fatal(err)
	}
	raw, err := InspectRawSpectrumFile(dtaPath, -1, -1)
	if err != nil {
		t.Fatal(err)
	}
	if raw.Format != "bes3t" || raw.DetectedUnit != "mT" || math.Abs(raw.FreqGHz-9.4) > 1e-9 {
		t.Fatalf("unexpected BES3T result: %+v", raw)
	}
}

func TestInspectRawSpectrumESRFormat(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "sample.esr")
	content := "\xef\xbb\xbfPower = 1.0 mW, Freq. = 9.422531\r\nSpectr:\r\n3300.0 1.25\r\n3301.0 -0.75\r\n3302.0 0.50\r\n3303.0 0.0\r\n"
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	raw, err := InspectRawSpectrumFile(path, -1, -1)
	if err != nil {
		t.Fatal(err)
	}
	if raw.Format != "esr" || raw.DetectedUnit != "G" || raw.ColumnCount != 2 || raw.XCol != 0 || raw.YCol != 1 {
		t.Fatalf("unexpected ESR metadata: %+v", raw)
	}
	if math.Abs(raw.FreqGHz-9.422531) > 1e-9 {
		t.Fatalf("FreqGHz = %v, want 9.422531", raw.FreqGHz)
	}
	if !slices.Equal(raw.X, []float64{3300, 3301, 3302, 3303}) || !slices.Equal(raw.Y, []float64{1.25, -0.75, 0.5, 0}) {
		t.Fatalf("unexpected ESR data: X=%v Y=%v", raw.X, raw.Y)
	}
}

func TestInspectRawSpectrumASCIISemicolonDecimalCommaCP1251(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ru_export.csv")
	text := "# Частота: 9,45 ГГц\r\nПоле (мТл);Сигнал;Фон\r\n330,0;-1,5;0,1\r\n331,5;2,25;0,2\r\n333,0;-0,5;0,3\r\n334,5;0,0;0,4\r\n"
	encoded, err := encode(text, Windows1251)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, encoded, 0o644); err != nil {
		t.Fatal(err)
	}

	raw, err := InspectRawSpectrumFile(path, -1, -1)
	if err != nil {
		t.Fatal(err)
	}
	if raw.Format != "ascii" || raw.DetectedUnit != "mT" || raw.ColumnCount != 3 || raw.XCol != 0 || raw.YCol != 1 {
		t.Fatalf("unexpected metadata: %+v", raw)
	}
	if math.Abs(raw.FreqGHz-9.45) > 1e-9 {
		t.Fatalf("FreqGHz = %v, want 9.45", raw.FreqGHz)
	}
	if !slices.Equal(raw.ColumnNames, []string{"Поле (мТл)", "Сигнал", "Фон"}) {
		t.Fatalf("ColumnNames = %v", raw.ColumnNames)
	}
	if !slices.Equal(raw.X, []float64{330.0, 331.5, 333.0, 334.5}) || !slices.Equal(raw.Y, []float64{-1.5, 2.25, -0.5, 0.0}) {
		t.Fatalf("unexpected values: X=%v Y=%v", raw.X, raw.Y)
	}

	// Custom column selection (0, 2)
	raw2, err := InspectRawSpectrumFile(path, 0, 2)
	if err != nil {
		t.Fatal(err)
	}
	if raw2.XCol != 0 || raw2.YCol != 2 || !slices.Equal(raw2.Y, []float64{0.1, 0.2, 0.3, 0.4}) {
		t.Fatalf("custom column selection failed: %+v", raw2)
	}
}

func TestInspectRawSpectrumASCIITabWhitespaceCommaAndFortranExponents(t *testing.T) {
	t.Run("tab-with-decimal-comma-and-tesla", func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, "tab.txt")
		content := "\xef\xbb\xbf% MWFQ 9.852000e+09\n// B [T]\tIntensity\n0,3300\t1,25e-1\n0,3310\t-2,5d-1\n0,3320\t0,5D+0\n0,3330\t0,0\n"
		_ = os.WriteFile(path, []byte(content), 0o644)
		raw, err := InspectRawSpectrumFile(path, -1, -1)
		if err != nil {
			t.Fatal(err)
		}
		if raw.DetectedUnit != "T" || math.Abs(raw.FreqGHz-9.852) > 1e-9 {
			t.Fatalf("unit/freq mismatch: %+v", raw)
		}
		if !slices.Equal(raw.X, []float64{0.33, 0.331, 0.332, 0.333}) || !slices.Equal(raw.Y, []float64{0.125, -0.25, 0.5, 0}) {
			t.Fatalf("values mismatch: X=%v Y=%v", raw.X, raw.Y)
		}
	})

	t.Run("whitespace-fortran-D-exponent-and-comments", func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, "space.dat")
		content := "* Sample comment\n# Freq. = 9.42\n% Extra info\n// Another comment\nField (G)   Signal\n3.3000D+03  -1.25d-02\n3.3010D+03  +2.50D-02\n3.3020d+03  -0.50d-02\n3.3030D+03   0.00D+00\n"
		_ = os.WriteFile(path, []byte(content), 0o644)
		raw, err := InspectRawSpectrumFile(path, -1, -1)
		if err != nil {
			t.Fatal(err)
		}
		if raw.DetectedUnit != "G" || math.Abs(raw.FreqGHz-9.42) > 1e-9 {
			t.Fatalf("unexpected header: %+v", raw)
		}
		if !slices.Equal(raw.ColumnNames, []string{"Field (G)", "Signal"}) {
			t.Fatalf("ColumnNames = %v", raw.ColumnNames)
		}
		if !slices.Equal(raw.X, []float64{3300, 3301, 3302, 3303}) {
			t.Fatalf("X = %v", raw.X)
		}
	})

	t.Run("comma-csv-with-spaces-and-odfr-dat-columns", func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, "model.dat")
		content := "ODFR5, exp.esr, start.par, ODF.par\nFrequency: 34.12 GHz\nHexp, Sexp, Hmod, Smod\n12000, 1.0, 12000, 1.1\n12010, -2.0, 12010, -1.9\n12020, 0.5, 12020, 0.4\n12030, 0.0, 12030, 0.0\n"
		_ = os.WriteFile(path, []byte(content), 0o644)
		raw, err := InspectRawSpectrumFile(path, 2, 3)
		if err != nil {
			t.Fatal(err)
		}
		if raw.ColumnCount != 4 || !slices.Equal(raw.ColumnNames, []string{"Hexp", "Sexp", "Hmod", "Smod"}) {
			t.Fatalf("columns mismatch: %+v", raw)
		}
		if math.Abs(raw.FreqGHz-34.12) > 1e-9 {
			t.Fatalf("FreqGHz = %v, want 34.12", raw.FreqGHz)
		}
		if !slices.Equal(raw.Y, []float64{1.1, -1.9, 0.4, 0.0}) {
			t.Fatalf("Y = %v", raw.Y)
		}
	})

	t.Run("origin-two-line-header-with-units", func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, "origin.csv")
		content := "Magnetic Field;Intensity\nmT;a.u.\n330,0;1,0\n331,0;2,0\n332,0;3,0\n333,0;4,0\n"
		_ = os.WriteFile(path, []byte(content), 0o644)
		raw, err := InspectRawSpectrumFile(path, -1, -1)
		if err != nil {
			t.Fatal(err)
		}
		if raw.DetectedUnit != "mT" {
			t.Fatalf("DetectedUnit = %q, want mT", raw.DetectedUnit)
		}
	})
}

func TestInspectRawSpectrumRejectsInvalidColumnsAndBadInputs(t *testing.T) {
	dir := t.TempDir()
	good := filepath.Join(dir, "good.txt")
	_ = os.WriteFile(good, []byte("3300 1\n3301 2\n3302 3\n3303 4\n"), 0o644)

	for _, tc := range []struct {
		name string
		x, y int
	}{
		{"equal-cols", 0, 0},
		{"equal-cols-1", 1, 1},
		{"x-out-of-range", 2, 1},
		{"y-out-of-range", 0, 5},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := InspectRawSpectrumFile(good, tc.x, tc.y); err == nil {
				t.Fatalf("expected error for xCol=%d yCol=%d", tc.x, tc.y)
			}
		})
	}

	t.Run("nan-rejected", func(t *testing.T) {
		bad := filepath.Join(dir, "nan.txt")
		_ = os.WriteFile(bad, []byte("3300 1\n3301 NaN\n3302 3\n"), 0o644)
		if _, err := InspectRawSpectrumFile(bad, -1, -1); err == nil {
			t.Fatal("expected error for NaN value")
		}
	})

	t.Run("no-numeric-data", func(t *testing.T) {
		bad := filepath.Join(dir, "text.txt")
		_ = os.WriteFile(bad, []byte("hello world\njust text\n"), 0o644)
		if _, err := InspectRawSpectrumFile(bad, -1, -1); err == nil {
			t.Fatal("expected error for non-numeric file")
		}
	})
}
