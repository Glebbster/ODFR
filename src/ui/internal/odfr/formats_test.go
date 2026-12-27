package odfr

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func jsonRoundTrip[T any](t *testing.T, model *T) *T {
	t.Helper()
	data, err := json.Marshal(model)
	if err != nil {
		t.Fatal(err)
	}
	var result T
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	return &result
}

func requireBytes(t *testing.T, expected []byte, actual []byte, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(expected, actual) {
		for i := 0; i < min(len(expected), len(actual)); i++ {
			if expected[i] != actual[i] {
				t.Fatalf("first byte difference at %d: want %q; got %q", i, expected[i:min(len(expected), i+45)], actual[i:min(len(actual), i+45)])
			}
		}
		t.Fatalf("byte lengths differ: want %d, got %d", len(expected), len(actual))
	}
}

func TestNamRecordsAndEncoding(t *testing.T) {
	source, err := encode("TaskA\r\n'input odf.par', \"out,odf.par\", 1 ! task comment\r\n"+
		"'Input/углеродник''s.par', 'out.par',\r\n\t \"input.esr\" 'x.dat' 2\r\n"+
		"TaskB\r\nbase.par out.par 1\r\na.par b.par c.esr d.dat 0\r\nend ! terminator\r\n\u0098\r\n", Windows1251)
	if err != nil {
		t.Fatal(err)
	}
	nam, err := ParseNam("test.nam", source)
	if err != nil {
		t.Fatal(err)
	}
	if len(nam.Tasks) != 2 || nam.Tasks[0].Spectra[0].ParIn != "Input/углеродник's.par" || nam.Encoding != Windows1251 {
		t.Fatalf("unexpected NAM: %+v", nam.Tasks)
	}
	cloned := jsonRoundTrip(t, nam)
	got, err := MarshalNam(cloned)
	requireBytes(t, source, got, err)
	cloned.Tasks[0].Spectra[0].SpecOut = "outputs/углеродник, 'it2'.dat"
	got, err = MarshalNam(cloned)
	replacement, _ := encode("'outputs/углеродник, ''it2''.dat'", Windows1251)
	requireBytes(t, bytes.Replace(source, []byte("'x.dat'"), replacement, 1), got, err)
	cloned.Tasks[0].Spectra[0].SpecOut = "cannot encode 😃"
	if _, err := MarshalNam(cloned); err == nil {
		t.Fatal("expected encoding error")
	}
	longName := strings.Repeat("x", MaxPath)
	cloned.Tasks[0].Spectra[0].SpecOut = longName
	got, err = MarshalNam(cloned)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := ParseNam("long.nam", got)
	if err != nil || parsed.Tasks[0].Spectra[0].SpecOut != longName {
		t.Fatalf("long path failed: %v", err)
	}
	cloned.Tasks[0].Spectra[0].SpecOut = longName + "x"
	if _, err := MarshalNam(cloned); err == nil {
		t.Fatal("expected long path error")
	}
}

