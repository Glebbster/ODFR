package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"odfr-ui/internal/config"
	"odfr-ui/internal/odfr"
	"odfr-ui/internal/runner"
	"odfr-ui/internal/workspace"
)

func TestCodedErrorTransport(t *testing.T) {
	cause := errors.New("the workspace is in use")
	coded := &CodedError{
		Code: "workspace_busy", Message: cause.Error(),
		Params: map[string]string{"dir": `C:\Работа\mix ] "A"`},
	}
	err := fmt.Errorf("open workspace: %w", codedCause{coded, cause})
	encoded := FormatError(err)
	if got := ParseErrorCode(encoded); !reflect.DeepEqual(got, ErrorDetails(err)) || got.Message != err.Error() {
		t.Fatalf("round trip encoded %q as %+v, want %+v", encoded, got, ErrorDetails(err))
	}
	if !strings.HasSuffix(encoded, "] "+err.Error()) || !errors.Is(err, cause) {
		t.Fatalf("wrapper lost the readable diagnostic or original cause: %v", err)
	}
	transported := TransportError(err)
	if transported.Error() != encoded || TransportError(transported) != transported || FormatError(transported) != encoded {
		t.Fatalf("transport error was misencoded or wrapped twice: %v", transported)
	}
	if !errors.Is(transported, cause) || !reflect.DeepEqual(ErrorDetails(transported), ErrorDetails(err)) {
		t.Fatalf("transport lost the original cause or readable text: %v", transported)
	}
	data, err := json.Marshal(coded)
	if err != nil {
		t.Fatal(err)
	}
	var decoded CodedError
	if err := json.Unmarshal(data, &decoded); err != nil || !reflect.DeepEqual(&decoded, coded) {
		t.Fatalf("JSON round trip: %+v, %v", decoded, err)
	}
	if FormatError(nil) != "" || FormatError(cause) != cause.Error() || ErrorDetails(cause) != nil {
		t.Fatal("an ordinary error should keep its original diagnostic")
	}
	if TransportError(nil) != nil || TransportError(cause) != cause {
		t.Fatal("transport should return nil and ordinary errors unchanged")
	}
	for _, plain := range []string{"an ordinary error", "[ODFR_ERR:unexpected", "[ODFR_ERR:???] error", "[ODFR_ERR:e30] error"} {
		if got := ParseErrorCode(plain); got != nil {
			t.Errorf("parsed an ordinary or malformed message %q as %+v", plain, got)
		}
	}
}

func TestRunNativeCodedErrors(t *testing.T) {
	dir := codedErrorWorkspace(t, 3, "res.dat", false)
	service := NewService(t.Context(), nil)
	bin := filepath.Join(dir, "missing-solver.exe")
	req := runner.Request{Dir: dir, Bin: bin}
	result, err := service.RunNative(t.Context(), req, nil)
	requireCodedError(t, err, "solver_not_found", map[string]string{"binary": bin})
	if result.Status != "failed" || result.Error != err.Error() || !strings.HasPrefix(err.Error(), "find "+bin+": ") {
		t.Fatalf("solver lookup: result %+v, err %v", result, err)
	}
	if err := os.Remove(filepath.Join(dir, "start.par")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(dir, "exp.esr")); err != nil {
		t.Fatal(err)
	}
	result, err = service.RunNative(t.Context(), req, nil)
	requireCodedError(t, err, "missing_input", map[string]string{"task": "1", "spectrum": "1", "role": "parIn", "path": "start.par"})
	const expected = `missing solver inputs: task 1 spectrum 1: parIn "start.par", task 1 spectrum 1: specIn "exp.esr"`
	if result.Error != expected || err.Error() != expected {
		t.Fatalf("missing inputs: result %+v, err %v", result, err)
	}
}

