package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"odfr-ui/internal/odfr"
	"odfr-ui/internal/workspace"
)

func copySet(src, dst string) error {
	return filepath.WalkDir(src, func(path string, d os.DirEntry, e error) error {
		if e != nil {
			return e
		}
		relative, e := filepath.Rel(src, path)
		if e != nil {
			return e
		}
		out := filepath.Join(dst, relative)
		if d.IsDir() {
			return os.MkdirAll(out, 0700)
		}
		b, e := os.ReadFile(path)
		if e != nil {
			return e
		}
		return os.WriteFile(out, b, 0600)
	})
}
func fixtureDir(t *testing.T) string {
	t.Helper()
	root := os.Getenv("ODFR_UI_FIXTURES")
	if root == "" {
		root = os.Getenv("ODFR_UI_TEST_FIXTURES")
	}
	if root == "" {
		t.Skip("set ODFR_UI_TEST_FIXTURES for tests with real inputs")
	}
	return root
}
func fromSnapshot(t *testing.T, s *WorkspaceSnapshot) SaveRequest {
	t.Helper()
	var request SaveRequest
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &request); err != nil {
		t.Fatal(err)
	}
	return request
}
func TestEditorSaveReload(t *testing.T) {
	dir := t.TempDir()
	if err := copySet(filepath.Join(fixtureDir(t), "py40"), dir); err != nil {
		t.Fatal(err)
	}
	app := &Service{}
	s, err := app.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(s.Issues) > 0 || len(s.Tasks) != 1 || len(s.Tasks[0].Pars[0].Sites) != 4 {
		t.Fatalf("four-site workspace: %v", s.Issues)
	}
	req := fromSnapshot(t, s)
	p := req.Tasks[0].Pars[0]
	p.Sites[3].Content.Value += 0.125
	saved, err := app.SaveWorkspace(req)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Revision == s.Revision || saved.Tasks[0].Pars[0].Sites[3].Content != p.Sites[3].Content {
		t.Fatal("fourth-site edit did not survive reload")
	}
	if _, err = app.SaveWorkspace(req); err == nil {
		t.Fatal("expected stale revision conflict")
	}
}

func TestEditorResavesUndoWithCurrentRevision(t *testing.T) {
	dir := t.TempDir()
	if err := copySet(filepath.Join(fixtureDir(t), "py40"), dir); err != nil {
		t.Fatal(err)
	}
	// The stock fixture only has an optional ODF block for its first site.
	// Give every site its own block so the undo must change both input files.
	model := odfr.MinimalOdf(0, 4)
	model.Sites[3].Rows[0].Coefficients[0].Value = 0.125
	data, err := odfr.MarshalOdf(model)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "ODF.par"), data, 0600); err != nil {
		t.Fatal(err)
	}
	app := &Service{}
	original, err := app.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	edit := fromSnapshot(t, original)
	edit.Tasks[0].Pars[0].Sites = edit.Tasks[0].Pars[0].Sites[:3]
	edit.Tasks[0].Odf.Sites = edit.Tasks[0].Odf.Sites[:3]
	removed, err := app.SaveWorkspace(edit)
	if err != nil {
		t.Fatal(err)
	}
	if len(removed.Tasks[0].Pars[0].Sites) != 3 || len(removed.Tasks[0].Odf.Sites) != 3 {
		t.Fatal("site removal did not survive reloading the saved inputs")
	}
	undo := fromSnapshot(t, original)
	if _, err := app.SaveWorkspace(undo); err == nil {
		t.Fatal("save with stale revision succeeded")
	}
	undo.Revision = removed.Revision
	restored, err := app.SaveWorkspace(undo)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(restored.Tasks[0].Pars[0].Source, original.Tasks[0].Pars[0].Source) ||
		!bytes.Equal(restored.Tasks[0].Odf.Source, original.Tasks[0].Odf.Source) {
		t.Fatal("undo did not restore the original PAR and ODF bytes")
	}
	edit.Revision = restored.Revision
	redone, err := app.SaveWorkspace(edit)
	if err != nil {
		t.Fatal(err)
	}
	if redone.Revision != removed.Revision {
		t.Fatal("redo did not restore the removed state")
	}
}

func TestOpenAndValidateRealTasks(t *testing.T) {
	root := fixtureDir(t)
	for _, name := range []string{"smoke", "hgo", "py40", "lc-fl"} {
		t.Run(name, func(t *testing.T) {
			s, err := (&Service{}).OpenWorkspace(filepath.Join(root, name), "")
			if err != nil {
				t.Fatal(err)
			}
			if err := validateForRun(s); err != nil {
				t.Fatal(err)
			}
			if name == "lc-fl" && len(s.Tasks[0].Pars) != 14 {
				t.Fatal("missing PAR files")
			}
		})
	}
}

