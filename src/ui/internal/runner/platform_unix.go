//go:build darwin || linux

package runner

import (
	"errors"
	"os/exec"
	"syscall"
)

type processTree struct {
	pid int
}

func startProcess(cmd *exec.Cmd) (*processTree, error) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return &processTree{pid: cmd.Process.Pid}, nil
}

func (tree *processTree) kill() error {
	err := syscall.Kill(-tree.pid, syscall.SIGKILL)
	if errors.Is(err, syscall.ESRCH) {
		return nil
	}
	return err
}

func (tree *processTree) close() error { return tree.kill() }

func solverEncoding(data string) ([]byte, error) { return []byte(data), nil }
func decodeOutput(data []byte) string            { return string(data) }
