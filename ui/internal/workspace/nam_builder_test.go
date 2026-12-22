package workspace

import (
	"bytes"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func writeBuilderEsr(t *testing.T, dir, name string, low, high, freq float64) {
	t.Helper()
	var b strings.Builder
	b.WriteString("# test ESR\n")
	if freq > 0 {
		fmt.Fprintf(&b, "Freq. = %.6f\n", freq)
	}
	b.WriteString("Spectr:\n")
	const n = 32
	step := (high - low) / float64(n-1)
	for i := range n {
		fmt.Fprintf(&b, "%.4f 0.01\n", low+float64(i)*step)
	}
	makeFile(t, dir, name, b.String())
}

func TestBuildNamSinglePresetAndOverwriteWithBackup(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "sample.esr", 3280, 3440, 9.42)

	res, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "namODFR.nam",
		OverwriteNam:  false,
		CreateBackup:  true,
		ParSourceMode: "preset",
		ParPreset:     "nitroxide",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:  1,
				OdfIn:  "ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{{
					ParIn: "start.par", ParOut: "res.par", SpecIn: "sample.esr", SpecOut: "res.dat", OdfType: 0,
				}},
			}},
		},
	})
	if err != nil {
		t.Fatalf("BuildNam preset failed: %v", err)
	}
	if len(res.CreatedFiles) != 2 {
		t.Fatalf("expected start.par and ODF.par created, got %v", res.CreatedFiles)
	}
	par, err := odfr.ReadPar(filepath.Join(dir, "start.par"))
	if err != nil || len(par.Sites) != 1 || par.Sites[0].In2 != 2 {
		t.Fatalf("expected nitroxide starter PAR (In2=2), got %+v err=%v", par, err)
	}
	if par.B0 != 3360 || par.FieldI != -80 || par.FieldF != 80 {
		t.Fatalf("expected field window calibrated to [3280, 3440], got B0=%g [%g, %g]", par.B0, par.FieldI, par.FieldF)
	}

	// Refuse overwrite when OverwriteNam=false.
	if _, err := BuildNam(BuildNamRequest{
		Dir: dir, NamFilename: "namODFR.nam", OverwriteNam: false,
		Nam: odfr.NamFile{Tasks: []odfr.NamTask{{
			Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par",
			Spectra: []odfr.NamSpectrum{{ParIn: "start.par", ParOut: "res.par", SpecIn: "sample.esr", SpecOut: "res.dat"}},
		}}},
	}); err == nil {
		t.Fatal("expected overwrite refusal when OverwriteNam=false")
	}

	// Overwrite with CreateBackup=true creates .bak preserving original bytes.
	originalNam, err := os.ReadFile(filepath.Join(dir, "namODFR.nam"))
	if err != nil {
		t.Fatal(err)
	}
	updated, err := BuildNam(BuildNamRequest{
		Dir: dir, NamFilename: "namODFR.nam", OverwriteNam: true, CreateBackup: true,
		Nam: odfr.NamFile{Tasks: []odfr.NamTask{{
			Index: 1, OdfIn: "ODF.par", OdfOut: "Result_ODF/ODFres.par",
			Spectra: []odfr.NamSpectrum{{ParIn: "start.par", ParOut: "Result_params/sample.par", SpecIn: "sample.esr", SpecOut: "Result_data/sample.dat"}},
		}}},
	})
	if err != nil {
		t.Fatalf("BuildNam overwrite failed: %v", err)
	}
	if updated.Backup != "namODFR.nam.bak" {
		t.Fatalf("expected namODFR.nam.bak, got %q", updated.Backup)
	}
	backupBytes, err := os.ReadFile(filepath.Join(dir, updated.Backup))
	if err != nil || !bytes.Equal(backupBytes, originalNam) {
		t.Fatalf("backup did not preserve original NAM bytes: err=%v", err)
	}
}

