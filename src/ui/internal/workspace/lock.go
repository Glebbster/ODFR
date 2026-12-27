package workspace

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"odfr-ui/internal/config"
)

var ErrBusy = errors.New("the workspace is in use")

// Lock coordinates a launcher run or an editor save with other launcher
// instances. Closing the handle also releases the lock on process exit.
func Lock(dir string) (func() error, error) {
	lease, err := Acquire(dir)
	if err != nil {
		return nil, err
	}
	return lease.Close, nil
}

// Lease is an exclusive workspace lock shared by editors and launchers.
type Lease struct {
	dir  string
	file *os.File
}

func Acquire(dir string) (*Lease, error) {
	dir, err := lockDirectory(dir)
	if err != nil {
		return nil, err
	}
	file, err := lockKey(dir)
	if err != nil {
		return nil, err
	}
	return &Lease{dir: dir, file: file}, nil
}

// LockRunTarget reserves the logical target of a staged run.
func LockRunTarget(dir, namPath, label string) (func() error, error) {
	namPath, err := CanonicalPath(Resolve(dir, namPath))
	if err != nil {
		return nil, err
	}
	dir, err = CanonicalPath(dir)
	if err != nil {
		return nil, err
	}
	file, err := lockKey("run\x00" + dir + "\x00" + namPath + "\x00" + normalizePathCase(label))
	if err != nil {
		return nil, err
	}
	return file.Close, nil
}

// LockSolverActivity keeps native solver writes out of a workspace with
// staged runs. Multiple staged runs share this guard.
func LockSolverActivity(dir string, native bool) (func() error, error) {
	dir, err := lockDirectory(dir)
	if err != nil {
		return nil, err
	}
	file, err := lockFile("solver\x00"+dir, native)
	if err != nil {
		return nil, err
	}
	return file.Close, nil
}

// LockOutputTargets reserves canonical result paths across workspaces.
func LockOutputTargets(outputKeys []string) (func() error, error) {
	keys := make([]string, 0, len(outputKeys))
	for _, path := range outputKeys {
		keys = append(keys, "output\x00"+path)
	}
	sort.Strings(keys)
	files := make([]*os.File, 0, len(keys))
	unlock := func() error {
		var err error
		for _, file := range files {
			err = errors.Join(err, file.Close())
		}
		return err
	}
	for i, key := range keys {
		if i > 0 && key == keys[i-1] {
			continue
		}
		file, err := lockKey(key)
		if err != nil {
			return nil, errors.Join(err, unlock())
		}
		files = append(files, file)
	}
	return unlock, nil
}

func lockKey(key string) (*os.File, error) {
	return lockFile(key, true)
}

func lockFile(key string, exclusive bool) (*os.File, error) {
	cache, err := config.CacheDir()
	if err != nil {
		return nil, err
	}
	root := filepath.Join(cache, "locks")
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, err
	}
	name := fmt.Sprintf("%x.lock", sha256.Sum256([]byte(key)))
	file, err := os.OpenFile(filepath.Join(root, name), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := tryLock(file, exclusive); err != nil {
		_ = file.Close()
		return nil, fmt.Errorf("%s: %w", strings.ReplaceAll(key, "\x00", " "), err)
	}
	return file, nil
}

func (l *Lease) Close() error {
	if l.file == nil {
		return nil
	}
	err := l.file.Close()
	l.file = nil
	return err
}

func (l *Lease) Covers(dir string) bool {
	if l == nil || l.file == nil {
		return false
	}
	dir, err := lockDirectory(dir)
	return err == nil && dir == l.dir
}

func lockDirectory(dir string) (string, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	dir, err = canonicalExistingPath(dir)
	if err != nil {
		return "", err
	}
	return normalizePathCase(dir), nil
}

// CanonicalPath resolves symlinks in existing path components. The final
// output and even its parent directories may not have been created yet.
func CanonicalPath(path string) (string, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	var missing []string
	for {
		resolved, err := canonicalExistingPath(path)
		if err == nil {
			for i := len(missing) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, missing[i])
			}
			return normalizePathCase(resolved), nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
		if _, lstatErr := os.Lstat(path); !errors.Is(lstatErr, os.ErrNotExist) {
			return "", err
		}
		parent := filepath.Dir(path)
		if parent == path {
			return "", err
		}
		missing = append(missing, filepath.Base(path))
		path = parent
	}
}

func normalizePathCase(path string) string {
	if runtime.GOOS == "windows" {
		return strings.ToLower(path)
	}
	return path
}
