package workspace

import (
	"errors"
	"os"
	"strings"
	"syscall"
	"unsafe"
)

var (
	kernel                   = syscall.NewLazyDLL("kernel32.dll")
	lockFileEx               = kernel.NewProc("LockFileEx")
	getFinalPathNameByHandle = kernel.NewProc("GetFinalPathNameByHandleW")
)

// filepath.EvalSymlinks follows symbolic links but can miss directory
// junctions. Resolve the name of the object the Windows filesystem opened.
func canonicalExistingPath(path string) (string, error) {
	native := path
	if !strings.HasPrefix(native, `\\?\`) {
		if unc, ok := strings.CutPrefix(native, `\\`); ok {
			native = `\\?\UNC\` + unc
		} else {
			native = `\\?\` + native
		}
	}
	name, err := syscall.UTF16PtrFromString(native)
	if err != nil {
		return "", err
	}
	const share = syscall.FILE_SHARE_READ | syscall.FILE_SHARE_WRITE | syscall.FILE_SHARE_DELETE
	handle, err := syscall.CreateFile(name, 0, share, nil, syscall.OPEN_EXISTING, syscall.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		return "", &os.PathError{Op: "resolve", Path: path, Err: err}
	}
	defer syscall.CloseHandle(handle)
	buf := make([]uint16, 512)
	for {
		n, _, callErr := getFinalPathNameByHandle.Call(uintptr(handle), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)), 0)
		if n == 0 {
			return "", &os.PathError{Op: "resolve", Path: path, Err: callErr}
		}
		if n < uintptr(len(buf)) {
			resolved := syscall.UTF16ToString(buf[:n])
			if unc, ok := strings.CutPrefix(resolved, `\\?\UNC\`); ok {
				return `\\` + unc, nil
			}
			return strings.TrimPrefix(resolved, `\\?\`), nil
		}
		buf = make([]uint16, n+1)
	}
}

func tryLock(file *os.File, exclusive bool) error {
	flags := uintptr(1) // LOCKFILE_FAIL_IMMEDIATELY
	if exclusive {
		flags |= 2 // LOCKFILE_EXCLUSIVE_LOCK
	}
	var overlapped syscall.Overlapped
	result, _, err := lockFileEx.Call(file.Fd(), flags, 0, 1, 0, uintptr(unsafe.Pointer(&overlapped)))
	if result == 0 {
		if errors.Is(err, syscall.Errno(33)) { // ERROR_LOCK_VIOLATION
			return ErrBusy
		}
		return err
	}
	return nil
}
