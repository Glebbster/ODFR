package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func TestCompareRunsConditions(t *testing.T) {
	dir, stage, cache := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("ODFR_UI_CACHE", cache)
	write := func(root, path, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, path), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const esr = "Spectr:\n3300 1\n3301 2\n"
	const dat = "Hexp, Sexp, Hmod, Smod\n3300 1 3300 1\n3301 2 3301 2\n"
	write(dir, workspace.CanonicalNam, "1\n'input.odf','result.odf',1\n"+
		"'input.par','result.par','input.esr','result.dat',0\nend\n")
	write(dir, "input.esr", esr)
	write(stage, "input.esr", esr)
	write(stage, "input.odf", "1\n0 0 0\n")
	write(stage, "solver.exe", "fixture solver")
	write(stage, "weight", "1\n1\n")
	write(stage, "weight.dat", "3\n3\n")
	par := &odfr.ParFile{Nfld: 2, Naver: 1, KeySpExp: 1, Iwflag: 4, B0: 3300, FieldF: 1, Sites: []odfr.SiteParams{{Nort: 1}}}
	writePAR := func(root, path string) {
		t.Helper()
		encoded, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		write(root, path, string(encoded))
	}
	writePAR(dir, "input.par")
	writePAR(stage, "input.par")
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	publish := func(label, job, mode string, finish bool) {
		t.Helper()
		manifests, err := workspace.CaptureRunManifests(stage, nam, job, label, mode, 0, filepath.Join(stage, "solver.exe"), time.Now())
		if err != nil {
			t.Fatal(err)
		}
		labeled, err := workspace.ApplyLabel(nam, label)
		if err != nil {
			t.Fatal(err)
		}
		result := labeled.Tasks[0].Spectra[0]
		start := workspace.StartPath(nam.Tasks[0].Spectra[0], result, label, false)
		write(dir, start, dat)
		paths := []string{start}
		if finish {
			write(dir, result.SpecOut, dat)
			writePAR(dir, result.ParOut)
			paths = append(paths, result.SpecOut, result.ParOut)
		}
		if err := workspace.SaveRunManifests(manifests, "complete", 0, time.Now()); err != nil {
			t.Fatal(err)
		}
		installed := make(map[string][sha256.Size]byte, len(paths))
		for _, path := range paths {
			data, err := os.ReadFile(filepath.Join(dir, path))
			if err != nil {
				t.Fatal(err)
			}
			installed[path] = sha256.Sum256(data)
		}
		if err := workspace.IndexRunManifests(dir, nam, labeled, manifests, installed); err != nil {
			t.Fatal(err)
		}
	}
	svc := &Service{}
	compare := func(b, status string, differences ...string) *ConditionsComparison {
		t.Helper()
		result, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "a", LabelB: b})
		if err != nil {
			t.Fatal(err)
		}
		if result.Conditions == nil || result.Conditions.Status != status || !slices.Equal(result.Conditions.Differences, differences) {
			t.Fatalf("a vs %s conditions %+v, want %s %v", b, result.Conditions, status, differences)
		}
		return result.Conditions
	}

	publish("a", "fit-a", "fit", true)
	par.Sites[0].Shift.Value = 2
	writePAR(stage, "input.par")
	write(stage, "weight.dat", "4\n4\n")
	publish("b", "calc-b", "calc", false)
	same := compare("b", "match")
	if same.ManifestA == nil || same.ManifestB == nil ||
		same.ManifestA.InputHashes["parIn/1"] == same.ManifestB.InputHashes["parIn/1"] ||
		same.ManifestA.WeightHashes["weight.dat"] == same.ManifestB.WeightHashes["weight.dat"] ||
		same.ManifestA.WeightFile != "weight" || same.ManifestB.WeightFile != "weight" {
		t.Fatalf("missing staged PAR or weight precedence: %+v", same)
	}

	write(stage, "weight", "2\n2\n")
	publish("weight", "calc-weight", "calc", false)
	compare("weight", "differ", "weights")

	// Switching IWflag from 4 (file weights) to 0 (unweighted) must report weight difference even with identical weight file,
	// whereas editing the unused weight file when both runs have IWflag=0 must keep status "match".
	write(stage, "weight", "1\n1\n")
	par.Iwflag = 0
	writePAR(stage, "input.par")
	publish("unweighted-a", "calc-unw-a", "calc", false)
	compare("unweighted-a", "differ", "weights")
	write(stage, "weight", "9\n9\n")
	publish("unweighted-b", "calc-unw-b", "calc", false)
	unwCmp, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "unweighted-a", LabelB: "unweighted-b"})
	if err != nil || unwCmp.Conditions == nil || unwCmp.Conditions.Status != "match" {
		t.Fatalf("unused weight edit at IWflag=0 should match, got %+v %v", unwCmp, err)
	}
	par.Iwflag = 4
	write(stage, "weight", "2\n2\n")
	writePAR(stage, "input.par")

	publish("a", "calc-a", "calc", false)
	if got := compare("b", "match"); got.ManifestA.JobID != "fit-a" {
		t.Fatalf("recalculation associated an old finish with %q", got.ManifestA.JobID)
	}
	if start := workspace.LoadRunManifest(dir, nam, "a", 0, false); start == nil || start.JobID != "calc-a" {
		t.Fatalf("recalculation start manifest = %+v", start)
	}

	par.FieldF = 2
	writePAR(stage, "input.par")
	write(stage, "input.esr", esr+"3302 3\n")
	write(stage, "input.odf", "1\n0 1 0\n")
	write(stage, "solver.exe", "updated fixture solver")
	publish("different", "calc-different", "calc", false)
	compare("different", "differ", "data", "weights", "field_window", "solver", "odf_inputs")

	write(dir, "legacy_start.dat", dat)
	if got := compare("legacy", "unknown"); got.ManifestA == nil || got.ManifestB != nil {
		t.Fatalf("legacy comparison returned unexpected provenance: %+v", got)
	}
	write(dir, "b_start.dat", "C SSE_W= 5\n"+dat)
	if got := compare("b", "unknown"); got.ManifestB != nil {
		t.Fatalf("edited curve inherited stale provenance: %+v", got.ManifestB)
	}
	cache, err = config.CacheDir()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(cache, "runs", "fit-a", "manifest.json")); err != nil {
		t.Fatal(err)
	}
}

