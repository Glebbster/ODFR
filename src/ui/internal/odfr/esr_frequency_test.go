package odfr

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseESRFrequencyFromHeader(t *testing.T) {
	for _, test := range []struct {
		name   string
		header string
		tail   string
		want   float64
	}{
		{name: "Bruker", header: "Power = 1.0020000 mW, Freq.=9.422531, Qval=0\r\n", want: 9.422531},
		{name: "Fortran exponent", header: "freq. = 9.2D+0\n", want: 9.2},
		{name: "zero", header: "Freq.=0\n"},
		{name: "negative", header: "Freq. = -9.0\n"},
		{name: "invalid suffix", header: "Freq.=9.0stuff\n"},
		{name: "missing", header: "Power = 1.0 mW\n"},
		{name: "data section", tail: "Freq.=9.2\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			source := test.header + "Spectr:\n3200 7\n3201 -2\n" + test.tail
			spectrum, err := ParseESR("example.esr", []byte(source), 2, -1)
			if err != nil {
				t.Fatal(err)
			}
			got, present := spectrum.Metadata["freq_ghz"].(float64)
			if present != (test.want > 0) || got != test.want {
				t.Fatalf("frequency = %v, present %v; want %v", got, present, test.want)
			}
			if spectrum.Hexp[0] != 3198 || spectrum.Sexp[0] != -7 {
				t.Fatalf("header parsing changed spectrum points: %+v", spectrum)
			}
		})
	}
}

func TestReadPy40Frequency(t *testing.T) {
	fixtures := os.Getenv("ODFR_UI_TEST_FIXTURES")
	if fixtures == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES to exercise the original ESR header")
	}
	esr, err := ReadESR(filepath.Join(fixtures, "py40", "hgo-040.esr"), 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if got := esr.Metadata["freq_ghz"]; got != 9.422531 {
		t.Fatalf("Py40 frequency = %v, want 9.422531 GHz", got)
	}
}
