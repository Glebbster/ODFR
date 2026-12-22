package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"odfr-ui/internal/odfr"
)

func TestValidateModelingName(t *testing.T) {
	valid := []string{"hyp1", "run_2", "fit-alpha", "Гипотеза_1", "a.b"}
	for _, name := range valid {
		if err := ValidateModelingName(name); err != nil {
			t.Errorf("ValidateModelingName(%q) unexpected error: %v", name, err)
		}
	}
	invalid := []string{"", ".", "..", ".hidden", "a/b", `a\b`, "bad:name", strings.Repeat("a", 81)}
	for _, name := range invalid {
		if err := ValidateModelingName(name); err == nil {
			t.Errorf("ValidateModelingName(%q) expected error, got nil", name)
		}
	}
}

func TestPlanModelingSingleMultiSharedAndBranchOfBranch(t *testing.T) {
	dir := t.TempDir()
	// Single-task workspace with empty SpecOut on one slot and shared ParIn across tasks.
	baseNam := &odfr.NamFile{
		Path: filepath.Join(dir, CanonicalNam),
		Tasks: []odfr.NamTask{
			{
				Index:  1,
				OdfIn:  "ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{
					{ParIn: "start.par", ParOut: "res1.par", SpecIn: "s1.esr", SpecOut: "res1.dat", OdfType: 2},
					{ParIn: "start.par", ParOut: "res2.par", SpecIn: "s2.esr", SpecOut: "", OdfType: 2},
				},
			},
			{
				Index:  2,
				OdfIn:  "ODF.par",
				OdfOut: "ODFres.par",
				Spectra: []odfr.NamSpectrum{
					{ParIn: "other/start.par", ParOut: "res1.par", SpecIn: "s3.esr", SpecOut: "res1.dat", OdfType: 2},
				},
			},
		},
	}

	desc, err := PlanModeling(dir, baseNam, baseNam, "hyp1", ModelingOrigin{Kind: "draft"})
	if err != nil {
		t.Fatalf("PlanModeling: %v", err)
	}
	if desc.Version != 1 || desc.ID == "" || desc.Name != "hyp1" || desc.SourceNam != CanonicalNam {
		t.Fatalf("unexpected descriptor header: %+v", desc)
	}
	// Shared ParIn across task 1 spectra must map to the SAME physical file inside runs/hyp1/.
	if desc.Tasks[0].Spectra[0].ParIn != desc.Tasks[0].Spectra[1].ParIn {
		t.Fatalf("shared ParIn was duplicated: %q vs %q", desc.Tasks[0].Spectra[0].ParIn, desc.Tasks[0].Spectra[1].ParIn)
	}
	// Shared OdfIn across task 1 and task 2 must map to the SAME physical file.
	if desc.Tasks[0].OdfIn != desc.Tasks[1].OdfIn {
		t.Fatalf("shared OdfIn was duplicated: %q vs %q", desc.Tasks[0].OdfIn, desc.Tasks[1].OdfIn)
	}
	// Outputs must all be disjoint and live under runs/hyp1/.
	seenOut := map[string]bool{}
	seenIn := map[string]bool{}
	for ti, task := range desc.Tasks {
		for _, p := range []string{task.OdfIn} {
			if p != "" {
				if !strings.HasPrefix(p, "runs/hyp1/") {
					t.Fatalf("task %d OdfIn outside runs/hyp1/: %q", ti, p)
				}
				seenIn[strings.ToLower(p)] = true
			}
		}
		if task.OdfOut != "" {
			if !strings.HasPrefix(task.OdfOut, "runs/hyp1/") {
				t.Fatalf("task %d OdfOut outside runs/hyp1/: %q", ti, task.OdfOut)
			}
			key := strings.ToLower(task.OdfOut)
			if seenOut[key] || seenIn[key] {
				t.Fatalf("duplicate/colliding OdfOut %q", task.OdfOut)
			}
			seenOut[key] = true
		}
		for si, sp := range task.Spectra {
			if !strings.HasPrefix(sp.ParIn, "runs/hyp1/") {
				t.Fatalf("task %d spec %d ParIn outside runs/hyp1/: %q", ti, si, sp.ParIn)
			}
			seenIn[strings.ToLower(sp.ParIn)] = true
			for _, out := range []string{sp.ParOut, sp.SpecOut, sp.StartOut} {
				if out == "" {
					continue
				}
				if !strings.HasPrefix(out, "runs/hyp1/") {
					t.Fatalf("output outside runs/hyp1/: %q", out)
				}
				key := strings.ToLower(out)
				if seenOut[key] || seenIn[key] {
					t.Fatalf("colliding output %q", out)
				}
				seenOut[key] = true
			}
			if sp.StartOut == "" {
				t.Fatalf("task %d spec %d missing StartOut (even when SpecOut is empty)", ti, si)
			}
		}
	}

	// Branching from an already-managed modeling must strip runs/hyp1/ instead of nesting runs/hyp2/runs/hyp1/.
	effHyp1, err := ApplyLabel(baseNam, "")
	if err != nil {
		t.Fatal(err)
	}
	for i := range effHyp1.Tasks {
		effHyp1.Tasks[i].OdfIn = desc.Tasks[i].OdfIn
		effHyp1.Tasks[i].OdfOut = desc.Tasks[i].OdfOut
		for j := range effHyp1.Tasks[i].Spectra {
			effHyp1.Tasks[i].Spectra[j].ParIn = desc.Tasks[i].Spectra[j].ParIn
			effHyp1.Tasks[i].Spectra[j].ParOut = desc.Tasks[i].Spectra[j].ParOut
			effHyp1.Tasks[i].Spectra[j].SpecOut = desc.Tasks[i].Spectra[j].SpecOut
		}
	}
	desc2, err := PlanModeling(dir, baseNam, effHyp1, "hyp2", ModelingOrigin{Kind: "draft", SourceLabel: "hyp1"})
	if err != nil {
		t.Fatalf("PlanModeling branch-of-branch: %v", err)
	}
	if strings.Contains(desc2.Tasks[0].Spectra[0].ParIn, "runs/hyp1") {
		t.Fatalf("branch-of-branch nested old runs prefix: %q", desc2.Tasks[0].Spectra[0].ParIn)
	}
	if desc2.Tasks[0].Spectra[0].ParIn != "runs/hyp2/start.par" {
		t.Fatalf("unexpected branch-of-branch ParIn: %q", desc2.Tasks[0].Spectra[0].ParIn)
	}
}