func TestBuildNamSeriesClonesBaseParWithoutTouchingExistingOrPsi(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "000.esr", 3270, 3450, 9.42)
	writeBuilderEsr(t, dir, "010.esr", 3270, 3450, 9.42) // identical grid -> KeyIparm=0
	writeBuilderEsr(t, dir, "020.esr", 3200, 3500, 9.42) // different grid -> KeyIparm=1

	baseSite, err := starterSite("nitroxide")
	if err != nil {
		t.Fatal(err)
	}
	baseSite.Angles[1].Value = 17.5 // psi must stay untouched when cloned
	basePar := starterPar(baseSite, 3360, -90, 90, 0)
	baseBytes, err := odfr.MarshalPar(basePar)
	if err != nil {
		t.Fatal(err)
	}
	makeFile(t, dir, "000.par", string(baseBytes))

	res, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "nam_series.nam",
		OverwriteNam:  false,
		ParSourceMode: "template",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:  1,
				OdfIn:  "ODF.par",
				OdfOut: "Result_ODF/ODFres.par",
				Spectra: []odfr.NamSpectrum{
					{ParIn: "000.par", ParOut: "Result_params/000.par", SpecIn: "000.esr", SpecOut: "Result_data/000.dat", OdfType: 2},
					{ParIn: "010.par", ParOut: "Result_params/010.par", SpecIn: "010.esr", SpecOut: "Result_data/010.dat", OdfType: 2},
					{ParIn: "020.par", ParOut: "Result_params/020.par", SpecIn: "020.esr", SpecOut: "Result_data/020.dat", OdfType: 2},
				},
			}},
		},
	})
	if err != nil {
		t.Fatalf("BuildNam series failed: %v", err)
	}
	if len(res.CreatedFiles) != 3 { // 010.par, 020.par, ODF.par
		t.Fatalf("expected 3 created files (010.par, 020.par, ODF.par), got %v", res.CreatedFiles)
	}

	// Existing 000.par MUST NOT be modified.
	afterBase, err := os.ReadFile(filepath.Join(dir, "000.par"))
	if err != nil || !bytes.Equal(afterBase, baseBytes) {
		t.Fatal("existing master 000.par was modified")
	}

	p1, err := odfr.ReadPar(filepath.Join(dir, "010.par"))
	if err != nil || p1.KeyIparm != 0 || p1.Sites[0].Angles[1].Value != 17.5 {
		t.Fatalf("010.par unexpected: KeyIparm=%d psi=%g err=%v", p1.KeyIparm, p1.Sites[0].Angles[1].Value, err)
	}
	p2, err := odfr.ReadPar(filepath.Join(dir, "020.par"))
	if err != nil || p2.KeyIparm != 1 || p2.B0 != 3350 || p2.FieldI != -150 || p2.FieldF != 150 || p2.Sites[0].Angles[1].Value != 17.5 {
		t.Fatalf("020.par unexpected: KeyIparm=%d B0=%g [%g,%g] psi=%g err=%v", p2.KeyIparm, p2.B0, p2.FieldI, p2.FieldF, p2.Sites[0].Angles[1].Value, err)
	}
	odfData, err := os.ReadFile(filepath.Join(dir, "ODF.par"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := odfr.ParseOdf(filepath.Join(dir, "ODF.par"), odfData, 2, 1); err != nil {
		t.Fatalf("generated ODF.par invalid for OdfType=2: %v", err)
	}
}

func TestBuildNamMultiTaskAndValidationRejectsCollisionsAndTraversal(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "t1.esr", 3280, 3440, 9.4)
	writeBuilderEsr(t, dir, "t2.esr", 3280, 3440, 9.4)

	// Valid 2-task NAM.
	if _, err := BuildNam(BuildNamRequest{
		Dir: dir, NamFilename: "multi", ParSourceMode: "preset", ParPreset: "singlet",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{
				{Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres_t1.par", Spectra: []odfr.NamSpectrum{{ParIn: "t1.par", ParOut: "t1_res.par", SpecIn: "t1.esr", SpecOut: "t1_res.dat"}}},
				{Index: 2, OdfIn: "ODF.par", OdfOut: "ODFres_t2.par", Spectra: []odfr.NamSpectrum{{ParIn: "t2.par", ParOut: "t2_res.par", SpecIn: "t2.esr", SpecOut: "t2_res.dat"}}},
			},
		},
	}); err != nil {
		t.Fatalf("valid 2-task NAM failed: %v", err)
	}
	parsed, err := odfr.ReadNam(filepath.Join(dir, "multi.nam"))
	if err != nil || len(parsed.Tasks) != 2 {
		t.Fatalf("expected 2 tasks in multi.nam, got %+v err=%v", parsed, err)
	}

	// Duplicate output path across tasks must be rejected.
	if _, err := BuildNam(BuildNamRequest{
		Dir: dir, NamFilename: "dup.nam", ParSourceMode: "none",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{
				{Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par", Spectra: []odfr.NamSpectrum{{ParIn: "t1.par", ParOut: "t1_res.par", SpecIn: "t1.esr", SpecOut: "same.dat"}}},
				{Index: 2, OdfIn: "ODF.par", OdfOut: "ODFres_2.par", Spectra: []odfr.NamSpectrum{{ParIn: "t2.par", ParOut: "t2_res.par", SpecIn: "t2.esr", SpecOut: "same.dat"}}},
			},
		},
	}); err == nil || !strings.Contains(err.Error(), "duplicate output") {
		t.Fatalf("expected duplicate output rejection, got %v", err)
	}

	// Path traversal in NAM filename must be rejected.
	if _, err := BuildNam(BuildNamRequest{
		Dir: dir, NamFilename: "../escape.nam", ParSourceMode: "none",
		Nam: odfr.NamFile{Tasks: []odfr.NamTask{
			{Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par", Spectra: []odfr.NamSpectrum{{ParIn: "t1.par", ParOut: "t1_res.par", SpecIn: "t1.esr", SpecOut: "t1_res.dat"}}},
		}},
	}); err == nil {
		t.Fatal("expected path traversal rejection for ../escape.nam")
	}
}

func TestBuildNamRejectsDuplicateGeneratedParAndSupportsSubdirSameBasename(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "roomA/sample.esr", 3280, 3440, 9.42)
	writeBuilderEsr(t, dir, "roomB/sample.esr", 3280, 3440, 9.42)

	// B3: Two spectra sharing one non-existent PAR must be rejected instead of corrupting FileNprm=0.
	if _, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "namODFR.nam",
		ParSourceMode: "preset",
		ParPreset:     "singlet",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:  1,
				OdfIn:  "ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{
					{ParIn: "sample.par", ParOut: "sample_res.par", SpecIn: "roomA/sample.esr", SpecOut: "sample_res.dat", OdfType: 0},
					{ParIn: "sample.par", ParOut: "sample_res_2.par", SpecIn: "roomB/sample.esr", SpecOut: "sample_res_2.dat", OdfType: 0},
				},
			}},
		},
	}); err == nil || !strings.Contains(err.Error(), "already assigned") {
		t.Fatalf("expected duplicate generated PAR rejection, got %v", err)
	}

	// Distinct generated PARs under roomA/ and roomB/ succeed with consistent FileNprm.
	res, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "namODFR.nam",
		ParSourceMode: "preset",
		ParPreset:     "singlet",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:  1,
				OdfIn:  "ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{
					{ParIn: "roomA/sample.par", ParOut: "sample_res.par", SpecIn: "roomA/sample.esr", SpecOut: "sample_res.dat", OdfType: 0},
					{ParIn: "roomB/sample.par", ParOut: "sample_res_2.par", SpecIn: "roomB/sample.esr", SpecOut: "sample_res_2.dat", OdfType: 0},
				},
			}},
		},
	})
	if err != nil {
		t.Fatalf("distinct subdir PARs failed: %v", err)
	}
	if len(res.CreatedFiles) != 3 {
		t.Fatalf("expected 3 created files (roomA/sample.par, roomB/sample.par, ODF.par), got %v", res.CreatedFiles)
	}
	p0, err := odfr.ReadPar(filepath.Join(dir, "roomA/sample.par"))
	if err != nil {
		t.Fatal(err)
	}
	p1, err := odfr.ReadPar(filepath.Join(dir, "roomB/sample.par"))
	if err != nil {
		t.Fatal(err)
	}
	if p0.FileNprm <= 0 {
		t.Fatalf("expected spectrum 1 PAR to have FileNprm > 0, got %d", p0.FileNprm)
	}
	if p1.FileNprm < 0 {
		t.Fatalf("unexpected negative FileNprm on spectrum 2: %d", p1.FileNprm)
	}

	// If real ODFR5_serial solver is available in test env, verify it accepts the generated series!
	if solverDir := strings.TrimSpace(os.Getenv("ODFR_UI_TEST_SOLVERS")); solverDir != "" {
		solverName := "ODFR5_serial"
		if runtime.GOOS == "windows" {
			solverName += ".exe"
		}
		solverPath := filepath.Join(solverDir, solverName)
		if _, statErr := os.Stat(solverPath); statErr == nil {
			cmd := exec.Command(solverPath)
			cmd.Dir = dir
			out, runErr := cmd.CombinedOutput()
			if runErr != nil {
				t.Fatalf("ODFR5_serial failed on generated subdir series: %v\n%s", runErr, string(out))
			}
			for _, dat := range []string{"sample_res.dat", "sample_res_2.dat"} {
				if st, err := os.Stat(filepath.Join(dir, dat)); err != nil || st.Size() == 0 {
					t.Fatalf("expected non-empty solver output %s, err=%v", dat, err)
				}
			}
		}
	}
}

