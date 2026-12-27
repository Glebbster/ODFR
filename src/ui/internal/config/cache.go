package config

import (
	"os"
	"path/filepath"
)

func CacheDir() (string, error) {
	if override := os.Getenv("ODFR_UI_CACHE"); override != "" {
		base, err := filepath.Abs(override)
		return filepath.Join(base, "ODFR5-UI"), err
	}
	base, err := os.UserCacheDir()
	return filepath.Join(base, "ODFR5-UI"), err
}
