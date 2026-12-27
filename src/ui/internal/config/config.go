// Package config owns settings shared by the desktop and console launchers.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

type Settings struct {
	Serial        string                       `json:"serial"`
	MPI           string                       `json:"mpi"`
	MPIExec       string                       `json:"mpiExec"`
	Theme         string                       `json:"theme"`
	Language      string                       `json:"language"`
	RecentFolders []string                     `json:"recentFolders"`
	Workspaces    map[string]WorkspaceSettings `json:"workspaces"`
}

type WorkspaceSettings struct {
	Label   string `json:"label"`
	NamPath string `json:"namPath"`
	Ranks   int    `json:"ranks"`
}

func settingsPath() (string, error) {
	if override := os.Getenv("ODFR_UI_CONFIG"); override != "" {
		return filepath.Abs(override)
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "ODFR5-UI", "settings.json"), nil
}

func Load() (*Settings, error) {
	path, err := settingsPath()
	if err != nil {
		return nil, err
	}
	settings := &Settings{Theme: "light", Language: "ru", RecentFolders: []string{},
		Workspaces: map[string]WorkspaceSettings{}}
	data, err := readSettingsFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return settings, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, settings); err != nil {
		return nil, fmt.Errorf("read settings %s: %w", path, err)
	}
	if settings.Theme != "light" && settings.Theme != "dark" {
		settings.Theme = "light"
	}
	if settings.Language != "en" && settings.Language != "ru" {
		settings.Language = "ru"
	}
	if settings.RecentFolders == nil {
		settings.RecentFolders = []string{}
	}
	if settings.Workspaces == nil {
		settings.Workspaces = map[string]WorkspaceSettings{}
	}
	return settings, nil
}

func Save(settings Settings) error {
	path, err := settingsPath()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return AtomicWrite(path, append(data, '\n'), 0o600)
}

// AtomicWrite replaces a file once all bytes have been written and closed.
func AtomicWrite(path string, data []byte, mode os.FileMode) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".odfr-write-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	err = file.Chmod(mode)
	if err == nil {
		_, err = file.Write(data)
	}
	if err = errors.Join(err, file.Close()); err != nil {
		return err
	}
	return replaceFile(file.Name(), path)
}

// Resolve respects explicit paths (including missing paths) before looking for
// bundled solvers. Never silently run another binary when a user pinned one.
func Resolve(configured, base string) (string, error) {
	executable, _ := os.Executable()
	return resolveAt(configured, base, executable)
}

func resolveAt(configured, base, executable string) (string, error) {
	names := []string{base}
	if configured != "" {
		if strings.ContainsAny(configured, "/\\") {
			absolute, err := filepath.Abs(configured)
			if err != nil {
				return "", err
			}
			configured = absolute
		}
		names = []string{configured}
	} else {
		switch base {
		case "ODFR_serial", "ODFR_mpi":
			names = append(names, strings.Replace(base, "ODFR_", "ODFR5_", 1))
		}
		if executable != "" {
			dir := filepath.Dir(executable)
			for _, name := range names {
				for _, location := range []string{dir, filepath.Join(dir, "..", "Resources")} {
					candidate := filepath.Join(location, name)
					if runtime.GOOS == "windows" && filepath.Ext(candidate) == "" {
						candidate += ".exe"
					}
					if path, err := exec.LookPath(candidate); err == nil {
						return path, nil
					}
				}
			}
		}
	}
	var first error
	for _, name := range names {
		path, err := exec.LookPath(name)
		if err == nil {
			return filepath.Abs(path)
		}
		if first == nil {
			first = fmt.Errorf("find %s: %w", name, err)
		}
	}
	return "", first
}