func TestCompareRunsLegacyManifestWithoutWeightFlagIsUnknown(t *testing.T) {
	dir, stage, cache := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("ODFR_UI_CACHE", cache)
	write := func(root, path, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, path), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const esr = "Spectr:\n3300 1\n3301 2\n"
	const dat = "Hexp, Sexp, Hmod, Smod\n3300 1 3300 1\n3301 2 3301 2\n"
	write(dir, workspace.CanonicalNam, "1\n'input.odf','result.odf',1\n"+
		"'input.par','result.par','input.esr','result.dat',0\nend\n")
	write(dir, "input.esr", esr)
	write(stage, "input.esr", esr)
	write(stage, "input.odf", "1\n0 0 0\n")
	write(stage, "solver.exe", "fixture solver")
	write(stage, "weight", "1\n1\n")
	par := &odfr.ParFile{Nfld: 2, Naver: 1, KeySpExp: 1, Iwflag: 0, Rmsn: 1, B0: 3300, FieldF: 1, Sites: []odfr.SiteParams{{Nort: 1}}}
	writePAR := func(root, path string) {
		t.Helper()
		encoded, err := odfr.MarshalPar(par)
		if err != nil {
			t.Fatal(err)
		}
		write(root, path, string(encoded))
	}
	writePAR(dir, "input.par")
	writePAR(stage, "input.par")
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	publish := func(label, job string, stripWeightMeta bool) {
		t.Helper()
		manifests, err := workspace.CaptureRunManifests(stage, nam, job, label, "calc", 0, filepath.Join(stage, "solver.exe"), time.Now())
		if err != nil {
			t.Fatal(err)
		}
		if stripWeightMeta {
			for i := range manifests {
				manifests[i].WeightFlag = nil
				manifests[i].Rmsn = nil
			}
		}
		labeled, err := workspace.ApplyLabel(nam, label)
		if err != nil {
			t.Fatal(err)
		}
		result := labeled.Tasks[0].Spectra[0]
		start := workspace.StartPath(nam.Tasks[0].Spectra[0], result, label, false)
		write(dir, start, dat)
		if err := workspace.SaveRunManifests(manifests, "complete", 0, time.Now()); err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(filepath.Join(dir, start))
		if err != nil {
			t.Fatal(err)
		}
		if err := workspace.IndexRunManifests(dir, nam, labeled, manifests, map[string][sha256.Size]byte{start: sha256.Sum256(data)}); err != nil {
			t.Fatal(err)
		}
	}

	// Legacy manifest (no weightFlag/rmsn) vs new IWflag=5, RMSN=2 with identical weight file bytes -> MUST be "unknown", NEVER "match".
	publish("legacy-0", "job-legacy", true)
	par.Iwflag = 5
	par.Rmsn = 2
	writePAR(stage, "input.par")
	publish("new-5", "job-new", false)

	svc := &Service{}
	cmpUnknown, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "legacy-0", LabelB: "new-5"})
	if err != nil {
		t.Fatal(err)
	}
	if cmpUnknown.Conditions == nil || cmpUnknown.Conditions.Status != "unknown" || len(cmpUnknown.Conditions.Differences) != 0 {
		t.Fatalf("legacy manifest without WeightFlag vs IWflag=5 must be unknown, got %+v", cmpUnknown.Conditions)
	}

	// If another provable condition (data) differs while WeightFlag is missing, status is "differ" with ["data"] only.
	write(stage, "input.esr", esr+"3302 3\n")
	publish("new-5-esr", "job-new-esr", false)
	cmpDiffer, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "legacy-0", LabelB: "new-5-esr"})
	if err != nil {
		t.Fatal(err)
	}
	if cmpDiffer.Conditions == nil || cmpDiffer.Conditions.Status != "differ" || !slices.Equal(cmpDiffer.Conditions.Differences, []string{"data"}) {
		t.Fatalf("legacy manifest with changed ESR must report differ [data], got %+v", cmpDiffer.Conditions)
	}
}

