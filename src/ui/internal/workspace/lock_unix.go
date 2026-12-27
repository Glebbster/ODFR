//go:build darwin || linux

package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

func canonicalExistingPath(path string) (string, error) {
	return filepath.EvalSymlinks(path)
}

func tryLock(file *os.File, exclusive bool) error {
	mode := syscall.LOCK_SH
	if exclusive {
		mode = syscall.LOCK_EX
	}
	err := syscall.Flock(int(file.Fd()), mode|syscall.LOCK_NB)
	if errors.Is(err, syscall.EWOULDBLOCK) {
		return ErrBusy
	}
	return err
}