// Use the MXSITE=4 serial solver. The two workspaces are fully independent,
// including their NAM, PAR, ODF, spectra and freshly written DATs.
func TestSolverEquivalence(t *testing.T) {
	fixtures := fixtureDir(t)
	solver := os.Getenv("ODFR_UI_SERIAL")
	if solver == "" {
		solver = testSerialSolver(t)
	}
	for _, name := range []string{"smoke", "hgo", "py40", "lc-fl"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := &Service{}
			var outputs [2][]*odfr.Spectrum
			for variant := range outputs {
				dir := t.TempDir()
				if err := copySet(filepath.Join(fixtures, name), dir); err != nil {
					t.Fatal(err)
				}
				s, err := app.OpenWorkspace(dir, "")
				if err != nil || len(s.Issues) > 0 {
					t.Fatalf("open %s: %v, %v", name, err, s)
				}
				req := fromSnapshot(t, s)
				if variant == 1 {
					// Exercise the JSON boundary and physically rewrite every input.
					write := func(path string, original, data []byte, err error) {
						t.Helper()
						if err != nil {
							t.Fatal(err)
						}
						if !bytes.Equal(original, data) {
							t.Fatalf("round-trip changed %s", path)
						}
						if err = os.WriteFile(path, data, 0600); err != nil {
							t.Fatal(err)
						}
					}
					data, e := odfr.MarshalNam(req.Nam)
					write(req.Nam.Path, s.Nam.Source, data, e)
					for _, task := range req.Tasks {
						for _, p := range task.Pars {
							data, e := odfr.MarshalPar(p)
							write(p.Path, p.Source, data, e)
						}
						data, e := odfr.MarshalOdf(task.Odf)
						write(task.Odf.Path, task.Odf.Source, data, e)
					}
					_, err = app.SaveWorkspace(req)
					if err != nil {
						t.Fatal(err)
					}
				}
				for _, task := range req.Nam.Tasks {
					path := workspace.Resolve(dir, task.Spectra[0].ParIn)
					raw, err := os.ReadFile(path)
					if err != nil {
						t.Fatal(err)
					}
					// Independent one-byte reference edit, separate from Go serialization.
					at := bytes.IndexAny(raw, "0123456789")
					if at < 0 {
						t.Fatal("missing Kcontrol")
					}
					raw[at] = '2'
					if err = os.WriteFile(path, raw, 0600); err != nil {
						t.Fatal(err)
					}
					for _, sp := range task.Spectra {
						out := workspace.Resolve(dir, sp.SpecOut)
						if err = os.MkdirAll(filepath.Dir(out), 0700); err != nil {
							t.Fatal(err)
						}
						if err = os.Remove(out); err != nil && !errors.Is(err, os.ErrNotExist) {
							t.Fatal(err)
						}
					}
				}
				cmd := exec.Command(solver)
				cmd.Dir = dir
				log, e := cmd.CombinedOutput()
				if e != nil {
					t.Fatalf("%v: %s", e, log)
				}
				for _, task := range req.Nam.Tasks {
					for _, sp := range task.Spectra {
						spec, e := odfr.ReadODFRDat(workspace.Resolve(dir, sp.SpecOut))
						if e != nil {
							t.Fatalf("%v\n%s", e, log)
						}
						if len(spec.Hmod) == 0 || len(spec.SmodTotal) != len(spec.Hmod) {
							t.Fatal("missing model")
						}
						outputs[variant] = append(outputs[variant], spec)
					}
				}
			}
			for i, spec := range outputs[0] {
				other := outputs[1][i]
				spec.Path = ""
				other.Path = ""
				left, e := json.Marshal(spec)
				if e != nil {
					t.Fatal(e)
				}
				right, e := json.Marshal(other)
				if e != nil {
					t.Fatal(e)
				}
				if !bytes.Equal(left, right) {
					t.Fatalf("spectrum %d differs between original and editor round-trip", i+1)
				}
			}
			t.Logf("%d spectra identical, including components and SSE", len(outputs[0]))
		})
	}
}

func TestEmptyOutputPathsDoNotLoadFinal(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	nam := "1\n'ODF.par', '', 1\n'start.par', '', 'exp.esr', '', 0\nend\n"
	esr := "Spectr:\n3300.0 0.1\n3310.0 0.2\n"
	dat := " ODFR5, exp.esr, start.par, ODF.par\nMINPACK returned: ok\nC SSE_W= 1.0 SSE_UNW= 0.5 RED_W= 0.1 RED_UNW= 0.05\nC Spectrum= 1 NPTS= 2 SSE_W_SP= 1.0 SSE_UNW_SP= 0.5\n Hexp , Sexp , Hmod , Smod\n 3300.0 0.1 3300.0 0.11\n 3310.0 0.2 3310.0 0.19\n"
	odf := " 2\n 0 0.0 10\n"
	par := " 3 0 3\n 0 1\n 2 1\n 1 10\n 0.0 1.0 0\n 3305.0 -5.0 5.0\n 1e-5 1e-5 1e-6\n 0 0.0\n 0\n 1 0\n 0 0\n 0 0\n 1e-6 0\n 40 21 20 8 0\n 0 0 0\n flag\n 0 0 0 0 1 0\n 1 0 0 0 0 0 0 0\n 1 0 1 0 1 0 0 0\n 2.005 0 2.005 0 2.005 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 1e5 0 1e5 0 1e5 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n 0 0 0 0 0 0\n"
	for name, content := range map[string]string{
		"namODFR.nam":          nam,
		"ODF.par":              odf,
		"start.par":            par,
		"exp.esr":              esr,
		"углеродник_res.dat":   dat,
		"углеродник_res.par":   par,
		"углеродник_start.dat": dat,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	var app Service
	view, err := app.LoadSpectrumView(SpectrumViewRequest{Dir: dir, NamPath: "namODFR.nam", Label: "углеродник", Task: 0, Spectrum: 0})
	if err != nil {
		t.Fatal(err)
	}
	if view.Finish != nil || view.ResultPar != nil || view.ResultOdf != nil {
		t.Fatalf("empty output paths must not load Final curves or ResultPar: finish=%v par=%v odf=%v", view.Finish != nil, view.ResultPar != nil, view.ResultOdf != nil)
	}
	if view.Start == nil || len(view.Start.Hmod) != 2 {
		t.Fatalf("expected Start curve to still load: %+v", view.Start)
	}
}
