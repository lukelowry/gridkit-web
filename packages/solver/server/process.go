package server

import (
	"context"
	"io"
	"os"
	"os/exec"
	"syscall"
	"time"
)

// Process connects fd 3 to the recording pipe. The run has its own lifetime
// independent of the HTTP request that prepared it.
func Process(directory, executable string, args ...string) Run {
	return func(ctx context.Context, recording *os.File, log io.Writer, _ *Stats) error {
		cmd := exec.CommandContext(ctx, executable, args...)
		cmd.Dir, cmd.Stdout, cmd.Stderr = directory, log, log
		cmd.ExtraFiles = []*os.File{recording}
		cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
		cmd.WaitDelay = 3 * time.Second
		return cmd.Run()
	}
}