func TestBuildNamTemplateWithShiftExpCalibratesShiftedWindow(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	// Raw ESR fields: [3360, 3375] -> shifted by ShiftExp=20 gives [3340, 3355], center=3347.5, [-7.5, +7.5].
	writeBuilderEsr(t, dir, "s1.esr", 3360, 3375, 9.42)
	writeBuilderEsr(t, dir, "s2.esr", 3360, 3375, 9.42) // identical shifted range -> KeyIparm=0
	writeBuilderEsr(t, dir, "s3.esr", 3350, 3385, 9.42) // wider shifted range [3330, 3365] -> KeyIparm=1

	tplSite, err := starterSite("singlet")
	if err != nil {
		t.Fatal(err)
	}
	tplPar := starterPar(tplSite, 3350, -100, 100, 0) // window [3250, 3450] != [3340, 3355]
	tplPar.ShiftExp = 20
	tplPar.KeySpExp = 1
	tplBytes, err := odfr.MarshalPar(tplPar)
	if err != nil {
		t.Fatal(err)
	}
	makeFile(t, dir, "tpl.par", string(tplBytes))

	if _, err := BuildNam(BuildNamRequest{
		Dir:             dir,
		NamFilename:     "nam_shift.nam",
		ParSourceMode:   "template",
		ParTemplatePath: "tpl.par",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:  1,
				OdfIn:  "ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{
					{ParIn: "s1.par", ParOut: "s1_res.par", SpecIn: "s1.esr", SpecOut: "s1_res.dat", OdfType: 0},
					{ParIn: "s2.par", ParOut: "s2_res.par", SpecIn: "s2.esr", SpecOut: "s2_res.dat", OdfType: 0},
					{ParIn: "s3.par", ParOut: "s3_res.par", SpecIn: "s3.esr", SpecOut: "s3_res.dat", OdfType: 0},
				},
			}},
		},
	}); err != nil {
		t.Fatalf("BuildNam shifted template failed: %v", err)
	}

	p1, err := odfr.ReadPar(filepath.Join(dir, "s1.par"))
	if err != nil {
		t.Fatal(err)
	}
	if p1.ShiftExp != 20 || math.Abs(p1.B0-3347.5) > 1e-4 || math.Abs(p1.FieldI-(-7.5)) > 1e-4 || math.Abs(p1.FieldF-7.5) > 1e-4 {
		t.Fatalf("B4: s1.par window must align with shifted ESR [3340, 3355] (ShiftExp=20), got ShiftExp=%g B0=%g [%g, %g]",
			p1.ShiftExp, p1.B0, p1.FieldI, p1.FieldF)
	}
	p2, err := odfr.ReadPar(filepath.Join(dir, "s2.par"))
	if err != nil {
		t.Fatal(err)
	}
	if p2.KeyIparm != 0 {
		t.Fatalf("B4: s2.par has identical shifted window, expected KeyIparm=0, got %d", p2.KeyIparm)
	}
	p3, err := odfr.ReadPar(filepath.Join(dir, "s3.par"))
	if err != nil {
		t.Fatal(err)
	}
	if p3.KeyIparm != 1 || math.Abs(p3.B0-3347.5) > 1e-4 || math.Abs(p3.FieldI-(-17.5)) > 1e-4 || math.Abs(p3.FieldF-17.5) > 1e-4 {
		t.Fatalf("B4: s3.par window must align with shifted ESR [3330, 3365], got KeyIparm=%d B0=%g [%g, %g]",
			p3.KeyIparm, p3.B0, p3.FieldI, p3.FieldF)
	}
}

