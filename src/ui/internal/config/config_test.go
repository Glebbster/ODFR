package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestLoadRejectsMalformedSettings(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	t.Setenv("ODFR_UI_CONFIG", path)
	if err := os.WriteFile(path, []byte(`{"serial":`), 0o600); err != nil {
		t.Fatal(err)
	}
	settings, err := Load()
	var syntax *json.SyntaxError
	if settings != nil || !errors.As(err, &syntax) {
		t.Fatalf("expected a JSON error instead of defaults: %+v, %v", settings, err)
	}
}

func TestLoadNormalizesUnknownAppearance(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	t.Setenv("ODFR_UI_CONFIG", path)
	for _, tc := range []struct{ theme, language, wantTheme, wantLanguage string }{
		{"", "", "light", "en"},
		{"violet", "en", "light", "en"},
		{"dark", "xx", "dark", "en"},
		{"dark", "ru", "dark", "ru"},
		{"light", "en", "light", "en"},
	} {
		stored := Settings{Theme: tc.theme, Language: tc.language, Serial: "custom.exe"}
		if err := Save(stored); err != nil {
			t.Fatal(err)
		}
		got, err := Load()
		if err != nil || got.Theme != tc.wantTheme || got.Language != tc.wantLanguage || got.Serial != stored.Serial {
			t.Fatalf("theme=%q language=%q: got %+v, %v", tc.theme, tc.language, got, err)
		}
	}
}

func TestSettingsRoundTrip(t *testing.T) {
	t.Setenv("ODFR_UI_CONFIG", filepath.Join(t.TempDir(), "config", "settings.json"))
	settings, err := Load()
	if err != nil || settings.Theme != "light" || settings.Language != "en" || settings.Workspaces == nil {
		t.Fatalf("load defaults: %+v, %v", settings, err)
	}
	settings.RecentFolders = []string{"A", "B"}
	settings.Workspaces["A"] = WorkspaceSettings{Label: "углеродник", Ranks: 2, NamPath: "test.nam"}
	settings.Workspaces["B"] = WorkspaceSettings{Label: "it1"}
	if err := Save(*settings); err != nil {
		t.Fatal(err)
	}
	reloaded, err := Load()
	if err != nil || !reflect.DeepEqual(settings, reloaded) {
		t.Fatalf("round trip: %+v, %v", reloaded, err)
	}
	reloaded.Theme = "dark"
	if err := Save(*reloaded); err != nil {
		t.Fatal(err)
	}
	again, err := Load()
	if err != nil || again.Theme != "dark" || len(again.Workspaces) != 2 {
		t.Fatalf("replace settings: %+v, %v", again, err)
	}
}
