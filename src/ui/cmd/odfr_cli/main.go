package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strconv"
	"strings"

	"odfr-ui/internal/app"
	"odfr-ui/internal/config"
	"odfr-ui/internal/runner"
)

const usage = "Usage: ODFR_cli [workdir] [--mpi N] [--nam file.nam] [--steps] [--bin path] [--version]"

var (
	errHelp    = errors.New("help requested")
	errVersion = errors.New("version requested")
)

func parseArgs(args []string) (runner.Request, error) {
	req := runner.Request{Mode: runner.ModeNative}
	hasDir, readFlags := false, true
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if readFlags && arg == "--" {
			readFlags = false
			continue
		}
		if !readFlags || !strings.HasPrefix(arg, "-") || arg == "-" {
			if hasDir {
				return req, fmt.Errorf("unexpected argument %q", arg)
			}
			req.Dir, hasDir = arg, true
			continue
		}
		flag, value, hasValue := strings.Cut(arg, "=")
		switch flag {
		case "--help", "-h":
			return req, errHelp
		case "--version":
			if hasValue {
				return req, fmt.Errorf("%s does not take a value", flag)
			}
			return req, errVersion
		case "--steps":
			if hasValue {
				return req, fmt.Errorf("%s does not take a value", flag)
			}
			req.Steps = true
		case "--mpi", "--nam", "--bin":
			if !hasValue && i+1 < len(args) && !strings.HasPrefix(args[i+1], "--") {
				i++
				value = args[i]
			}
			if value == "" {
				return req, fmt.Errorf("%s requires a value", flag)
			}
			switch flag {
			case "--mpi":
				n, err := strconv.Atoi(value)
				if err != nil || n <= 0 {
					return req, fmt.Errorf("invalid MPI rank count %q", value)
				}
				req.Ranks = n
			case "--nam":
				req.NamPath = value
			case "--bin":
				req.Bin = value
			}
		default:
			return req, fmt.Errorf("unknown option %q", flag)
		}
	}
	return req, nil
}

func run(args []string, out, errOut io.Writer) int {
	req, err := parseArgs(args)
	if errors.Is(err, errHelp) {
		fmt.Fprintln(out, usage)
		return 0
	}
	if errors.Is(err, errVersion) {
		info := config.CollectBuildInfo("", "")
		if info.Commit != "" {
			fmt.Fprintf(out, "ODFR_cli %s (%s)\n", info.Version, info.Commit)
		} else {
			fmt.Fprintf(out, "ODFR_cli %s\n", info.Version)
		}
		return 0
	}
	if err != nil {
		fmt.Fprintln(errOut, err)
		fmt.Fprintln(errOut, usage)
		return 2
	}
	ctx := context.Background()
	service := app.NewService(ctx, nil)
	settings, err := service.GetSettings()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	req.Serial, req.MPI, req.MPIExec = settings.Serial, settings.MPI, settings.MPIExec
	interrupt := make(chan os.Signal, 2)
	stop := make(chan struct{})
	signal.Notify(interrupt, os.Interrupt)
	defer signal.Stop(interrupt)
	defer close(stop)
	go func() {
		forced := false
		for {
			select {
			case <-interrupt:
				_ = service.StopRun(forced)
				forced = true
			case <-stop:
				return
			}
		}
	}()
	result, err := service.RunNative(ctx, req, func(event runner.Event) {
		if event.Kind == "log" {
			writer := out
			if event.Stream != "stdout" {
				writer = errOut
			}
			fmt.Fprintln(writer, event.Line)
		}
	})
	if err != nil {
		fmt.Fprintln(errOut, err)
		if result.ExitCode > 0 && result.ExitCode < 256 {
			return result.ExitCode
		}
		return 1
	}
	return 0
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}
