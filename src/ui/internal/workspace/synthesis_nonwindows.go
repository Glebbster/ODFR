//go:build !windows

package workspace

import "os/exec"

func hideSynthesisWindow(_ *exec.Cmd) {}