func TestParStructuralEditingAndProvenance(t *testing.T) {
	par := &ParFile{Kcontrol: 3, KeyCov: 2, Nfld: 512, B0: 3300, Sites: make([]SiteParams, 5)}
	par.Sites[0].W = [3]ParamVal{{Value: 1}, {Value: 1}, {Value: 1}}
	par.Sites[0].AddNuclei = []AddNucleus{{In2: 1, APl: ParamVal{Value: 5}, APr: ParamVal{Value: 2}}}
	source, err := MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	source = bytes.ReplaceAll(source, []byte("\n"), []byte("\r\n"))
	source = bytes.Replace(source, []byte("1 0 1 0 1 0 0 0"), []byte("2*1 0 1 0 1 0 0 0"), 1)
	// Use a shape-preserving list-directed repetition in the Lorentz row.
	source = bytes.Replace(source, []byte("2*1 0 1 0 1 0 0 0"), []byte("1 0 1 0 1 3*0"), 1)
	source = append(source, []byte("Unknown trailing record\r\n\x00")...)
	parsed, err := ParsePar("many.par", source)
	if err != nil {
		t.Fatal(err)
	}
	if len(parsed.Sites) != 5 || parsed.Sites[0].AddNuclei[0].APl.Value != 5 {
		t.Fatalf("unexpected PAR %+v", parsed)
	}
	cloned := jsonRoundTrip(t, parsed)
	got, err := MarshalPar(cloned)
	requireBytes(t, source, got, err)
	cloned.Kcontrol = 2
	cloned.Sites[0].Lbl.Flag = 10
	got, err = MarshalPar(cloned)
	want := bytes.Replace(source, []byte("3 0 2"), []byte("2 0 2"), 1)
	want = bytes.Replace(want, []byte("1 0 1 0 1 3*0"), []byte("1 0 1 0 1 0 0 10"), 1)
	requireBytes(t, want, got, err)
	cloned.Sites[0].AddNuclei = append(cloned.Sites[0].AddNuclei, AddNucleus{In2: 2, APr: ParamVal{Value: 7}})
	got, err = MarshalPar(cloned)
	if err != nil {
		t.Fatal(err)
	}
	again, err := ParsePar("added.par", got)
	if err != nil || len(again.Sites[0].AddNuclei) != 2 || again.Sites[0].AddNuclei[1].APr.Value != 7 || !bytes.HasSuffix(got, []byte("Unknown trailing record\r\n\x00")) {
		t.Fatalf("inserted nucleus failed: %v", err)
	}
	again.Sites[0].AddNuclei = again.Sites[0].AddNuclei[:1]
	got, err = MarshalPar(again)
	if err != nil {
		t.Fatal(err)
	}
	again, err = ParsePar("deleted.par", got)
	if err != nil || len(again.Sites[0].AddNuclei) != 1 {
		t.Fatalf("deleted nucleus failed: %v", err)
	}
}

func TestParContinuedAndNullRecords(t *testing.T) {
	par := &ParFile{Kcontrol: 3, KeyCov: 2, Nfld: 512, B0: 3300, Sites: []SiteParams{
		{AddNuclei: []AddNucleus{{In2: 1}, {In2: 2}}},
	}}
	source, err := MarshalPar(par)
	if err != nil {
		t.Fatal(err)
	}
	source = bytes.Replace(source, []byte("3 0 2    Kcontrol"), []byte("3 0\n2    Kcontrol"), 1)
	source = bytes.Replace(source, []byte("2 1 2    number of additional nuclei"), []byte("2 1\n2    number of additional nuclei"), 1)
	source = bytes.Replace(source, []byte("0 0 0    XTOL"), []byte("0 /    XTOL"), 1)
	parsed, err := ParsePar("continued.par", source)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.KeyCov != 2 || len(parsed.Sites[0].AddNuclei) != 2 {
		t.Fatalf("unexpected continuation model: %+v", parsed)
	}
	got, err := MarshalPar(jsonRoundTrip(t, parsed))
	requireBytes(t, source, got, err)
	parsed.Ftol = 0.1
	parsed.Sites[0].AddNuclei = parsed.Sites[0].AddNuclei[:1]
	got, err = MarshalPar(parsed)
	if err != nil {
		t.Fatal(err)
	}
	again, err := ParsePar("continued.par", got)
	if err != nil || again.Ftol != parsed.Ftol || len(again.Sites[0].AddNuclei) != 1 {
		t.Fatalf("changed continuation record failed: %v", err)
	}
}

