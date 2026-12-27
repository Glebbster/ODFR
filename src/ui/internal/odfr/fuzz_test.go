package odfr

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// Keep small default seeds runnable from a checkout. The real solver decks
// and reports are also exercised when the golden fixture directory is set.
func fuzzGoldenSeeds(f *testing.F, paths ...string) {
	f.Helper()
	root := os.Getenv("ODFR_GOLDEN_DIR")
	if root == "" {
		return
	}
	for _, path := range paths {
		data, err := os.ReadFile(filepath.Join(root, path))
		if errors.Is(err, os.ErrNotExist) {
			f.Logf("seed unavailable: %s", path)
			continue
		}
		if err != nil {
			f.Fatal(err)
		}
		f.Add(data)
	}
}

func fuzzJSON(t *testing.T, value any) {
	t.Helper()
	if _, err := json.Marshal(value); err != nil {
		t.Fatalf("accepted data is not JSON-safe: %v", err)
	}
}

func fuzzSpectrum(t *testing.T, curve *Spectrum) {
	t.Helper()
	if len(curve.Hexp) != len(curve.Sexp) || len(curve.Hmod) != len(curve.SmodTotal) {
		t.Fatal("field and intensity lengths differ")
	}
	for _, site := range curve.Components {
		if len(site) != len(curve.Hmod) {
			t.Fatal("site component and model grid lengths differ")
		}
	}
	fuzzJSON(t, curve)
}

func FuzzParseNam(f *testing.F) {
	f.Add([]byte("1\nodf.par,odf-out.par, 1\n'in par',out.par,exp.esr,out.dat, 2\nend\n"))
	fuzzGoldenSeeds(f, "fixtures/smoke/namODFR.nam", "fixtures/lc-fl/namODFR.nam")
	f.Fuzz(func(t *testing.T, data []byte) {
		nam, err := ParseNam("fuzz.nam", data)
		if err != nil {
			return
		}
		encoded, err := MarshalNam(nam)
		if err != nil {
			t.Fatalf("marshal accepted NAM: %v", err)
		}
		roundTrip, err := ParseNam(nam.Path, encoded)
		if err != nil || !reflect.DeepEqual(nam.Tasks, roundTrip.Tasks) {
			t.Fatalf("NAM structure changed on round trip: %v", err)
		}
	})
}

func fuzzDefaultPar(f *testing.F) []byte {
	f.Helper()
	data, err := MarshalPar(&ParFile{
		Nfld: 512, Naver: 1, KeySpExp: 1, KeySpCalc: 1, B0: 3350,
		Sites: []SiteParams{{In2: 2}, {SiteType: 1}},
	})
	if err != nil {
		f.Fatal(err)
	}
	return data
}

func FuzzParsePar(f *testing.F) {
	f.Add([]byte{})
	f.Add(fuzzDefaultPar(f))
	fuzzGoldenSeeds(f, "fixtures/smoke/ODFR4.par", "fixtures/py40/start.par", "fixtures/lc-fl/params/010.par")
	f.Fuzz(func(t *testing.T, data []byte) {
		par, err := ParsePar("fuzz.par", data)
		if err != nil {
			return
		}
		fuzzJSON(t, par)
		encoded, err := MarshalPar(par)
		if err != nil {
			t.Fatalf("marshal accepted PAR: %v", err)
		}
		roundTrip, err := ParsePar(par.Path, encoded)
		if err != nil {
			t.Fatalf("parse generated PAR: %v", err)
		}
		par.Raw, roundTrip.Raw = "", ""
		par.Source, roundTrip.Source = nil, nil
		if !reflect.DeepEqual(par, roundTrip) {
			t.Fatal("PAR structure changed on round trip")
		}
	})
}

func FuzzParseSite(f *testing.F) {
	f.Add(fuzzDefaultPar(f))
	bare, err := FormatSite(SiteParams{In2: 2, SiteType: 1}, true)
	if err != nil {
		f.Fatal(err)
	}
	f.Add([]byte(bare))
	fuzzGoldenSeeds(f, "fixtures/hgo/uglerodnik.par", "fixtures/py40/start.par")
	f.Fuzz(func(t *testing.T, data []byte) {
		if site, err := ParseSite(string(data)); err == nil {
			fuzzJSON(t, site)
		}
	})
}