func TestBuildNamPreservesExplicitKeySpExpZeroPosNegAndInheritance(t *testing.T) {
	for _, keySp := range []int{0, 1, -1} {
		t.Run(fmt.Sprintf("template_keySpExp_%d", keySp), func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("ODFR_UI_CACHE", t.TempDir())
			writeBuilderEsr(t, dir, "s1.esr", 3360, 3375, 9.42)
			writeBuilderEsr(t, dir, "s2.esr", 3360, 3375, 9.42)

			tplSite, err := starterSite("singlet")
			if err != nil {
				t.Fatal(err)
			}
			tplPar := starterPar(tplSite, 3350, -100, 100, 0)
			tplPar.ShiftExp = 15
			tplPar.KeySpExp = keySp
			tplBytes, err := odfr.MarshalPar(tplPar)
			if err != nil {
				t.Fatal(err)
			}
			makeFile(t, dir, "tpl.par", string(tplBytes))

			if _, err := BuildNam(BuildNamRequest{
				Dir:             dir,
				NamFilename:     "nam_key.nam",
				ParSourceMode:   "template",
				ParTemplatePath: "tpl.par",
				Nam: odfr.NamFile{
					Tasks: []odfr.NamTask{{
						Index:  1,
						OdfIn:  "ODF.par",
						OdfOut: "ODFres.par",
						Spectra: []odfr.NamSpectrum{
							{ParIn: "s1.par", ParOut: "s1_res.par", SpecIn: "s1.esr", SpecOut: "s1_res.dat", OdfType: 0},
							{ParIn: "s2.par", ParOut: "s2_res.par", SpecIn: "s2.esr", SpecOut: "s2_res.dat", OdfType: 0},
						},
					}},
				},
			}); err != nil {
				t.Fatalf("BuildNam(KeySpExp=%d) failed: %v", keySp, err)
			}

			for _, name := range []string{"s1.par", "s2.par"} {
				got, err := odfr.ReadPar(filepath.Join(dir, name))
				if err != nil {
					t.Fatal(err)
				}
				if got.KeySpExp != keySp {
					t.Fatalf("C2: %s expected KeySpExp=%d, got %d", name, keySp, got.KeySpExp)
				}
				if got.ShiftExp != 15 {
					t.Fatalf("C2: %s expected ShiftExp=15, got %g", name, got.ShiftExp)
				}
				exp, err := odfr.ReadESR(filepath.Join(dir, "s1.esr"), got.ShiftExp, got.KeySpExp)
				if err != nil {
					t.Fatal(err)
				}
				wantY := 0.01 * float64(keySp)
				if math.Abs(exp.Sexp[0]-wantY) > 1e-9 {
					t.Fatalf("C2: ReadESR intensity mismatch for KeySpExp=%d: got %g want %g", keySp, exp.Sexp[0], wantY)
				}
			}
		})

		t.Run(fmt.Sprintf("inherit_from_existing_first_keySpExp_%d", keySp), func(t *testing.T) {
			for _, mode := range []string{"template", "preset"} {
				dir := t.TempDir()
				t.Setenv("ODFR_UI_CACHE", t.TempDir())
				writeBuilderEsr(t, dir, "s1.esr", 3360, 3375, 9.42)
				writeBuilderEsr(t, dir, "s2.esr", 3360, 3375, 9.42)

				baseSite, err := starterSite("singlet")
				if err != nil {
					t.Fatal(err)
				}
				basePar := starterPar(baseSite, 3367.5, -7.5, 7.5, 0)
				basePar.KeySpExp = keySp
				baseBytes, err := odfr.MarshalPar(basePar)
				if err != nil {
					t.Fatal(err)
				}
				makeFile(t, dir, "s1.par", string(baseBytes))

				if _, err := BuildNam(BuildNamRequest{
					Dir:           dir,
					NamFilename:   "nam_inherit.nam",
					ParSourceMode: mode,
					ParPreset:     "singlet",
					Nam: odfr.NamFile{
						Tasks: []odfr.NamTask{{
							Index:  1,
							OdfIn:  "ODF.par",
							OdfOut: "ODFres.par",
							Spectra: []odfr.NamSpectrum{
								{ParIn: "s1.par", ParOut: "s1_res.par", SpecIn: "s1.esr", SpecOut: "s1_res.dat", OdfType: 0},
								{ParIn: "s2.par", ParOut: "s2_res.par", SpecIn: "s2.esr", SpecOut: "s2_res.dat", OdfType: 0},
							},
						}},
					},
				}); err != nil {
					t.Fatalf("BuildNam(%s, KeySpExp=%d) failed: %v", mode, keySp, err)
				}

				got2, err := odfr.ReadPar(filepath.Join(dir, "s2.par"))
				if err != nil {
					t.Fatal(err)
				}
				if got2.KeySpExp != keySp {
					t.Fatalf("C2 (%s): s2.par must inherit KeySpExp=%d from s1.par, got %d", mode, keySp, got2.KeySpExp)
				}
			}
		})
	}

	// Fresh preset without an existing source still defaults to KeySpExp=1.
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "fresh.esr", 3280, 3440, 9.42)
	if _, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "nam_fresh.nam",
		ParSourceMode: "preset",
		ParPreset:     "singlet",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:   1,
				OdfIn:   "ODF.par",
				OdfOut:  "ODFres.par",
				Spectra: []odfr.NamSpectrum{{ParIn: "start.par", ParOut: "res.par", SpecIn: "fresh.esr", SpecOut: "res.dat"}},
			}},
		},
	}); err != nil {
		t.Fatalf("fresh preset failed: %v", err)
	}
	freshPar, err := odfr.ReadPar(filepath.Join(dir, "start.par"))
	if err != nil || freshPar.KeySpExp != 1 {
		t.Fatalf("fresh preset must default KeySpExp=1, got %+v err=%v", freshPar, err)
	}
}