func TestSiteFormatAndParse(t *testing.T) {
	site1 := SiteParams{
		In2:         2,
		Gamman:      0,
		Nort:        1,
		KeyLib:      0,
		Ipdf:        0,
		Ipt:         0,
		Itw:         1,
		Ist:         0,
		Cgtol:       1e-3,
		Nstep:       1000,
		Basis:       [5]int{80, 41, 20, 8, 2},
		NonBrownian: [3]int{0, 0, 0},
		Shift:       ParamVal{Value: 7.442225278130, Flag: 1},
		Phase:       ParamVal{Value: 0, Flag: 0},
		Content:     ParamVal{Value: 54.141862196730, Flag: 1},
		Gib0:        ParamVal{Value: 3.038300240511, Flag: 1},
		W:           [3]ParamVal{{Value: 4.087175094161, Flag: 1}, {Value: 4.087175094161, Flag: 5}, {Value: 4.087175094161, Flag: 1}},
		G:           [3]ParamVal{{Value: 2.007138006482, Flag: 0}, {Value: 2.009865020642, Flag: 0}, {Value: 2.002463007919, Flag: 0}},
		A:           [3]ParamVal{{Value: 8.270886228481, Flag: 0}, {Value: 4.530150082818, Flag: 0}, {Value: 35.290055263826, Flag: 0}},
		D:           [3]ParamVal{{Value: 3.184290e6, Flag: 2}, {Value: 3.184290e6, Flag: 5}, {Value: 3.184290e6, Flag: 5}},
		AddNuclei:   []AddNucleus{},
	}

	site4 := SiteParams{
		SiteType:    1,
		In2:         2,
		Gamman:      0.0015,
		Nort:        40,
		KeyLib:      0,
		Ipdf:        0,
		Ipt:         1,
		Itw:         1,
		Ist:         0,
		Cgtol:       1e-3,
		Nstep:       1000,
		Basis:       [5]int{80, 41, 20, 8, 2},
		NonBrownian: [3]int{0, 0, 0},
		Shift:       ParamVal{Value: 7.442225278130, Flag: 91},
		Phase:       ParamVal{Value: 0, Flag: 0},
		Content:     ParamVal{Value: 54.657214333240, Flag: 1},
		Gib0:        ParamVal{Value: 0.2, Flag: 1},
		W:           [3]ParamVal{{Value: 6.662529167458, Flag: 1}, {Value: 6.662529167458, Flag: 5}, {Value: 6.662529167458, Flag: 1}},
		G:           [3]ParamVal{{Value: 2.007138006482, Flag: 0}, {Value: 2.009865020642, Flag: 0}, {Value: 2.002463007919, Flag: 0}},
		A:           [3]ParamVal{{Value: 8.270886228481, Flag: 0}, {Value: 4.530150082818, Flag: 0}, {Value: 35.290055263826, Flag: 0}},
		D:           [3]ParamVal{{Value: 7.784550e7, Flag: 2}, {Value: 7.784550e7, Flag: 5}, {Value: 7.784550e7, Flag: 5}},
		Pot1:        [3]ParamVal{{Value: 23.4, Flag: 0}},
		Angles:      [3]ParamVal{{Value: 10, Flag: 0}, {Value: -5.5, Flag: 1}, {Value: 20, Flag: 0}},
		AddNuclei: []AddNucleus{
			{In2: 1, APl: ParamVal{Value: 12.5, Flag: 1}, APr: ParamVal{Value: 4.25, Flag: 0}, Eq: 2},
			{In2: 2, APl: ParamVal{Value: 3.1, Flag: 91}, APr: ParamVal{Value: 1.4, Flag: 5}, Eq: 3},
		},
	}

	t.Run("round-trip site 1 triplet", func(t *testing.T) {
		text, err := FormatSite(site1, false)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(text, "\r") || strings.HasSuffix(text, "\n") {
			t.Fatalf("expected trimmed LF output, got %q", text)
		}
		if strings.Contains(text, "ItypeSite") {
			t.Fatalf("did not expect ItypeSite in site 1 output: %s", text)
		}
		if lines := strings.Split(text, "\n"); len(lines) != 24 {
			t.Fatalf("expected 24 lines for site 1, got %d", len(lines))
		}
		got, err := ParseSite(text)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*got, site1) {
			t.Fatalf("site 1 round-trip mismatch:\nwant %+v\ngot  %+v", site1, *got)
		}
	})

	t.Run("round-trip site 4 with SiteType flag=91 and AddNuclei", func(t *testing.T) {
		text, err := FormatSite(site4, true)
		if err != nil {
			t.Fatal(err)
		}
		lines := strings.Split(text, "\n")
		if len(lines) != 27 || !strings.HasPrefix(lines[0], "1    ItypeSite") {
			t.Fatalf("unexpected formatted site 4 header/length (%d lines): %q", len(lines), lines[0])
		}
		got, err := ParseSite(text)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*got, site4) {
			t.Fatalf("site 4 round-trip mismatch:\nwant %+v\ngot  %+v", site4, *got)
		}

		// Without SiteType, SiteType defaults to 0 while all other fields round-trip.
		textNoType, err := FormatSite(site4, false)
		if err != nil {
			t.Fatal(err)
		}
		gotNoType, err := ParseSite(textNoType)
		if err != nil {
			t.Fatal(err)
		}
		wantNoType := site4
		wantNoType.SiteType = 0
		if !reflect.DeepEqual(*gotNoType, wantNoType) {
			t.Fatalf("site 4 without SiteType mismatch:\nwant %+v\ngot  %+v", wantNoType, *gotNoType)
		}

		// Finite-number validation on FormatSite.
		bad := site1
		bad.D[0].Value = math.NaN()
		if _, err := FormatSite(bad, false); err == nil {
			t.Fatal("expected FormatSite to reject NaN")
		}
		bad.D[0].Value = math.Inf(1)
		if _, err := FormatSite(bad, true); err == nil {
			t.Fatal("expected FormatSite to reject Inf")
		}
	})

	realSite1 := strings.Join([]string{
		" 2     0.000000   twice the nuclear spin [in2], gamman",
		" 0     number of additinal nuclea",
		" 1    0   NORT, keyLib",
		" 0     0   diffusion model,number of potential terms",
		" 1     0   Lorentz frame,number of sites for jumps",
		" 1.0E-03     1000   error tolerance [cgtol],number of Lanczos/CG steps",
		"           80          41          20           8           2",
		"  0    0    0   non-Brownian flags ml,mxy,mzz",
		"        flag",
		"  7.442225278130  1   0.000000000000  0  54.141862196730  1  Shift, phase, content",
		"  3.038300240511  1   0.000000000000  0   0.000000000000  0   0.000000000000  0  gib0,gib2,gibX",
		"  4.087175094161  1   4.087175094161  5   4.087175094161  1   0.000000000000  0  Lorentz width,rsv",
		"  2.007138006482  0   2.009865020642  0   2.002463007919  0   g-values",
		"  8.270886228481  0   4.530150082818  0  35.290055263826  0   A-values",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   magnetic tilt [alm,bem,gam]",
		"    3.184290E+06  2     3.184290E+06  5     3.184290E+06  5   diffusion tensor [dx,dy,dz]",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   diffusion tilt [ald,bed,gad]",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   [pml,pmxy,pmzz]",
		"         0.00000  0          0.00000  0          0.00000  0   jumps [djf]),(djfprp),(oss)",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   potentials (2,0),(2,2),(4,0)",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   potentials (4,2),(4,4),dlam",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   librations",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   librations",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   rsrv,psi,rsrv",
	}, "\n")

	realSite4 := strings.Join([]string{
		"           0",
		" 2     0.000000   twice the nuclear spin [in2], gamman",
		" 0     number of additinal nuclea",
		" 1    0   NORT, keyLib",
		" 0     0   diffusion model,number of potential terms",
		" 1     0   Lorentz frame,number of sites for jumps",
		" 1.0E-03     1000   error tolerance [cgtol],number of Lanczos/CG steps",
		"           80          41          20           8           2",
		"  0    0    0   non-Brownian flags ml,mxy,mzz",
		"        flag",
		"  7.442225278130 91   0.000000000000  0  54.657214333240  1  Shift, phase, content",
		"  0.200000000000  1   0.000000000000  0   0.000000000000  0   0.000000000000  0  gib0,gib2,gibX",
		"  6.662529167458  1   6.662529167458  5   6.662529167458  1   0.000000000000  0  Lorentz width,rsv",
		"  2.007138006482  0   2.009865020642  0   2.002463007919  0   g-values",
		"  8.270886228481  0   4.530150082818  0  35.290055263826  0   A-values",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   magnetic tilt [alm,bem,gam]",
		"    7.784550E+07  2     7.784550E+07  5     7.784550E+07  5   diffusion tensor [dx,dy,dz]",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   diffusion tilt [ald,bed,gad]",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   [pml,pmxy,pmzz]",
		"         0.00000  0          0.00000  0          0.00000  0   jumps [djf]),(djfprp),(oss)",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   potentials (2,0),(2,2),(4,0)",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   potentials (4,2),(4,4),dlam",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   librations",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   librations",
		"  0.000000000000  0   0.000000000000  0   0.000000000000  0   rsrv,psi,rsrv",
	}, "\n")

	t.Run("real par site blocks with and without ItypeSite", func(t *testing.T) {
		got1, err := ParseSite(realSite1)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*got1, site1) {
			t.Fatalf("real site 1 mismatch:\nwant %+v\ngot  %+v", site1, *got1)
		}

		// Bare leading `0` line followed by `2 0.000000` must parse as SiteType=0, In2=2, Gamman=0
		// rather than misparsing `0` + `2` as (in2, gamman).
		got4, err := ParseSite(realSite4)
		if err != nil {
			t.Fatal(err)
		}
		if got4.SiteType != 0 || got4.In2 != 2 || got4.Gamman != 0 || got4.Shift.Flag != 91 || got4.D[0].Value != 7.784550e7 {
			t.Fatalf("real site 4 misparsed: %+v", got4)
		}

		// With SiteType=1, CRLF, leading/trailing blank lines, comments, and extra trailing line.
		withExtras := "\r\n! copied from py40\r\n" +
			strings.Replace(strings.ReplaceAll(realSite4, "\n", "\r\n"), "           0", "           1 ! site type", 1) +
			"\r\n\r\n0   ! next site start\r\n"
		gotExtras, err := ParseSite(withExtras)
		if err != nil {
			t.Fatal(err)
		}
		if gotExtras.SiteType != 1 || gotExtras.In2 != 2 || gotExtras.Gamman != 0 || gotExtras.Shift.Flag != 91 {
			t.Fatalf("site with SiteType=1 and extras misparsed: %+v", gotExtras)
		}
	})

	t.Run("full par file parses into first site", func(t *testing.T) {
		fullSingle := strings.Join([]string{
			" 3     0     3   Kcontrol, keyiparm, keyCov",
			"18     1   number of var, number of sites",
			"1024   1   number of points, NumAve",
			" 1    10   key for exp.spectr,key for calc.spectr",
			"    0.0  1.00000 4   Shift for exp.spectr, exp.noise, weighted/unweighted",
			" 3355.5  -85.0   94.0   B0, fieldi, fieldf",
			" 1.0E-05   1.0E-05   1.0E-06   (XTOL),(FTOL),gradient(GTOL)",
			realSite1,
		}, "\n")
		got, err := ParseSite(fullSingle)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*got, site1) {
			t.Fatalf("full single-site PAR mismatch:\nwant %+v\ngot  %+v", site1, *got)
		}

		// Also verify multi-site PAR and omitted KeyCov (2 header ints on line 1).
		par := &ParFile{
			Kcontrol: 2, KeyIparm: 0, Nfld: 512, Naver: 1,
			KeySpExp: 1, KeySpCalc: 1, Rmsn: 1, B0: 3350, FieldI: -80, FieldF: 80,
			Xtol: 1e-5, Ftol: 1e-5, Gtol: 1e-6,
			Sites: []SiteParams{site1, site4},
		}
		raw, err := MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		gotMulti, err := ParseSite(string(raw))
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*gotMulti, site1) {
			t.Fatalf("full multi-site PAR mismatch:\nwant %+v\ngot  %+v", site1, *gotMulti)
		}
		omittedKeyCov := strings.Replace(fullSingle, " 3     0     3   Kcontrol", " 3     0   Kcontrol", 1)
		gotOmitted, err := ParseSite(omittedKeyCov)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*gotOmitted, site1) {
			t.Fatalf("full PAR with omitted KeyCov mismatch:\nwant %+v\ngot  %+v", site1, *gotOmitted)
		}

		// Bare site block with 7 AddNuclei and no trailing comments must NOT be misread as a full PAR.
		manyNuclei := site1
		manyNuclei.AddNuclei = make([]AddNucleus, 7)
		for i := range manyNuclei.AddNuclei {
			manyNuclei.AddNuclei[i] = AddNucleus{In2: 1, APl: ParamVal{Value: float64(i + 1)}, APr: ParamVal{Value: 0.5}, Eq: 1}
		}
		formattedMany, err := FormatSite(manyNuclei, false)
		if err != nil {
			t.Fatal(err)
		}
		var bareLines []string
		for _, line := range strings.Split(formattedMany, "\n") {
			if idx := strings.Index(line, "    "); idx > 0 {
				line = line[:idx]
			}
			bareLines = append(bareLines, line)
		}
		gotMany, err := ParseSite(strings.Join(bareLines, "\n"))
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(*gotMany, manyNuclei) {
			t.Fatalf("site with 7 AddNuclei misparsed:\nwant %+v\ngot  %+v", manyNuclei, *gotMany)
		}
	})

	t.Run("Fortran D exponents", func(t *testing.T) {
		withD := strings.ReplaceAll(realSite1, "3.184290E+06", "3.184290D+06")
		withD = strings.Replace(withD, "1.0E-03", "1.0d-03", 1)
		withD = strings.Replace(withD, "2     0.000000", "2     2.5D-04", 1)
		got, err := ParseSite(withD)
		if err != nil {
			t.Fatal(err)
		}
		if got.D[0].Value != 3.184290e6 || got.D[2].Value != 3.184290e6 || got.Cgtol != 1e-3 || got.Gamman != 2.5e-4 {
			t.Fatalf("unexpected Fortran D values: D=%+v cgtol=%g gamman=%g", got.D, got.Cgtol, got.Gamman)
		}

		// Leading ItypeSite followed by D-exponent gamman on line 2.
		withDType := "0\n" + withD
		gotType, err := ParseSite(withDType)
		if err != nil {
			t.Fatal(err)
		}
		if gotType.SiteType != 0 || gotType.In2 != 2 || gotType.Gamman != 2.5e-4 || gotType.D[0].Value != 3.184290e6 {
			t.Fatalf("unexpected Fortran D values with ItypeSite: %+v", gotType)
		}
	})

	t.Run("rejects invalid and truncated inputs", func(t *testing.T) {
		site1Lines := strings.Split(realSite1, "\n")
		site4Lines := strings.Split(realSite4, "\n")
		badNuclei := strings.Replace(realSite1, " 0     number of additinal nuclea", " 2 1 1", 1) + "\n10.0 0 5.0 0 1\n"
		corruptLine2 := strings.Replace(realSite4, " 2     0.000000", " 2     notanumber", 1)
		corruptG := strings.Replace(realSite1, "2.007138006482", "garbage", 1)
		nanG := strings.Replace(realSite1, "2.007138006482", "NaN", 1)

		cases := []struct {
			name  string
			input string
		}{
			{"empty", ""},
			{"blank and comments only", "  \n! comment\n\t\r\n"},
			{"non-numeric garbage", "not a par file\nhello world\n"},
			{"truncated site 1", strings.Join(site1Lines[:10], "\n")},
			{"truncated site 2", strings.Join(site4Lines[:len(site4Lines)-1], "\n")},
			{"truncated additional nuclei", badNuclei},
			{"corrupt line 2 after ItypeSite", corruptLine2},
			{"non-numeric parameter value", corruptG},
			{"non-finite NaN parameter", nanG},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				if got, err := ParseSite(tc.input); err == nil {
					t.Fatalf("expected error for %s, got %+v", tc.name, got)
				}
			})
		}
	})
}