func TestCompareRunsEffectiveRmsnMatchesFortranInheritance(t *testing.T) {
	dir, stage, cache := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("ODFR_UI_CACHE", cache)
	write := func(root, path, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, path), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const esr = "Spectr:\n3300 1\n3301 2\n"
	const dat = "Hexp, Sexp, Hmod, Smod\n3300 1 3300 1\n3301 2 3301 2\n"
	write(dir, workspace.CanonicalNam, "1\n'input.odf','result.odf',2\n"+
		"'p1.par','r1.par','s1.esr','r1.dat',0\n"+
		"'p2.par','r2.par','s2.esr','r2.dat',0\nend\n")
	for _, root := range []string{dir, stage} {
		write(root, "s1.esr", esr)
		write(root, "s2.esr", esr)
	}
	write(stage, "input.odf", "1\n0 0 0\n")
	write(stage, "solver.exe", "fixture solver")
	write(stage, "weight", "1\n1\n1\n1\n")

	par1 := &odfr.ParFile{Nfld: 2, Naver: 1, KeySpExp: 1, Iwflag: 5, Rmsn: 2.0, B0: 3300, FieldF: 1, Sites: []odfr.SiteParams{{Nort: 1}}}
	par2 := &odfr.ParFile{Nfld: 2, Naver: 1, KeyIparm: 1, KeySpExp: 1, Iwflag: 0, Rmsn: 3.0, B0: 3300, FieldF: 1, Sites: []odfr.SiteParams{{Nort: 1}}}
	writePAR := func(root, path string, p *odfr.ParFile) {
		t.Helper()
		encoded, err := odfr.MarshalPar(p)
		if err != nil {
			t.Fatal(err)
		}
		write(root, path, string(encoded))
	}
	writePAR(dir, "p1.par", par1)
	writePAR(dir, "p2.par", par2)
	writePAR(stage, "p1.par", par1)
	writePAR(stage, "p2.par", par2)
	nam, err := odfr.ReadNam(filepath.Join(dir, workspace.CanonicalNam))
	if err != nil {
		t.Fatal(err)
	}
	publish := func(label, job string) {
		t.Helper()
		manifests, err := workspace.CaptureRunManifests(stage, nam, job, label, "calc", 0, filepath.Join(stage, "solver.exe"), time.Now())
		if err != nil {
			t.Fatal(err)
		}
		labeled, err := workspace.ApplyLabel(nam, label)
		if err != nil {
			t.Fatal(err)
		}
		installed := make(map[string][sha256.Size]byte, 2)
		for j, sp := range labeled.Tasks[0].Spectra {
			start := workspace.StartPath(nam.Tasks[0].Spectra[j], sp, label, true)
			write(dir, start, dat)
			data, err := os.ReadFile(filepath.Join(dir, start))
			if err != nil {
				t.Fatal(err)
			}
			installed[start] = sha256.Sum256(data)
		}
		if err := workspace.SaveRunManifests(manifests, "complete", 0, time.Now()); err != nil {
			t.Fatal(err)
		}
		if err := workspace.IndexRunManifests(dir, nam, labeled, manifests, installed); err != nil {
			t.Fatal(err)
		}
	}

	publish("a", "rmsn-a")
	// Changing only spectrum 2's RMSN (3 -> 9) with KeyIparm=1 does NOT change Fortran's rmsn(2)=rmsn(1).
	par2.Rmsn = 9.0
	writePAR(stage, "p2.par", par2)
	publish("b", "rmsn-b")

	svc := &Service{}
	same, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "a", LabelB: "b"})
	if err != nil {
		t.Fatal(err)
	}
	if same.Conditions == nil || same.Conditions.Status != "match" ||
		!slices.Equal(same.Conditions.ManifestA.Rmsn, []float64{2, 2}) ||
		!slices.Equal(same.Conditions.ManifestB.Rmsn, []float64{2, 2}) ||
		same.Conditions.ManifestA.InputHashes["parIn/2"] == same.Conditions.ManifestB.InputHashes["parIn/2"] {
		t.Fatalf("spectrum 2 RMSN change must inherit spectrum 1 effective RMSN while keeping audit hash: %+v", same.Conditions)
	}

	// Changing spectrum 1's RMSN (2 -> 5) at IWflag=5 MUST report differ [weights].
	par1.Rmsn = 5.0
	writePAR(stage, "p1.par", par1)
	publish("c", "rmsn-c")
	differ, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "a", LabelB: "c"})
	if err != nil {
		t.Fatal(err)
	}
	if differ.Conditions == nil || differ.Conditions.Status != "differ" || !slices.Equal(differ.Conditions.Differences, []string{"weights"}) {
		t.Fatalf("spectrum 1 RMSN change at IWflag=5 must report differ [weights], got %+v", differ.Conditions)
	}

	// PARreadN.for normalizes rmsn <= RNDOFF (2.2204460492503131e-16) to 1.0.
	par1.Rmsn = 1e-17
	writePAR(stage, "p1.par", par1)
	publish("rnd-tiny", "rmsn-tiny")
	par1.Rmsn = 1.0
	writePAR(stage, "p1.par", par1)
	publish("rnd-one", "rmsn-one")
	normMatch, err := svc.CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "rnd-tiny", LabelB: "rnd-one"})
	if err != nil {
		t.Fatal(err)
	}
	if normMatch.Conditions == nil || normMatch.Conditions.Status != "match" ||
		!slices.Equal(normMatch.Conditions.ManifestA.Rmsn, []float64{1, 1}) {
		t.Fatalf("rmsn <= RNDOFF must normalize to 1.0 like Fortran, got %+v", normMatch.Conditions)
	}

	// Backward compatibility with manifests written on 02b0714 (which stored raw per-spectrum RMSN
	// without inheritance and without RNDOFF normalization): compare by effective first-spectrum RMSN.
	flag5 := 5
	oldRawA := &workspace.RunManifest{
		Version:      1,
		FieldWindow:  []float64{3300, 3301, 3300, 3301},
		WeightFlag:   &flag5,
		Rmsn:         []float64{2.0, 3.0},
		WeightSHA256: "same-weight",
		SolverSHA256: "same-solver",
		InputHashes:  map[string]string{"specIn/1": "s1", "specIn/2": "s2", "odfIn": "o1"},
		OdfTypes:     []int{0, 0},
	}
	newEffectiveB := &workspace.RunManifest{
		Version:      1,
		FieldWindow:  []float64{3300, 3301, 3300, 3301},
		WeightFlag:   &flag5,
		Rmsn:         []float64{2.0, 2.0},
		WeightSHA256: "same-weight",
		SolverSHA256: "same-solver",
		InputHashes:  map[string]string{"specIn/1": "s1", "specIn/2": "s2", "odfIn": "o1"},
		OdfTypes:     []int{0, 0},
	}
	if got := compareConditions(oldRawA, newEffectiveB); got.Status != "match" || len(got.Differences) != 0 {
		t.Fatalf("02b0714 manifest [2,3] vs new [2,2] must match, got %+v", got)
	}
	oldTinyA := *oldRawA
	oldTinyA.Rmsn = []float64{1e-17, 9.0}
	newOneB := *newEffectiveB
	newOneB.Rmsn = []float64{1.0, 1.0}
	if got := compareConditions(&oldTinyA, &newOneB); got.Status != "match" || len(got.Differences) != 0 {
		t.Fatalf("02b0714 manifest with rmsn[0] <= RNDOFF vs new [1,1] must match, got %+v", got)
	}
	oldSmallAboveRndOff := *oldRawA
	oldSmallAboveRndOff.Rmsn = []float64{1e-12, 9.0}
	if got := compareConditions(&oldSmallAboveRndOff, &newOneB); got.Status != "differ" || !slices.Equal(got.Differences, []string{"weights"}) {
		t.Fatalf("rmsn[0] > RNDOFF vs 1.0 must report differ [weights], got %+v", got)
	}
}

