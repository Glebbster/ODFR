package runner

import (
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"syscall"
	"unicode/utf16"
	"unicode/utf8"
	"unsafe"
)

var (
	kernel              = syscall.NewLazyDLL("kernel32.dll")
	createJobObject     = kernel.NewProc("CreateJobObjectW")
	setJobInformation   = kernel.NewProc("SetInformationJobObject")
	assignProcessToJob  = kernel.NewProc("AssignProcessToJobObject")
	terminateJob        = kernel.NewProc("TerminateJobObject")
	getACP              = kernel.NewProc("GetACP")
	multiByteToWideChar = kernel.NewProc("MultiByteToWideChar")
	wideCharToMultiByte = kernel.NewProc("WideCharToMultiByte")
)

type basicJobLimits struct {
	processTime, jobTime         int64
	flags                        uint32
	minWorkingSet, maxWorkingSet uintptr
	activeProcesses              uint32
	affinity                     uintptr
	priority, scheduling         uint32
}

type extendedJobLimits struct {
	basic                    basicJobLimits
	ioCounters               [6]uint64
	processMemory, jobMemory uintptr
	peakProcess, peakJob     uintptr
}

type processTree struct {
	pid int
	job syscall.Handle
}

func startProcess(cmd *exec.Cmd) (*processTree, error) {
	const createNoWindow = 0x08000000
	const jobObjectExtendedLimitInformation = 9
	const jobObjectLimitKillOnJobClose = 0x2000
	job, _, err := createJobObject.Call(0, 0)
	if job == 0 {
		return nil, err
	}
	limits := extendedJobLimits{basic: basicJobLimits{flags: jobObjectLimitKillOnJobClose}}
	ok, _, err := setJobInformation.Call(job, jobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), unsafe.Sizeof(limits))
	if ok == 0 {
		_ = syscall.CloseHandle(syscall.Handle(job))
		return nil, err
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	if err := cmd.Start(); err != nil {
		_ = syscall.CloseHandle(syscall.Handle(job))
		return nil, err
	}
	tree := &processTree{pid: cmd.Process.Pid, job: syscall.Handle(job)}
	const processSetQuota = 0x0100
	const processTerminate = 0x0001
	process, err := syscall.OpenProcess(processSetQuota|processTerminate, false, uint32(tree.pid))
	if err == nil {
		ok, _, _ := assignProcessToJob.Call(job, uintptr(process))
		_ = syscall.CloseHandle(process)
		if ok != 0 {
			return tree, nil
		}
	}
	_ = syscall.CloseHandle(tree.job)
	tree.job = 0
	return tree, nil
}

func (tree *processTree) kill() error {
	if tree.job != 0 {
		ok, _, err := terminateJob.Call(uintptr(tree.job), 1)
		if ok != 0 {
			return nil
		}
		return err
	}
	cmd := exec.Command("taskkill.exe", "/PID", strconv.Itoa(tree.pid), "/T", "/F")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if output, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("terminate process tree: %w: %s", err, decodeOutput(output))
	}
	return nil
}

func (tree *processTree) close() error {
	if tree.job != 0 {
		return syscall.CloseHandle(tree.job)
	}
	return nil
}

func solverEncoding(data string) ([]byte, error) {
	if data == "" {
		return []byte{}, nil
	}
	page, _, _ := getACP.Call()
	if page == 65001 {
		return []byte(data), nil
	}
	wide := utf16.Encode([]rune(data))
	n, _, err := wideCharToMultiByte.Call(page, 0, uintptr(unsafe.Pointer(&wide[0])), uintptr(len(wide)), 0, 0, 0, 0)
	if n == 0 {
		return nil, err
	}
	out := make([]byte, n)
	n, _, err = wideCharToMultiByte.Call(page, 0, uintptr(unsafe.Pointer(&wide[0])), uintptr(len(wide)),
		uintptr(unsafe.Pointer(&out[0])), uintptr(len(out)), 0, 0)
	if n == 0 {
		return nil, err
	}
	if readCodepage(page, out[:n]) != data {
		return nil, errors.New("text cannot be represented in the Windows ANSI code page")
	}
	return out[:n], nil
}

func decodeOutput(data []byte) string {
	if utf8.Valid(data) {
		return string(data)
	}
	page, _, _ := getACP.Call()
	return readCodepage(page, data)
}

func readCodepage(page uintptr, data []byte) string {
	if len(data) == 0 {
		return ""
	}
	n, _, _ := multiByteToWideChar.Call(page, 0, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)), 0, 0)
	if n == 0 {
		return string(data)
	}
	wide := make([]uint16, n)
	n, _, _ = multiByteToWideChar.Call(page, 0, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)),
		uintptr(unsafe.Pointer(&wide[0])), uintptr(len(wide)))
	if n == 0 {
		return string(data)
	}
	return string(utf16.Decode(wide[:n]))
}