func TestModelingNameCollisionsAndNamIsolation(t *testing.T) {
	dir := t.TempDir()
	nam := &odfr.NamFile{
		Path: filepath.Join(dir, CanonicalNam),
		Tasks: []odfr.NamTask{{
			Index:   1,
			OdfIn:   "ODF.par",
			OdfOut:  "ODFres.par",
			Spectra: []odfr.NamSpectrum{{ParIn: "start.par", ParOut: "res.par", SpecIn: "s.esr", SpecOut: "res.dat", OdfType: 0}},
		}},
	}
	// Existing base start file (res_start.dat) must NOT be discovered as a phantom legacy label "res".
	if err := os.WriteFile(filepath.Join(dir, "res_start.dat"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := Labels(dir, nam); len(got) != 0 {
		t.Fatalf("base res_start.dat leaked phantom label: %v", got)
	}
	// Existing legacy flat output blocks creating a managed modeling with the same name.
	if err := os.WriteFile(filepath.Join(dir, "legacy1_res.dat"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := CheckModelingNameAvailable(dir, nam, "legacy1"); !errors.Is(err, ErrModelingExists) {
		t.Fatalf("expected ErrModelingExists against legacy label, got %v", err)
	}
	if runtime.GOOS == "windows" {
		if err := CheckModelingNameAvailable(dir, nam, "LEGACY1"); !errors.Is(err, ErrModelingExists) {
			t.Fatalf("expected case-insensitive collision on Windows, got %v", err)
		}
	}

	// Existing folder under runs/ blocks creating a colliding name.
	if err := os.MkdirAll(filepath.Join(dir, ManagedRunsDir, "Alpha"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := CheckModelingNameAvailable(dir, nam, "Alpha"); !errors.Is(err, ErrModelingExists) {
		t.Fatalf("expected ErrModelingExists for Alpha, got %v", err)
	}
	if runtime.GOOS == "windows" {
		if err := CheckModelingNameAvailable(dir, nam, "alpha"); !errors.Is(err, ErrModelingExists) {
			t.Fatalf("expected Windows case-insensitive ErrModelingExists for alpha, got %v", err)
		}
	}

	// Alternate NAM must not discover modelings belonging to namODFR.nam.
	altNam := &odfr.NamFile{
		Path:  filepath.Join(dir, "alt.nam"),
		Tasks: nam.Tasks,
	}
	desc, err := PlanModeling(dir, nam, nam, "beta", ModelingOrigin{Kind: "draft"})
	if err != nil {
		t.Fatal(err)
	}
	descPath := ModelingDescriptorPath(dir, "beta")
	if err := os.MkdirAll(filepath.Dir(descPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := writeManifestJSON(descPath, desc); err != nil {
		t.Fatal(err)
	}
	if got := DiscoverModelings(dir, nam); len(got) != 1 || got[0].Name != "beta" {
		t.Fatalf("DiscoverModelings(nam) = %+v, want [beta]", got)
	}
	if got := DiscoverModelings(dir, altNam); len(got) != 0 {
		t.Fatalf("DiscoverModelings(altNam) leaked modeling from namODFR.nam: %+v", got)
	}
	// ListRuns includes empty managed modeling AND base "" when any managed modeling exists.
	runs, err := ListRuns(dir, nam, 0)
	if err != nil {
		t.Fatalf("ListRuns: %v", err)
	}
	var sawBase, sawBeta, sawLegacy bool
	for _, r := range runs {
		switch r.Label {
		case "":
			sawBase = true
		case "beta":
			sawBeta = r.Managed && r.ModelID == desc.ID
		case "legacy1":
			sawLegacy = r.Legacy
		}
	}
	if !sawBase || !sawBeta || !sawLegacy {
		t.Fatalf("ListRuns missing expected entries (base=%v beta=%v legacy=%v): %+v", sawBase, sawBeta, sawLegacy, runs)
	}
}

func TestManagedModelingRejectsCopiedIdentityAndForeignPaths(t *testing.T) {
	dir := t.TempDir()
	nam := &odfr.NamFile{Path: filepath.Join(dir, CanonicalNam), Tasks: []odfr.NamTask{{
		Index: 1, OdfIn: "ODF.par", OdfOut: "ODFres.par",
		Spectra: []odfr.NamSpectrum{{ParIn: "start.par", ParOut: "res.par", SpecIn: "s.esr", SpecOut: "res.dat"}},
	}}}
	plan := func(name string) *ModelingDescriptor {
		t.Helper()
		d, err := PlanModeling(dir, nam, nam, name, ModelingOrigin{Kind: "draft"})
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	write := func(name string, d *ModelingDescriptor) {
		t.Helper()
		path := ModelingDescriptorPath(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := writeManifestJSON(path, d); err != nil {
			t.Fatal(err)
		}
	}
	a, b := plan("A"), plan("B")
	write("A", a)
	for _, tc := range []struct {
		name   string
		mutate func(*ModelingDescriptor)
	}{
		{"folder copy", func(d *ModelingDescriptor) { *d = *a }},
		{"duplicate ID", func(d *ModelingDescriptor) { d.ID = a.ID }},
		{"root PAR", func(d *ModelingDescriptor) { d.Tasks[0].Spectra[0].ParIn = "start.par" }},
		{"sibling ODF", func(d *ModelingDescriptor) { d.Tasks[0].OdfIn = "runs/A/ODF.par" }},
		{"start traversal", func(d *ModelingDescriptor) { d.Tasks[0].Spectra[0].StartOut = "runs/B/../A/res_start.dat" }},
		{"absolute path", func(d *ModelingDescriptor) { d.Tasks[0].Spectra[0].SpecOut = filepath.Join(dir, "res.dat") }},
		{"descriptor output", func(d *ModelingDescriptor) { d.Tasks[0].OdfOut = "runs/B/" + ModelingDescriptorFile }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := *b
			d.Tasks = append([]ModelingTaskPaths(nil), b.Tasks...)
			d.Tasks[0].Spectra = append([]ModelingSpectrumPaths(nil), b.Tasks[0].Spectra...)
			tc.mutate(&d)
			write("B", &d)
			if target, err := ResolveRunTarget(dir, nam, "B"); err == nil {
				t.Errorf("accepted unsafe target %+v", target)
			}
			for _, m := range DiscoverModelings(dir, nam) {
				if m.Name == "B" {
					t.Error("unsafe model was offered for editing")
				}
			}
			if tc.name == "folder copy" {
				if _, err := ResolveRunTarget(dir, nam, "A"); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
	write("B", b)
	if _, err := ResolveRunTarget(dir, nam, "B"); err != nil {
		t.Fatal(err)
	}
}