func TestOdfConversionAndRetention(t *testing.T) {
	source := []byte("4  ! drop odd m\r\n1 10D0 3000\r\nODF site\r\n2 0\r\nAn0 Fl An1 Fl An2 Fl\r\n1 0\r\n2 1   3 1\r\n 4 2\r\nextra notes\r\n")
	odf, err := ParseOdf("conversion.par", source, 2, 1)
	if err != nil {
		t.Fatal(err)
	}
	cloned := jsonRoundTrip(t, odf)
	got, err := MarshalOdf(cloned)
	requireBytes(t, source, got, err)
	cloned.Sites[0].Rows[1].Coefficients[2].Value = 5
	got, err = MarshalOdf(cloned)
	requireBytes(t, bytes.Replace(source, []byte(" 4 2"), []byte(" 5 2"), 1), got, err)
	counts := RecomputeFileNprm(nil, cloned)
	if counts.Nprm4 != 2 {
		t.Fatalf("expected 2 even-m variables, got %+v", counts)
	}
}

func TestSpectrumTables(t *testing.T) {
	source := []byte("ODFR5, x.esr, x.par, D.par\nMINPACK returned: sample\n" +
		"C SSE_W= 1.0D-01 SSE_UNW= 2.0E-01 RED_W= 1.0-002 RED_UNW= .2\n" +
		"C Spectrum= 3 NPTS= 3 SSE_W_SP= 0.1 SSE_UNW_SP= 0.2\n" +
		"Eff. g: 2 3 4\nEff. A: 5 6 7\nHexp, Sexp, Hmod, Smod\n" +
		"100, 1, 200, 4, 1, 3\n101, 2, 201, 5, 2, 3\n" +
		",, 202, 6, 3, 3\n102,3,,,\n103,4,,,\n")
	value, err := ParseODFRDat("out.dat", source)
	if err != nil {
		t.Fatal(err)
	}
	if len(value.Hexp) != 4 || len(value.Hmod) != 3 || !reflect.DeepEqual(value.Components, [][]float64{{1, 2, 3}, {3, 3, 3}}) ||
		value.SpectrumIndex != 3 || value.Metadata["sse_w"] != 0.1 || value.Metadata["red_w"] != 0.01 || value.Metadata["fit_status"] != "sample" {
		t.Fatalf("unexpected DAT: %+v", value)
	}
	stepSource := []byte("# iteration 2\n# evaluation 6\n# SSE_W 1E+001\n# SSE_UNW 2E+001\n" +
		"# x_optimizer 1E+000 2E+000\n# spectrum field model\n1 200 1\n2 201 2\n2 202 3\n# complete\r\n \n")
	step, err := ParseOptimizationStep("step_000004.dat", stepSource)
	if err != nil {
		t.Fatal(err)
	}
	if step.Index != 4 || step.Iteration != 2 || step.Evaluations != 6 || len(step.Spectra) != 2 || len(step.Spectra[1].Hmod) != 2 || step.Metadata["sse_w"] != 10.0 {
		t.Fatalf("unexpected step %+v", step)
	}
	if _, err := ParseOptimizationStep("step_000004.dat", bytes.TrimSuffix(stepSource, []byte("# complete\r\n \n"))); !errors.Is(err, ErrIncompleteStep) {
		t.Fatalf("expected incomplete before completion marker, got %v", err)
	}
}