func makeDirLink(t *testing.T, linkPath, targetPath string) bool {
	t.Helper()
	if runtime.GOOS == "windows" {
		cmd := exec.Command("cmd", "/C", "mklink", "/J", linkPath, targetPath)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Logf("skipping junction check (mklink /J failed: %v: %s)", err, string(out))
			return false
		}
		t.Cleanup(func() { _ = os.Remove(linkPath) })
		return true
	}
	if err := os.Symlink(targetPath, linkPath); err != nil {
		t.Logf("skipping symlink check: %v", err)
		return false
	}
	t.Cleanup(func() { _ = os.Remove(linkPath) })
	return true
}

func TestBuildNamRollbackRemovesCreatedSubdirsAndBlocksLinkEscape(t *testing.T) {
	dir := t.TempDir()
	outside := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "sample.esr", 3280, 3440, 9.42)
	makeFile(t, dir, "blocker", "regular file blocking subdir creation")

	// Trigger write-phase failure on the second planned write (ODF under regular file "blocker")
	// after creating nested/newdir/sample.par -> rollback must remove BOTH file and empty dirs!
	if _, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "namODFR.nam",
		ParSourceMode: "preset",
		ParPreset:     "singlet",
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index:  1,
				OdfIn:  "blocker/ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{{
					ParIn: "nested/newdir/sample.par", ParOut: "res.par", SpecIn: "sample.esr", SpecOut: "res.dat",
				}},
			}},
		},
	}); err == nil {
		t.Fatal("expected BuildNam failure when ODF parent is a regular file")
	}
	if _, err := os.Stat(filepath.Join(dir, "nested")); !os.IsNotExist(err) {
		t.Fatalf("rollback must remove newly created empty nested directory, stat err=%v", err)
	}

	// Junction/symlink escape & input-output alias protection.
	escapeLink := filepath.Join(dir, "escape_link")
	if makeDirLink(t, escapeLink, outside) {
		if _, err := BuildNam(BuildNamRequest{
			Dir:           dir,
			NamFilename:   "namODFR.nam",
			ParSourceMode: "preset",
			ParPreset:     "singlet",
			Nam: odfr.NamFile{
				Tasks: []odfr.NamTask{{
					Index:  1,
					OdfIn:  "ODF.par",
					OdfOut: "ODFres.par",
					Spectra: []odfr.NamSpectrum{{
						ParIn: "escape_link/outside.par", ParOut: "res.par", SpecIn: "sample.esr", SpecOut: "res.dat",
					}},
				}},
			},
		}); err == nil || !strings.Contains(err.Error(), "must stay inside workspace") {
			t.Fatalf("expected junction/symlink workspace escape rejection, got %v", err)
		}
		if entries, err := os.ReadDir(outside); err != nil || len(entries) != 0 {
			t.Fatalf("outside directory must stay untouched, entries=%v err=%v", entries, err)
		}
	}

	aliasLink := filepath.Join(dir, "self_alias")
	if makeDirLink(t, aliasLink, dir) {
		// Output self_alias/sample.esr aliases input sample.esr via junction/symlink!
		if _, err := BuildNam(BuildNamRequest{
			Dir:           dir,
			NamFilename:   "namODFR.nam",
			ParSourceMode: "preset",
			ParPreset:     "singlet",
			Nam: odfr.NamFile{
				Tasks: []odfr.NamTask{{
					Index:  1,
					OdfIn:  "ODF.par",
					OdfOut: "ODFres.par",
					Spectra: []odfr.NamSpectrum{{
						ParIn: "start.par", ParOut: "res.par", SpecIn: "sample.esr", SpecOut: "self_alias/sample.esr",
					}},
				}},
			},
		}); err == nil || !strings.Contains(err.Error(), "must not overwrite an input") {
			t.Fatalf("expected junction/symlink input-output alias rejection, got %v", err)
		}
	}
}

