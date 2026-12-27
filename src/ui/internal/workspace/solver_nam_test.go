package workspace

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const recoveryOriginal = "1\nODF.par,ODFres.par,1\nstart.par,res.par,input.esr,res.dat,0\nend\n"
const recoveryPhaseOne = "1\nODF.par,calc.par,1\nstart.par,calc.par,input.esr,calc.dat,0\nend\n"
const recoveryPhaseTwo = "1\nODF.par,fit.par,1\nstart.par,fit.par,input.esr,fit.dat,0\nend\n"

func writeRecoveryFile(t *testing.T, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func readRecoveryFile(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func recoveryStage(t *testing.T, dir string) string {
	t.Helper()
	stage, err := os.MkdirTemp(dir, runStagePrefix)
	if err != nil {
		t.Fatal(err)
	}
	return stage
}

func TestSolverNamRecoveryReadsOriginalBeforeRestoring(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, CanonicalNam)
	writeRecoveryFile(t, path, recoveryOriginal)
	stage := recoveryStage(t, dir)
	transaction, err := BeginSolverNam(dir, stage)
	if err != nil {
		t.Fatal(err)
	}
	if err := transaction.Write([]byte(recoveryPhaseOne)); err != nil {
		t.Fatal(err)
	}
	staged := readRecoveryFile(t, path)
	if err := transaction.Write([]byte(recoveryPhaseTwo)); err != nil {
		t.Fatal(err)
	}
	// A process can die before replacing phase one's file with phase two's.
	writeRecoveryFile(t, path, string(staged))
	legacy := recoveryStage(t, dir)
	writeRecoveryFile(t, filepath.Join(legacy, namBackupName), recoveryPhaseTwo)

	opened, err := Open(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := opened.Nam.Tasks[0].Spectra[0].ParOut; got != "res.par" {
		t.Fatalf("read a staged result path %q", got)
	}
	if current := readRecoveryFile(t, path); !bytes.Equal(staged, current) {
		t.Fatal("read changed the canonical NAM")
	}
	if err := RecoverSolverNam(dir); err != nil {
		t.Fatal(err)
	}
	if got := string(readRecoveryFile(t, path)); got != recoveryOriginal {
		t.Fatalf("canonical NAM changed: %q", got)
	}
	if got := string(readRecoveryFile(t, filepath.Join(stage, namBackupName))); got != recoveryOriginal {
		t.Fatal("recovery removed or changed the abandoned original backup")
	}
}

func TestSolverNamRecoveryProtectsUserChanges(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, CanonicalNam)
	writeRecoveryFile(t, path, recoveryOriginal)
	stage := recoveryStage(t, dir)
	transaction, err := BeginSolverNam(dir, stage)
	if err != nil {
		t.Fatal(err)
	}
	if err := transaction.Write([]byte(recoveryPhaseOne)); err != nil {
		t.Fatal(err)
	}
	edited := strings.Replace(string(readRecoveryFile(t, path)), "calc.dat", "edited.dat", 1)
	writeRecoveryFile(t, path, edited)
	if _, err := Open(dir, ""); err == nil || !strings.Contains(err.Error(), filepath.Join(stage, namBackupName)) {
		t.Fatalf("missing edited-NAM recovery warning: %v", err)
	}
	if err := RecoverSolverNam(dir); err == nil {
		t.Fatal("recovered an edited NAM")
	}
	if got := string(readRecoveryFile(t, path)); got != edited {
		t.Fatal("changed the user's edit")
	}

	writeRecoveryFile(t, path, recoveryPhaseTwo)
	opened, err := Open(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := opened.Nam.Tasks[0].Spectra[0].SpecOut; got != "fit.dat" {
		t.Fatalf("ignored the full replacement: %q", got)
	}
	if err := RecoverSolverNam(dir); err != nil {
		t.Fatal(err)
	}
	if err := transaction.Restore(); err == nil {
		t.Fatal("restored over a live external write")
	}
	if err := transaction.Write([]byte(recoveryPhaseOne)); err == nil {
		t.Fatal("overwrote a live external write")
	}
	if got := string(readRecoveryFile(t, path)); got != recoveryPhaseTwo {
		t.Fatal("overwrote the full replacement")
	}
}

func TestSolverNamRecoveryRequiresLegacyEvidence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, CanonicalNam)
	writeRecoveryFile(t, path, recoveryPhaseOne)
	stage := recoveryStage(t, dir)
	backup := filepath.Join(stage, namBackupName)
	writeRecoveryFile(t, backup, recoveryOriginal)
	other := recoveryStage(t, dir)
	otherBackup := filepath.Join(other, namBackupName)
	writeRecoveryFile(t, otherBackup, recoveryPhaseTwo)
	_, err := Open(dir, CanonicalNam)
	if err == nil || !strings.Contains(err.Error(), backup) || !strings.Contains(err.Error(), otherBackup) {
		t.Fatalf("expected clear recovery instructions for both legacy files: %v", err)
	}
	if err := RecoverSolverNam(dir); err == nil {
		t.Fatal("legacy recovery guessed which NAM to use")
	}
	if got := string(readRecoveryFile(t, path)); got != recoveryPhaseOne {
		t.Fatal("changed the unidentified NAM")
	}
	writeRecoveryFile(t, filepath.Join(dir, "alternate.nam"), recoveryOriginal)
	if _, err := Open(dir, "alternate.nam"); err != nil {
		t.Fatalf("alternate input should remain available: %v", err)
	}
}

func TestSolverNamRecoveryWithNoOriginal(t *testing.T) {
	dir := t.TempDir()
	stage := recoveryStage(t, dir)
	transaction, err := BeginSolverNam(dir, stage)
	if err != nil {
		t.Fatal(err)
	}
	if err := transaction.Write([]byte(recoveryPhaseOne)); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(dir, CanonicalNam); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("temporary NAM was visible as an explicit input: %v", err)
	}
	writeRecoveryFile(t, filepath.Join(dir, "alternate.nam"), recoveryOriginal)
	opened, err := Open(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := filepath.Base(opened.Nam.Path); got != "alternate.nam" {
		t.Fatalf("selected %q", got)
	}
	if err := RecoverSolverNam(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, CanonicalNam)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("temporary canonical NAM survived recovery: %v", err)
	}
}
