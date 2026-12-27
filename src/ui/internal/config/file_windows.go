package config

import (
	"errors"
	"os"
	"slices"
	"syscall"
	"time"
)

const sharingViolation syscall.Errno = 32 // ERROR_SHARING_VIOLATION

func readSettingsFile(path string) ([]byte, error) {
	return readFileWithSharingRetry(func() ([]byte, error) { return os.ReadFile(path) })
}

func readFileWithSharingRetry(read func() ([]byte, error)) ([]byte, error) {
	var data []byte
	err := retryFileOperation(func() error {
		var err error
		data, err = read()
		return err
	}, sharingViolation)
	return data, err
}

func replaceFile(from, to string) error {
	return retryRename(func() error { return os.Rename(from, to) })
}

func retryRename(rename func() error) error {
	// Replacing a file held by a reader can surface as ACCESS_DENIED.
	// That also covers permanent permission failures, so bound the wait.
	return retryFileOperation(rename, sharingViolation, syscall.ERROR_ACCESS_DENIED)
}

func retryFileOperation(operation func() error, retryable ...syscall.Errno) error {
	const retries, interval = 8, 25 * time.Millisecond
	for attempt := 0; ; attempt++ {
		err := operation()
		var errno syscall.Errno
		if attempt == retries || !errors.As(err, &errno) || !slices.Contains(retryable, errno) {
			return err
		}
		time.Sleep(interval)
	}
}