func TestBuildNamParSourcesPreservesPerTaskModelsAndRejectsDiskCollision(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	writeBuilderEsr(t, dir, "sample.esr", 3280, 3440, 9.42)

	odfModel := odfr.MinimalOdf(0, 1)
	odfModel.Control = 1
	odfBytes, err := odfr.MarshalOdf(odfModel)
	if err != nil {
		t.Fatal(err)
	}
	makeFile(t, dir, "ODF.par", string(odfBytes))

	makeModelPar := func(rel string, shift, psi, shiftExp float64, keySpExp, keyIparm int, fieldHalf float64) []byte {
		site, err := starterSite("singlet")
		if err != nil {
			t.Fatal(err)
		}
		site.Shift.Value = shift
		site.Angles[1].Value = psi
		par := starterPar(site, 3360, -fieldHalf, fieldHalf, keyIparm)
		par.ShiftExp = shiftExp
		par.KeySpExp = keySpExp
		raw, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		makeFile(t, dir, rel, string(raw))
		return raw
	}

	origA := makeModelPar("a.par", 11, 15, 1.25, 1, 0, 80)
	origB := makeModelPar("b.par", 22, 42, -2.5, 0, 1, 50)
	origForeign := makeModelPar("task3/start.par", 33, 77, 0.5, -1, 0, 80)

	// N1: Per-target ParSources must clone each task from its own source (even if a global ParTemplatePath is set)
	// and preserve Shift, Psi, ShiftExp, KeySpExp, KeyIparm, and field window.
	res, err := BuildNam(BuildNamRequest{
		Dir:             dir,
		NamFilename:     "nam_subfolders.nam",
		OverwriteNam:    false,
		ParSourceMode:   "template",
		ParTemplatePath: "a.par", // must NOT override explicit per-target ParSources
		ParSources: map[string]string{
			"task1/start.par":   "a.par",
			"task2/start.par":   "b.par",
			"task3/start_2.par": "b.par",
		},
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{
				{
					Index: 1, OdfIn: "ODF.par", OdfOut: "task1/ODFres.par",
					Spectra: []odfr.NamSpectrum{{ParIn: "task1/start.par", ParOut: "task1/result.par", SpecIn: "sample.esr", SpecOut: "task1/result.dat"}},
				},
				{
					Index: 2, OdfIn: "ODF.par", OdfOut: "task2/ODFres.par",
					Spectra: []odfr.NamSpectrum{{ParIn: "task2/start.par", ParOut: "task2/result.par", SpecIn: "sample.esr", SpecOut: "task2/result.dat"}},
				},
				{
					Index: 3, OdfIn: "ODF.par", OdfOut: "task3/ODFres.par",
					Spectra: []odfr.NamSpectrum{{ParIn: "task3/start_2.par", ParOut: "task3/result.par", SpecIn: "sample.esr", SpecOut: "task3/result.dat"}},
				},
			},
		},
	})
	if err != nil {
		t.Fatalf("BuildNam with ParSources failed: %v", err)
	}
	if len(res.CreatedFiles) != 3 {
		t.Fatalf("expected 3 created PAR files, got %v", res.CreatedFiles)
	}

	p1, err := odfr.ReadPar(filepath.Join(dir, "task1", "start.par"))
	if err != nil || p1.Sites[0].Shift.Value != 11 || p1.Sites[0].Angles[1].Value != 15 || p1.ShiftExp != 1.25 || p1.KeySpExp != 1 || p1.KeyIparm != 0 {
		t.Fatalf("task1/start.par did not preserve a.par: shift=%g psi=%g shiftExp=%g keySpExp=%d keyIparm=%d err=%v",
			p1.Sites[0].Shift.Value, p1.Sites[0].Angles[1].Value, p1.ShiftExp, p1.KeySpExp, p1.KeyIparm, err)
	}
	for _, rel := range []string{"task2/start.par", "task3/start_2.par"} {
		p, readErr := odfr.ReadPar(Resolve(dir, rel))
		if readErr != nil || p.Sites[0].Shift.Value != 22 || p.Sites[0].Angles[1].Value != 42 || p.ShiftExp != -2.5 || p.KeySpExp != 0 || p.KeyIparm != 1 || p.FieldI != -50 || p.FieldF != 50 {
			t.Fatalf("%s did not preserve b.par: shift=%g psi=%g shiftExp=%g keySpExp=%d keyIparm=%d [%g,%g] err=%v",
				rel, p.Sites[0].Shift.Value, p.Sites[0].Angles[1].Value, p.ShiftExp, p.KeySpExp, p.KeyIparm, p.FieldI, p.FieldF, readErr)
		}
	}

	// Originals and unrelated foreign PAR on disk must remain byte-for-byte untouched.
	for rel, expected := range map[string][]byte{"a.par": origA, "b.par": origB, "task3/start.par": origForeign} {
		got, readErr := os.ReadFile(Resolve(dir, rel))
		if readErr != nil || !bytes.Equal(got, expected) {
			t.Fatalf("%s was unexpectedly modified (err=%v)", rel, readErr)
		}
	}

	// N2 backend guard: refusing to silently hijack an already-existing unrelated PAR when ParSources maps it as a new target.
	if _, err := BuildNam(BuildNamRequest{
		Dir:           dir,
		NamFilename:   "nam_hijack.nam",
		ParSourceMode: "template",
		ParSources: map[string]string{
			"task3/start.par": "b.par",
		},
		Nam: odfr.NamFile{
			Tasks: []odfr.NamTask{{
				Index: 1, OdfIn: "ODF.par", OdfOut: "task3/ODFres.par",
				Spectra: []odfr.NamSpectrum{{ParIn: "task3/start.par", ParOut: "task3/result.par", SpecIn: "sample.esr", SpecOut: "task3/result.dat"}},
			}},
		},
	}); err == nil || !strings.Contains(err.Error(), "already exists on disk") {
		t.Fatalf("expected N2 disk collision rejection for existing task3/start.par, got %v", err)
	}
}