func TestCompareRunsMeasuredConditions(t *testing.T) {
	fixtures, solvers := os.Getenv("ODFR_UI_TEST_FIXTURES"), os.Getenv("ODFR_UI_TEST_SOLVERS")
	if fixtures == "" || solvers == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES and ODFR_UI_TEST_SOLVERS to compare staged solver runs")
	}
	solver := filepath.Join(solvers, "ODFR5_serial")
	if runtime.GOOS == "windows" {
		solver += ".exe"
	}
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	if err := copySet(filepath.Join(fixtures, "py40"), dir); err != nil {
		t.Fatal(err)
	}
	originalPar, err := os.ReadFile(filepath.Join(dir, "start.par"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	var manager runner.Manager
	run := func(label string) {
		t.Helper()
		result, err := manager.Run(ctx, runner.Request{Dir: dir, Bin: solver, Mode: runner.ModeCalc, Label: label}, nil)
		if err != nil || result.Status != "complete" || result.ExitCode != 0 {
			t.Fatalf("run %s: %+v, %v", label, result, err)
		}
	}
	compare := func(b string) *ConditionsComparison {
		t.Helper()
		result, err := (&Service{}).CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "a", LabelB: b})
		if err != nil {
			t.Fatal(err)
		}
		if result.Conditions == nil || result.Conditions.ManifestA == nil || result.Conditions.ManifestB == nil {
			t.Fatalf("no provenance for result a vs %s: %+v", b, result.Conditions)
		}
		return result.Conditions
	}
	run("a")
	run("b")
	same := compare("b")
	if same.Status != "match" || same.ManifestA.JobID == same.ManifestB.JobID ||
		same.ManifestA.InputHashes["parIn/1"] != fmt.Sprintf("%x", sha256.Sum256(originalPar)) ||
		!slices.Equal(same.ManifestA.FieldWindow, []float64{3270.5, 3449.5}) {
		t.Fatalf("same-input runs returned incorrect conditions: %+v", same)
	}
	weightPath := filepath.Join(dir, "weight")
	weight, err := os.ReadFile(weightPath)
	if err != nil {
		t.Fatal(err)
	}
	changed := bytes.Replace(weight, []byte("1.000000"), []byte("0.500000"), 1)
	if bytes.Equal(changed, weight) {
		t.Fatal("could not find the fixture weight to change")
	}
	if err := os.WriteFile(weightPath, changed, 0o600); err != nil {
		t.Fatal(err)
	}
	run("changed")
	differ := compare("changed")
	if differ.Status != "differ" || !slices.Equal(differ.Differences, []string{"weights"}) ||
		differ.ManifestA.WeightSHA256 != fmt.Sprintf("%x", sha256.Sum256(weight)) ||
		differ.ManifestB.WeightSHA256 != fmt.Sprintf("%x", sha256.Sum256(changed)) {
		t.Fatalf("weight change not tracked: %+v", differ)
	}

	var edited bool
	var editErr error
	result, err := manager.Run(ctx, runner.Request{Dir: dir, Bin: solver, Mode: runner.ModeCalc, Label: "edited"}, func(event runner.Event) {
		if event.Kind != "published" {
			return
		}
		// Reproduce a writer changing the result between install and indexing.
		path := filepath.Join(dir, "edited_start.dat")
		data, err := os.ReadFile(path)
		if err != nil {
			editErr = err
			return
		}
		editErr = os.WriteFile(path, append(data, '\n'), 0o600)
		edited = editErr == nil
	})
	if !edited || editErr != nil || err != nil || result.Status != "complete" {
		t.Fatalf("publication edit not exercised: result=%+v edited=%t editErr=%v err=%v", result, edited, editErr, err)
	}
	comparison, err := (&Service{}).CompareRuns(CompareRunsRequest{Dir: dir, LabelA: "a", LabelB: "edited"})
	if err != nil {
		t.Fatal(err)
	}
	if got := comparison.Conditions; got == nil || got.Status != "unknown" || got.ManifestA == nil || got.ManifestB != nil {
		t.Fatalf("wave5 job claimed a curve rewritten during publication: %+v", got)
	}
}
