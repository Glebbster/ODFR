//go:build !windows

package config

import "os"

func readSettingsFile(path string) ([]byte, error) {
	return os.ReadFile(path)
}

func replaceFile(from, to string) error {
	return os.Rename(from, to)
}