func TestESRReadAndOversampling(t *testing.T) {
	source := []byte("instrument\nSpectr:\n5,2\n5,6\n6,-1\n0,100\n")
	spectrum, err := ParseESR("example.esr", source, 0, -1)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(spectrum.Hexp, []float64{5, 6}) || !reflect.DeepEqual(spectrum.Sexp, []float64{-4, 1}) {
		t.Fatalf("unexpected ESR: %+v", spectrum)
	}
	spectrum, err = ParseESR("shifted.esr", source, 1, 1)
	if err != nil || !reflect.DeepEqual(spectrum.Hexp, []float64{4, 4, 5, -1}) {
		t.Fatalf("Fortran first-pair comparison differs: %+v %v", spectrum, err)
	}
	var data strings.Builder
	data.WriteString("Spectr:\n")
	for i := 1; i <= 4096; i++ {
		fmt.Fprintf(&data, "%d %d\n", i, i)
	}
	spectrum, err = ParseESR("oversampled.esr", []byte(data.String()), 0, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(spectrum.Hexp) != 2049 || spectrum.Hexp[1] != 3 || spectrum.Hexp[2047] != 4095 || spectrum.Hexp[2048] != 4096 {
		t.Fatalf("incorrect re-read stride, len=%d", len(spectrum.Hexp))
	}
}

// ODFR_GOLDEN_DIR points to the task artifact directory containing untouched
// fixtures/ and test-runs/reference-* generated directly by ODFR5_serial.
func TestFortranGolden(t *testing.T) {
	root := os.Getenv("ODFR_GOLDEN_DIR")
	if root == "" {
		t.Skip("set ODFR_GOLDEN_DIR to run the real ODFR5 fixtures")
	}
	for _, name := range []string{"smoke", "hgo", "lc-fl", "py40"} {
		t.Run(name, func(t *testing.T) {
			fixture := filepath.Join(root, "fixtures", name)
			reference := filepath.Join(root, "test-runs", "reference-"+name)
			nam, err := ReadNam(filepath.Join(fixture, "namODFR.nam"))
			if err != nil {
				t.Fatal(err)
			}
			got, err := MarshalNam(jsonRoundTrip(t, nam))
			requireBytes(t, nam.Source, got, err)
			for _, task := range nam.Tasks {
				var pars []*ParFile
				for _, spec := range task.Spectra {
					par, err := ReadPar(filepath.Join(fixture, spec.ParIn))
					if err != nil {
						t.Fatal(err)
					}
					pars = append(pars, par)
					got, err := MarshalPar(jsonRoundTrip(t, par))
					requireBytes(t, par.Source, got, err)
					edited := jsonRoundTrip(t, par)
					edited.Kcontrol = (par.Kcontrol + 1) % 4
					got, err = MarshalPar(edited)
					if err != nil {
						t.Fatal(err)
					}
					model, err := ParsePar(edited.Path, got)
					if err != nil || model.Kcontrol != edited.Kcontrol {
						t.Fatalf("edited PAR control: %v", err)
					}
					// The independently generated result uses the first PAR
					// ShiftExp and keySpExp for the whole task.
					exp, err := ReadESR(filepath.Join(fixture, spec.SpecIn), pars[0].ShiftExp, pars[0].KeySpExp)
					if err != nil {
						t.Fatal(err)
					}
					finish, err := ReadODFRDat(filepath.Join(reference, spec.SpecOut))
					if err != nil {
						t.Fatal(err)
					}
					if len(exp.Hexp) != len(finish.Hexp) || len(finish.Hmod) == 0 {
						t.Fatalf("%s: expected %d experimental rows and modeled data, got exp %d model %d", spec.SpecOut, len(exp.Hexp), len(finish.Hexp), len(finish.Hmod))
					}
					compareExperimental(t, exp, finish)
					if len(par.Sites) > 1 && len(par.Sites) != len(finish.Components) {
						t.Fatalf("%s: sites %d and model components %d differ", spec.SpecOut, len(par.Sites), len(finish.Components))
					}
					output, err := ReadPar(filepath.Join(reference, spec.ParOut))
					if err != nil {
						t.Fatal(err)
					}
					got, err = MarshalPar(jsonRoundTrip(t, output))
					requireBytes(t, output.Source, got, err)
				}
				for i, path := range []string{filepath.Join(fixture, task.OdfIn), filepath.Join(reference, task.OdfOut)} {
					read := ReadOdf
					if i == 1 {
						read = ReadResultOdf
					}
					odf, err := read(path, task.Spectra[0].OdfType, len(pars[0].Sites))
					if err != nil {
						t.Fatal(err)
					}
					got, err := MarshalOdf(jsonRoundTrip(t, odf))
					requireBytes(t, odf.Source, got, err)
				}
				if name == "lc-fl" && len(pars) != 14 || name == "py40" && len(pars[0].Sites) != 4 {
					t.Fatalf("wrong staged fixture shape: spectra %d sites %d", len(pars), len(pars[0].Sites))
				}
			}
		})
	}
	for _, sample := range []struct {
		name      string
		decimated int
	}{
		{"oversampled-esr", 2049},
		{"oversampled-odd-esr", 2050},
	} {
		t.Run(sample.name, func(t *testing.T) {
			folder := filepath.Join(root, "test-runs", "reference-"+sample.name)
			if _, err := os.Stat(filepath.Join(folder, "smoke_out.dat")); errors.Is(err, os.ErrNotExist) {
				t.Skip("optional 4096-point direct Fortran reference is missing")
			}
			par, err := ReadPar(filepath.Join(folder, "ODFR4.par"))
			if err != nil {
				t.Fatal(err)
			}
			exp, err := ReadESR(filepath.Join(folder, "smoke.esr"), par.ShiftExp, par.KeySpExp)
			if err != nil {
				t.Fatal(err)
			}
			finish, err := ReadODFRDat(filepath.Join(folder, "smoke_out.dat"))
			if err != nil {
				t.Fatal(err)
			}
			if len(exp.Hexp) != sample.decimated {
				t.Fatalf("unexpected decimated length: %d", len(exp.Hexp))
			}
			compareExperimental(t, exp, finish)
		})
	}
}

func compareExperimental(t *testing.T, exp, finish *Spectrum) {
	t.Helper()
	if len(exp.Hexp) != len(finish.Hexp) {
		t.Fatalf("%s: ESR and DAT experimental row counts differ: Go %d Fortran %d", finish.Path, len(exp.Hexp), len(finish.Hexp))
	}
	for j := range exp.Hexp {
		if math.Abs(exp.Hexp[j]-finish.Hexp[j]) > 5.1e-5 ||
			math.Abs(exp.Sexp[j]-finish.Sexp[j]) > 5.1e-5*math.Abs(exp.Sexp[j])+1e-12 {
			t.Fatalf("%s: ESR and DAT experiment differ at point %d: go (%g, %g) Fortran (%g, %g)",
				finish.Path, j+1, exp.Hexp[j], exp.Sexp[j], finish.Hexp[j], finish.Sexp[j])
		}
	}
}
