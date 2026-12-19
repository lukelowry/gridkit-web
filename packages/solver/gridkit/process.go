//go:build !windows

package gridkit

import (
	"context"
	"io"
	"os"
	"os/exec"
	"syscall"
	"time"

	"github.com/lukelowry/gridkit-web/packages/solver/server"
)

func recordingPath(string) string { return "/dev/fd/3" }

// The child connects fd 3 to the recording pipe. The run has its own lifetime
// independent of the HTTP request that prepared it.
func simulationProcess(directory, executable, settings string) server.Run {
	return func(ctx context.Context, recording *os.File, log io.Writer) error {
		cmd := exec.CommandContext(ctx, executable, settings)
		logged := &engineLog{out: log}
		cmd.Dir, cmd.Stdout, cmd.Stderr = directory, logged, logged
		cmd.ExtraFiles = []*os.File{recording}
		cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
		cmd.WaitDelay = 3 * time.Second
		return logged.end(cmd.Run())
	}
}