func TestDesktopRunFinishedCodedErrors(t *testing.T) {
	for _, tc := range []struct {
		name       string
		mode       string
		kcontrol   int
		output     string
		descending bool
		label      string
		code       string
		message    string
		params     map[string]string
	}{
		{
			name: "reversed field precedes label validation", mode: runner.ModeCalc, kcontrol: 3,
			output: "res.dat", descending: true, label: "bad/label",
			code: "reversed_field", message: "experimental field must increase for ODFR",
			params: map[string]string{"task": "1", "spectrum": "1", "path": "exp.esr"},
		},
		{
			name: "invalid fit control", mode: runner.ModeFit, kcontrol: 2, output: "res.dat",
			code: "invalid_fit_kcontrol", message: "start.par has Kcontrol=2",
			params: map[string]string{"task": "1", "path": "start.par", "kcontrol": "2"},
		},
		{
			name: "empty output", mode: runner.ModeFit, kcontrol: 3, output: "''",
			code: "empty_outputs", message: "output paths (ParOut/SpecOut) are empty in NAM",
			params: map[string]string{"task": "1", "spectrum": "1", "kind": "SpecOut"},
		},
		{
			name: "invalid label", mode: runner.ModeCalc, kcontrol: 3, output: "res.dat", label: "bad/label",
			code: "invalid_label", message: `invalid run label "bad/label"`,
			params: map[string]string{"label": "bad/label"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := codedErrorWorkspace(t, tc.kcontrol, tc.output, tc.descending)
			self, err := os.Executable()
			if err != nil {
				t.Fatal(err)
			}
			if err := config.Save(config.Settings{Serial: self}); err != nil {
				t.Fatal(err)
			}
			// A canceled context prevents launching the test executable if validation regresses.
			ctx, cancel := context.WithCancel(t.Context())
			cancel()
			finished := make(chan map[string]any, 1)
			service := NewService(ctx, func(name string, data any) {
				if name == "run:finished" {
					finished <- data.(map[string]any)
				}
			})
			req := RunRequest{Dir: dir, Label: tc.label}
			if tc.mode == runner.ModeCalc {
				err = service.RunSingleCalc(req)
			} else {
				err = service.RunFit(req)
			}
			if err != nil {
				t.Fatal(err)
			}
			select {
			case result := <-finished:
				details, _ := result["codedError"].(*CodedError)
				if details == nil || details.Code != tc.code || !reflect.DeepEqual(details.Params, tc.params) {
					t.Fatalf("run:finished error %+v, want %s %+v", details, tc.code, tc.params)
				}
				if result["status"] != "failed" || result["mode"] != tc.mode || result["error"] != details.Message ||
					!strings.Contains(details.Message, tc.message) {
					t.Fatalf("run:finished legacy fields %+v", result)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("did not receive run:finished")
			}
		})
	}
}

func TestWorkspaceCodedErrors(t *testing.T) {
	dir := codedErrorWorkspace(t, 3, "res.dat", false)
	service := NewService(t.Context(), nil)
	snapshot, err := service.OpenWorkspace(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.SaveWorkspace(SaveRequest{Dir: dir, Nam: snapshot.Nam, Revision: "stale"})
	requireCodedError(t, err, "revision_conflict", map[string]string{"path": snapshot.Nam.Path})
	if err.Error() != "workspace changed on disk; reopen it before saving" {
		t.Fatalf("stale revision changed the user diagnostic: %v", err)
	}
	const invalidLabel = "bad/label"
	_, err = service.ApplyRunLabel(dir, "", invalidLabel)
	requireCodedError(t, err, "invalid_label", map[string]string{"label": invalidLabel})
	if err.Error() != `invalid run label "bad/label"` {
		t.Fatalf("invalid label changed the user diagnostic: %v", err)
	}
	lease, err := workspace.Acquire(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close()
	err = service.RunSingleCalc(RunRequest{Dir: dir})
	requireCodedError(t, err, "workspace_busy", map[string]string{"dir": dir})
	if !errors.Is(err, workspace.ErrBusy) {
		t.Fatalf("workspace busy lost the original cause: %v", err)
	}
}

func TestRunSingleCalcCodedMissingParameterFile(t *testing.T) {
	dir := codedErrorWorkspace(t, 3, "res.dat", false)
	path := filepath.Join(dir, "start.par")
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	err := NewService(t.Context(), nil).RunSingleCalc(RunRequest{Dir: dir})
	requireCodedError(t, err, "missing_input", map[string]string{"task": "1", "spectrum": "1", "role": "parIn", "path": "start.par"})
	if !strings.Contains(err.Error(), path) {
		t.Fatalf("missing PAR error lost the original diagnostic: %v", err)
	}
}

func requireCodedError(t *testing.T, err error, code string, params map[string]string) {
	t.Helper()
	got := ErrorDetails(err)
	if got == nil || got.Code != code || !reflect.DeepEqual(got.Params, params) {
		t.Fatalf("err=%v, coded error=%+v, want %s %+v", err, got, code, params)
	}
}

func codedErrorWorkspace(t *testing.T, kcontrol int, output string, descending bool) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(dir, "settings.json"))
	t.Setenv("ODFR_UI_CACHE", t.TempDir())
	par, err := odfr.MarshalPar(&odfr.ParFile{
		B0: 3300, Nfld: 2, Naver: 1, KeySpExp: 1, Kcontrol: kcontrol, Sites: make([]odfr.SiteParams, 1),
	})
	if err != nil {
		t.Fatal(err)
	}
	odf, err := odfr.MarshalOdf(odfr.MinimalOdf(0, 1))
	if err != nil {
		t.Fatal(err)
	}
	nam := fmt.Sprintf("1\nODF.par,ODFres.par, 1\nstart.par,res.par,exp.esr,%s, 0\nend\n", output)
	esr := "Spectr:\n3300 0.1\n3310 0.2\n"
	if descending {
		esr = "Spectr:\n3310 0.2\n3300 0.1\n"
	}
	for name, data := range map[string][]byte{"namODFR.nam": []byte(nam), "start.par": par, "exp.esr": []byte(esr), "ODF.par": odf} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}
