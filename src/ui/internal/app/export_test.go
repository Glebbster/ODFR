package app

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

func TestSaveExportTextAndBinary(t *testing.T) {
	dir := t.TempDir()
	var rawPNG bytes.Buffer
	if err := png.Encode(&rawPNG, image.NewGray(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	for _, export := range []struct {
		name, input string
		binary      bool
		want        []byte
	}{
		{"таблица.csv", "Сайт,Δ,σ\nСайт 1,0.5,0.4\n", false, []byte("Сайт,Δ,σ\nСайт 1,0.5,0.4\n")},
		{"спектр.png", "data:image/png;base64," + base64.StdEncoding.EncodeToString(rawPNG.Bytes()), true, rawPNG.Bytes()},
		{"test.png", base64.StdEncoding.EncodeToString(rawPNG.Bytes()), true, rawPNG.Bytes()},
	} {
		path := filepath.Join(dir, export.name)
		if err := os.WriteFile(path, []byte("old contents"), 0o644); err != nil {
			t.Fatal(err)
		}
		result, err := (&Service{}).SaveExport(export.input, export.binary, func() (string, error) { return path, nil })
		if err != nil || result != path {
			t.Fatalf("save %s = %q, %v", export.name, result, err)
		}
		got, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(got, export.want) {
			t.Fatalf("%s bytes did not match the input: %v", export.name, err)
		}
	}
}

func TestSaveExportCancelOrInvalidContent(t *testing.T) {
	result, err := (&Service{}).SaveExport("content", false, func() (string, error) { return "", nil })
	if result != "" || err != nil {
		t.Fatalf("on cancel got %q, %v", result, err)
	}
	for _, invalid := range []string{"invalid***", "data:image/svg+xml;base64,VGVzdA=="} {
		result, err := (&Service{}).SaveExport(invalid, true, func() (string, error) {
			t.Fatal("invalid binary payload reached the chooser")
			return "", nil
		})
		if result != "" || err == nil {
			t.Fatalf("accepted invalid payload %q: %q, %v", invalid, result, err)
		}
	}
}