func FuzzParseOdf(f *testing.F) {
	f.Add([]byte("1\n0 0 3000\n"))
	minimal, err := MarshalOdf(MinimalOdf(2, 4))
	if err != nil {
		f.Fatal(err)
	}
	f.Add(minimal)
	fuzzGoldenSeeds(f, "fixtures/hgo/ODF.par", "fixtures/lc-fl/odf.par", "fixtures/py40/ODFres.par")
	f.Fuzz(func(t *testing.T, data []byte) {
		for odfType := 0; odfType <= 3; odfType++ {
			for siteCount := 1; siteCount <= 4; siteCount++ {
				for _, parse := range []func(string, []byte, int, int) (*OdfFile, error){ParseOdf, ParseResultOdf} {
					model, err := parse("fuzz-odf.par", data, odfType, siteCount)
					if err != nil {
						continue
					}
					fuzzJSON(t, model)
					encoded, err := MarshalOdf(model)
					if err != nil {
						t.Fatalf("type %d, %d sites: marshal accepted ODF: %v", odfType, siteCount, err)
					}
					roundTrip, err := parse(model.Path, encoded, odfType, siteCount)
					if err != nil {
						t.Fatalf("type %d, %d sites: parse generated ODF: %v", odfType, siteCount, err)
					}
					model.Raw, roundTrip.Raw = "", ""
					model.Source, roundTrip.Source = nil, nil
					if !reflect.DeepEqual(model, roundTrip) {
						t.Fatalf("type %d, %d sites: ODF structure changed on round trip", odfType, siteCount)
					}
				}
			}
		}
	})
}

func FuzzParseESR(f *testing.F) {
	f.Add([]byte("Freq.=9.4\nSpectr:\n3300 0.1\n3301 -0.5\n3302 3.2D-1\n"))
	f.Add([]byte("Spectr:\n3300 1e308\n3300 1e308\n3301 1\n"))
	fuzzGoldenSeeds(f, "fixtures/hgo/s1.esr", "fixtures/py40/hgo-040.esr")
	f.Fuzz(func(t *testing.T, data []byte) {
		for key := 0; key <= 2; key++ {
			for _, shift := range []float64{-5, 0, 5} {
				curve, err := ParseESR("fuzz.esr", data, shift, key)
				if err != nil {
					continue
				}
				fuzzSpectrum(t, curve)
				if key == 0 {
					for _, intensity := range curve.Sexp {
						if intensity != 0 {
							t.Fatal("zero experimental multiplier left a nonzero intensity")
						}
					}
				}
			}
		}
	})
}

func FuzzParseODFRDat(f *testing.F) {
	f.Add([]byte("C SSE_W=1 SSE_UNW=1\nHexp, Sexp, Hmod, Smod\n3300 .1 3300 -.9 .1 -1\n3301 -.2\n"))
	f.Add([]byte("# iteration 2\n# SSE_W 1\n2 3300 0.1\n1 3300 -0.9\n# complete\n"))
	fuzzGoldenSeeds(f, "fixtures/py40/res.dat",
		"test-runs/v2-a-xpack-py40/optimization_steps/fit_000001/step_000000.dat")
	f.Fuzz(func(t *testing.T, data []byte) {
		if curve, err := ParseODFRDat("fuzz.dat", data); err == nil {
			fuzzSpectrum(t, curve)
		}
		if step, err := ParseOptimizationStep("step_000000.dat", data); err == nil {
			fuzzJSON(t, step)
			last := 0
			for i := range step.Spectra {
				curve := &step.Spectra[i]
				fuzzSpectrum(t, curve)
				if curve.SpectrumIndex <= last || len(curve.Hmod) == 0 {
					t.Fatal("accepted optimization step contains unordered or empty series")
				}
				last = curve.SpectrumIndex
			}
		}
	})
}

func FuzzParseHistory(f *testing.F) {
	f.Add([]byte(minpackReport))
	f.Add([]byte("Simulation 1:\nvar=2 Sigma=0.1\nC 1.0;\nFinal loss reporting:\nSSE_W=1 SSE_UNW=1 NPRM=1\nCPU time: 0.1\n"))
	fuzzGoldenSeeds(f, "fixtures/py40/history", "test-runs/v2-a-xpack-py40/history")
	f.Fuzz(func(t *testing.T, data []byte) {
		report := ParseHistoryReport(data)
		if report == nil {
			return
		}
		fuzzJSON(t, report)
		covariance, err := ParseHistoryCovarianceData("history", data, report.Nprm, &report.SSEW)
		if err != nil || covariance == nil {
			return
		}
		fuzzJSON(t, covariance)
		if len(covariance.Values) != report.Nprm || len(covariance.Sigmas) != report.Nprm {
			t.Fatal("covariance arrays do not match NPRM")
		}
	})
}

func FuzzParseWeightRecords(f *testing.F) {
	f.Add([]byte("! weights\n1\n2.5D-1\n,\n0.0\n"))
	fuzzGoldenSeeds(f, "fixtures/py40/weight", "fixtures/lc-fl/weight")
	f.Fuzz(func(t *testing.T, data []byte) {
		values, _ := ParseWeightRecords("weight", data)
		for _, weight := range values {
			if !finite(weight) {
				t.Fatal("accepted a nonfinite weight")
			}
		}
	})
}
