package runner

import (
	"os"
	"path/filepath"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

// An existing reference result must survive a new start calculation
// even when the input PAR already requests a single run (Kcontrol=2).
func TestModeCalcWithKcontrol2PreservesExistingResultDatAndPar(t *testing.T) {
	dir := t.TempDir()
	stage := filepath.Join(dir, "stage")
	if err := os.Mkdir(stage, 0o700); err != nil {
		t.Fatal(err)
	}
	write := func(rel string, data []byte) {
		t.Helper()
		if err := os.WriteFile(workspace.Resolve(dir, rel), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}

	// Input PAR has Kcontrol = 2 (e.g. replay.par from a forward-only deck).
	parIn := &odfr.ParFile{Kcontrol: 2, Nfld: 16, B0: 3355.5, Sites: []odfr.SiteParams{{}}}
	parBytes, err := odfr.MarshalPar(parIn)
	if err != nil {
		t.Fatal(err)
	}
	write("replay.par", parBytes)
	write(filepath.Join("stage", "replay.par"), parBytes)
	write("ODF.par", []byte(" 2\n 0 0.0 10\n"))
	write("exp.esr", []byte("Spectr:\n3300.0 0.1\n3310.0 0.2\n"))

	// Existing reference outputs on disk that "Рассчитать" must not silently overwrite:
	existingResDat := []byte(" ODFR5, exp.esr, res.par, ODF.par\nForward calculation (no fit)\nC SSE_W= 0.93012625 SSE_UNW= 0.93012625 RED_W= 0.0009 RED_UNW= 0.0009\n")
	existingResPar := []byte("saved reference par that calc must preserve\n")
	write("res.dat", existingResDat)
	write("res.par", existingResPar)

	nam := &odfr.NamFile{
		Path: workspace.CanonicalNam,
		Tasks: []odfr.NamTask{{
			Index:  1,
			OdfIn:  "ODF.par",
			OdfOut: "ODFres.par",
			Spectra: []odfr.NamSpectrum{{
				ParIn:   "replay.par",
				ParOut:  "res.par",
				SpecIn:  "exp.esr",
				SpecOut: "res.dat",
				OdfType: 0,
			}},
		}},
	}
	target, err := workspace.ResolveRunTarget(dir, nam, "")
	if err != nil {
		t.Fatal(err)
	}

	_, outputs, err := (runFiles{dir: dir, path: stage}).guiNam(nam, target, nam, true, false)
	if err != nil {
		t.Fatal(err)
	}

	wantStart := workspace.Resolve(dir, target.StartPath(0, 0))
	existingDatPath := workspace.Resolve(dir, "res.dat")
	existingParPath := workspace.Resolve(dir, "res.par")

	var publishesStart, overwritesResDat, overwritesResPar bool
	for _, out := range outputs {
		switch filepath.Clean(out.to) {
		case filepath.Clean(wantStart):
			publishesStart = true
		case filepath.Clean(existingDatPath):
			overwritesResDat = true
		case filepath.Clean(existingParPath):
			overwritesResPar = true
		}
	}

	if !publishesStart {
		t.Fatalf("ModeCalc must publish start preview spectrum %s", wantStart)
	}
	if overwritesResDat {
		t.Errorf("ModeCalc with Kcontrol=2 scheduled overwrite of existing result spectrum %s (turns replay and res into identical curves)", existingDatPath)
	}
	if overwritesResPar {
		t.Errorf("ModeCalc with Kcontrol=2 scheduled overwrite of existing result PAR %s", existingParPath)
	}
}

func TestCalcKeepsAnExistingSeriesTogether(t *testing.T) {
	for _, previous := range []string{"", "b.par", "a.dat", "shared.par", "G1shared.par"} {
		t.Run("previous-"+previous, func(t *testing.T) {
			dir, stage := t.TempDir(), t.TempDir()
			par, err := odfr.MarshalPar(&odfr.ParFile{Kcontrol: 2, Nfld: 16, B0: 3355.5, Sites: []odfr.SiteParams{{}}})
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(stage, "in.par"), par, 0600); err != nil {
				t.Fatal(err)
			}
			if previous != "" {
				if err := os.WriteFile(filepath.Join(dir, previous), []byte("existing"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			nam := &odfr.NamFile{Path: workspace.CanonicalNam, Tasks: []odfr.NamTask{{Index: 1, OdfOut: "shared.par", Spectra: []odfr.NamSpectrum{
				{ParIn: "in.par", ParOut: "a.par", SpecOut: "a.dat"},
				{ParIn: "in.par", ParOut: "b.par", SpecOut: "b.dat"},
			}}}}
			target, err := workspace.ResolveRunTarget(dir, nam, "")
			if err != nil {
				t.Fatal(err)
			}
			plan := func(calc bool) map[string]bool {
				_, out, err := (runFiles{dir: dir, path: stage}).guiNam(nam, target, nam, calc, false)
				if err != nil {
					t.Fatal(err)
				}
				files := map[string]bool{}
				for _, file := range out {
					files[filepath.Base(file.to)] = true
				}
				return files
			}
			calc, fit := plan(true), plan(false)
			for _, name := range []string{"a_start.dat", "b_start.dat"} {
				if !calc[name] {
					t.Errorf("missing preview: %s", name)
				}
			}
			for _, name := range []string{"a.dat", "b.dat", "a.par", "b.par", "shared.par", "G1shared.par"} {
				if calc[name] != (previous == "") || !fit[name] {
					t.Errorf("%s: calc=%t fit=%t", name, calc[name], fit[name])
				}
			}
		})
	}
}

func TestCalcPublicationProtectsNewlyArrivedResult(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "stage")
	start, finish := filepath.Join(dir, "res_start.dat"), filepath.Join(dir, "res.dat")
	for name, data := range map[string]string{source: "new", start: "start", finish: "external"} {
		if err := os.WriteFile(name, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	_, _, err := publishWithFingerprints([]publication{{from: source, to: start, preview: true}, {from: source, to: finish}}, ModeCalc)
	if err == nil || string(mustRead(t, finish)) != "external" || string(mustRead(t, start)) != "start" {
		t.Fatalf("partial publication or replacement of a concurrent result: %v", err)
	}
}

func TestCalcStartCannotOverwriteAnotherSpectrumResult(t *testing.T) {
	dir := t.TempDir()
	// The second spectrum names the first spectrum's generated start as its
	// own saved result. Filtering out existing finals must not hide this alias.
	nam := &odfr.NamFile{Path: workspace.CanonicalNam, Tasks: []odfr.NamTask{{Spectra: []odfr.NamSpectrum{
		{SpecOut: "res.dat"}, {SpecOut: "./res_start.dat"},
	}}}}
	name := filepath.Join(dir, "res_start.dat")
	if err := os.WriteFile(name, []byte("saved result"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := outputKeys(dir, nam, nil, []publication{{to: name, preview: true}}); err == nil {
		t.Fatal("start path overlaps an existing result in the same NAM")
	}
}

func TestInstallNewResultIsExclusive(t *testing.T) {
	dir := t.TempDir()
	source, target := filepath.Join(dir, "stage"), filepath.Join(dir, "saved.dat")
	if err := os.WriteFile(source, []byte("new"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte("saved"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := installNewResult(source, target); err == nil || string(mustRead(t, target)) != "saved" {
		t.Fatalf("replaced existing result: %v", err)
	}
}

// A saved result is omitted from the write plan. Its name must still be
// reserved, including ODF side files and the redirected outputs of a model.
func TestCalcReservesAllOutputs(t *testing.T) {
	for _, role := range []string{"PAR", "ODF", "G1", "managed", "unrelated"} {
		t.Run(role, func(t *testing.T) {
			dir := t.TempDir()
			nam := &odfr.NamFile{Path: workspace.CanonicalNam, Tasks: []odfr.NamTask{{Spectra: []odfr.NamSpectrum{{SpecOut: "res.dat"}, {SpecOut: "next.dat"}}}}}
			name := "res_start.dat"
			var target *workspace.RunTarget
			switch role {
			case "PAR":
				nam.Tasks[0].Spectra[1].ParOut = "./" + name
			case "ODF":
				nam.Tasks[0].OdfOut = name
			case "G1":
				nam.Tasks[0].OdfOut = name
				name = "G1" + name
			case "managed":
				target = &workspace.RunTarget{Managed: true, Label: "A", Effective: &odfr.NamFile{Tasks: []odfr.NamTask{{Spectra: []odfr.NamSpectrum{{ParOut: name}}}}}}
			case "unrelated":
				nam.Tasks[0].OdfOut = "different.par"
			}
			file := filepath.Join(dir, name)
			if err := os.WriteFile(file, []byte("existing"), 0600); err != nil {
				t.Fatal(err)
			}
			_, err := outputKeys(dir, nam, target, []publication{{to: file, preview: true}})
			if (err == nil) != (role == "unrelated") {
				t.Fatalf("unexpected preview overlap decision: %v", err)
			}
		})
	}
}

func TestCalcRejectsSharedOutputAfterFiltering(t *testing.T) {
	dir := t.TempDir()
	nam := &odfr.NamFile{Path: workspace.CanonicalNam, Tasks: []odfr.NamTask{
		{OdfOut: "common.par", Spectra: []odfr.NamSpectrum{{SpecOut: "a.dat"}}},
		{OdfOut: "common.par", Spectra: []odfr.NamSpectrum{{SpecOut: "b.dat"}}},
	}}
	previews := []publication{{to: filepath.Join(dir, "a_start.dat"), preview: true}, {to: filepath.Join(dir, "b_start.dat"), preview: true}}
	if _, err := outputKeys(dir, nam, nil, previews); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"common.par", "G1common.par"} {
		if _, err := outputKeys(dir, nam, nil, append(previews, publication{to: filepath.Join(dir, name)})); err == nil {
			t.Fatalf("filtered plan allowed output shared with another task: %s", name)
		}
	}
}

func TestCalcRechecksLegacyLabel(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, workspace.CanonicalNam)
	save := func(name string) {
		t.Helper()
		text := "1\nODF.par,ODFres.par, 2\nin.par,res.par,exp.esr,base/first.dat, 0\nother.par,other-res.par,extra.esr," + name + ", 0\nend\n"
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	save("second.dat")
	nam, err := odfr.ReadNam(path)
	if err != nil {
		t.Fatal(err)
	}
	target, err := workspace.ResolveRunTarget(dir, nam, "trial")
	if err != nil {
		t.Fatal(err)
	}
	if !target.Legacy {
		t.Fatal("expected legacy label")
	}
	plan := stagedPlan{files: runFiles{dir: dir}, original: nam, target: target, outputs: []publication{{to: filepath.Join(dir, target.StartPath(0, 0)), preview: true}}}
	plan.keys, err = outputKeys(dir, nam, target, plan.outputs)
	if err != nil {
		t.Fatal(err)
	}
	if err = plan.verifyPublication(); err != nil {
		t.Fatal(err)
	}
	// The new base/first_start.dat redirects to base/trial/first_start.dat.
	save("base/first_start.dat")
	if err = plan.verifyPublication(); err == nil {
		t.Fatal("changed labeled output overlaps start")
	}
}
