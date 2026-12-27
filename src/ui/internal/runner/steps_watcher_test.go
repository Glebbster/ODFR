package runner

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStepWatcherReportsOnlyCompletedNewFrames(t *testing.T) {
	dir := t.TempDir()
	var events []Event
	add := func(fit, name, contents string) {
		t.Helper()
		path := filepath.Join(dir, "optimization_steps", fit, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(contents), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	const partial = "# iteration 1\n# evaluation 5\n# SSE_W 2.0\n# SSE_UNW 4.0\n# spectrum field model\n1 3300 0.1\n2 3301 0.2\n"
	add("fit_000001", "step_000000.dat", partial+"# complete\n")
	watcher := newStepWatcher(dir, true, []int{1, 2}, func(event Event) { events = append(events, event) })
	watcher.logLine(" Simulation   2:")
	watcher.logLine("Optimization steps: optimization_steps/fit_000001")
	add("fit_000002", "step_000000.dat", partial)
	watcher.logLine("Optimization steps: optimization_steps/fit_000002")
	watcher.poll()
	if len(events) != 0 {
		t.Fatalf("reported old/incomplete frames: %+v", events)
	}
	add("fit_000002", "step_000000.dat", partial+"# complete\n\n")
	watcher.poll()
	watcher.poll()
	if len(events) != 1 || events[0].Task != 2 || events[0].Step.Evaluations != 5 || len(events[0].Step.Spectra) != 2 {
		t.Fatalf("expected one complete, grouped frame: %+v", events)
	}
}

func makeTempDat(spectrum, npts int, sseW, sseUnw float64, rows int, offset float64) string {
	var b strings.Builder
	b.WriteString("                , temp 1.dat     ,                ,                \n")
	b.WriteString("MINPACK returned: Does not complete               \n")
	fmt.Fprintf(&b, "C SSE_W= %.8g SSE_UNW= %.8g RED_W= 1.0 RED_UNW= 1.0\n", sseW, sseUnw)
	fmt.Fprintf(&b, "C Spectrum= %2d NPTS= %d SSE_W_SP= %.8g SSE_UNW_SP= %.8g\n", spectrum, npts, sseW, sseUnw)
	b.WriteString("  Hexp       ,     Sexp     ,     Hmod    ,      Smod     \n")
	for i := 0; i < rows; i++ {
		field := 3300.0 + float64(i)
		sig := offset + 0.1*float64(i+1)
		fmt.Fprintf(&b, " %10.4f %14.5g %10.4f %14.5g %14.5g %14.5g\n",
			field, sig, field, sig, sig*0.6, sig*0.4)
	}
	return b.String()
}

func TestTempWatcherIgnoresStaleAndPartialAndTracksMultiSpectrum(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// Pre-existing stale temp files from a previous run.
	write("temp 1.dat", makeTempDat(1, 3, 99.0, 99.0, 3, 0.1))
	write("temp 2.dat", makeTempDat(2, 3, 99.0, 99.0, 3, 0.2))

	var events []Event
	watcher := newStepWatcher(dir, false, []int{2}, func(event Event) { events = append(events, event) })
	watcher.logLine(" Simulation   1:")

	// Stale pre-run files must not be emitted.
	watcher.poll()
	if len(events) != 0 {
		t.Fatalf("emitted stale pre-run temp files: %+v", events)
	}

	// Truncated temp 1.dat (only 2 of 3 NPTS) must be skipped.
	write("temp 1.dat", makeTempDat(1, 3, 12.5, 25.0, 2, 0.5))
	write("temp 2.dat", makeTempDat(2, 3, 12.5, 25.0, 3, 0.6))
	watcher.poll()
	if len(events) != 0 {
		t.Fatalf("emitted truncated temp frame: %+v", events)
	}

	// Torn multi-spectrum state (temp 1.dat has new SSE_W while temp 2.dat still has old SSE_W).
	write("temp 1.dat", makeTempDat(1, 3, 10.0, 20.0, 3, 0.7))
	write("temp 2.dat", makeTempDat(2, 3, 12.5, 25.0, 3, 0.6))
	watcher.poll()
	if len(events) != 0 {
		t.Fatalf("emitted torn multi-spectrum frame: %+v", events)
	}

	// Complete consistent frame for both spectra.
	write("temp 2.dat", makeTempDat(2, 3, 10.0, 20.0, 3, 0.8))
	watcher.poll()
	watcher.poll() // duplicate must be ignored
	if len(events) != 1 {
		t.Fatalf("expected 1 frame, got %d", len(events))
	}
	got := events[0]
	if got.Task != 1 || got.Step == nil || got.Step.Iteration != 0 || len(got.Step.Spectra) != 2 {
		t.Fatalf("unexpected first temp frame: %+v", got)
	}
	if _, hasStatus := got.Step.Metadata["fit_status"]; hasStatus {
		t.Fatalf("transient fit_status must be stripped from live temp frames: %+v", got.Step.Metadata)
	}
	if len(got.Step.Spectra[0].Components) != 2 || got.Step.Metadata["sse_w"] != 10.0 {
		t.Fatalf("unexpected spectrum payload: %+v", got.Step.Spectra[0])
	}

	// Simulate NL2SOL stdout logging (including Spectrum SSE contributions block that must not reset iter).
	watcher.logLine("  it        LOSS_W        LOSS_UNW   (spectrum contrib below)")
	watcher.logLine("   3   4.50000E+00   9.00000E+00")
	watcher.logLine("  Spectrum SSE contributions:")
	watcher.logLine("       1        2.000000E+00        4.000000E+00")
	watcher.logLine("       2        2.500000E+00        5.000000E+00")

	write("temp 1.dat", makeTempDat(1, 3, 4.5, 9.0, 3, 1.1))
	write("temp 2.dat", makeTempDat(2, 3, 4.5, 9.0, 3, 1.2))
	watcher.poll()
	if len(events) != 2 || events[1].Step.Iteration != 3 {
		t.Fatalf("expected second frame at iteration 3, got %+v", events)
	}
}

func TestCmdForDisablesOptimizationStepsByDefault(t *testing.T) {
	t.Setenv("ODFR_OPTIMIZATION_STEPS", "1")

	lastEnv := func(env []string, key string) string {
		prefix := key + "="
		val := ""
		for _, item := range env {
			if strings.HasPrefix(strings.ToUpper(item), strings.ToUpper(prefix)) {
				val = item[len(prefix):]
			}
		}
		return val
	}

	cmdOff := cmdFor(t.TempDir(), []string{"solver"}, false)
	if got := lastEnv(cmdOff.Env, "ODFR_OPTIMIZATION_STEPS"); got != "0" {
		t.Fatalf("expected ODFR_OPTIMIZATION_STEPS=0 by default, got %q", got)
	}

	cmdOn := cmdFor(t.TempDir(), []string{"solver"}, true)
	if got := lastEnv(cmdOn.Env, "ODFR_OPTIMIZATION_STEPS"); got != "1" {
		t.Fatalf("expected ODFR_OPTIMIZATION_STEPS=1 when steps=true, got %q", got)
	}
}
