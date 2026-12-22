package odfr

import (
	"slices"
	"strings"
	"testing"
)

func TestESRRejectsOverflowInProcessedSpectrum(t *testing.T) {
	for _, test := range []struct {
		name, points, field string
		shift               float64
		key                 int
	}{
		{"intensity scaling", "3300 1e308\n3301 1\n", "intensity", 0, 2},
		{"field shift", "1e308 1\n", "field", -1e308, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := ParseESR("edge.esr", []byte("Spectr:\n"+test.points), test.shift, test.key)
			if err == nil || !strings.Contains(err.Error(), "edge.esr") || !strings.Contains(err.Error(), test.field) {
				t.Fatalf("want file and %s in range error, got %v", test.field, err)
			}
		})
	}
}

func TestESRCanAverageLargeDuplicateIntensities(t *testing.T) {
	for _, key := range []int{0, 1, -1} {
		for _, sign := range []string{"", "-"} {
			data := []byte("Spectr:\n3300 " + sign + "1e308\n3300 " + sign + "1e308\n3301 1\n")
			got, err := ParseESR("edge.esr", data, 0, key)
			want := 1e308 * float64(key)
			if sign == "-" {
				want = -want
			}
			if err != nil || !slices.Equal(got.Sexp, []float64{want, float64(key)}) {
				t.Fatalf("key %d, sign %q: expected averaged finite intensities, got %v, %v", key, sign, got, err)
			}
		}
	}
}

func TestDatRejectsInvalidNumericFields(t *testing.T) {
	for _, test := range []struct {
		name, header, row, field string
	}{
		{"weighted loss", "C SSE_W= NaN SSE_UNW= 0.13910442E-01 RED_W= NaN RED_UNW= 0.13584416E-04", "", "SSE_W"},
		{"reduced loss", "C SSE_W= 0 SSE_UNW= 0 RED_W= +Infinity RED_UNW= 0", "", "RED_W"},
		{"per-spectrum loss", "C Spectrum= 1 NPTS= 2 SSE_W_SP= *************** SSE_UNW_SP= 0", "", "SSE_W_SP"},
		{"missing declaration value", "C SSE_W= SSE_UNW= 0", "", "SSE_W"},
		{"overflow", "C SSE_W= 1.0E+999 SSE_UNW= 0", "", "SSE_W"},
		{"partial number", "C SSE_W= 1.0broken SSE_UNW= 0", "", "SSE_W"},
		{"legacy loss", "C SumRsq= 0 SpRsq= 0 Weigh.Nev= NaN Pure.Nev= 0", "", "Weigh.Nev"},
		{"effective g", "Eff. g: 2.003 NaN 2.006", "", "Eff. g"},
		{"model signal", "", "2 4 2 NaN 0", "Smod"},
		{"model component", "", "2 4 2 0 -Inf", "component 1"},
		{"leading experimental field", "", "NaN 4 2 0 0", "Hexp"},
		{"leading overflow", "", "********** 4 2 0 0", "Hexp"},
	} {
		t.Run(test.name, func(t *testing.T) {
			data := "ODFR5, exp.esr, start.par, odf.par\n" + test.header +
				"\nHexp, Sexp, Hmod, Smod\n1 2 1 0 0\n" + test.row + "\n"
			_, err := ParseODFRDat("out.dat", []byte(data))
			if err == nil || !strings.Contains(err.Error(), "out.dat:") ||
				!strings.Contains(err.Error(), test.field) || !strings.Contains(err.Error(), "finite number") {
				t.Fatalf("expected file and invalid numeric field %s in error, got %v", test.field, err)
			}
		})
	}
}

func TestDatAllowsLegacyCommentsAndFiniteZero(t *testing.T) {
	for _, header := range []string{
		"",
		"# Parameters: SSE_W= unspecified\nC Historical comment RED_W=NaN\n",
		"C SumRsq= 0 SpRsq= 0.0 UnWeigh.Nev= 1.0D-01 Weigh.Nev= 0 Pure.Nev= 0\n",
		"C SSE_W= 0 SSE_UNW= 1.0-002 RED_W= 0 RED_UNW= .2\n",
	} {
		data := "ODFR5, nan.esr, start.par, odf.par\n" + header +
			"Hexp, Sexp, Hmod, Smod\n1 2 1 0\n2 1 2 0\nHistorical footer\n"
		spectrum, err := ParseODFRDat("out.dat", []byte(data))
		if err != nil || len(spectrum.SmodTotal) != 2 || spectrum.SmodTotal[0] != 0 {
			t.Fatalf("failed to read valid format with header %q: %v", header, err)
		}
	}
}
