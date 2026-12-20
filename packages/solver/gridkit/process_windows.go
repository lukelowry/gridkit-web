package gridkit

import (
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/lukelowry/gridkit-web/packages/solver/server"
)

// Windows cannot inherit fd 3. Follow GridKit's binary file while the process writes it.
func recordingPath(directory string) string { return filepath.Join(directory, "recording.bin") }

func simulationProcess(directory, executable, settings string) server.Run {
	return func(ctx context.Context, recording *os.File, log io.Writer) error {
		path := recordingPath(directory)
		source, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDONLY, 0600)
		if err != nil {
			return err
		}
		defer os.Remove(path)
		defer source.Close()
		cmd := exec.CommandContext(ctx, executable, settings)
		logged := &engineLog{out: log}
		cmd.Dir, cmd.Stdout, cmd.Stderr = directory, logged, logged
		if err = cmd.Start(); err != nil {
			return err
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		tick := time.NewTicker(50 * time.Millisecond)
		defer tick.Stop()
		for {
			select {
			case err := <-done:
				if _, copyErr := io.Copy(recording, source); copyErr != nil {
					return copyErr
				}
				return logged.end(err)
			case <-tick.C:
				if _, err := io.Copy(recording, source); err != nil {
					cmd.Process.Kill()
					<-done
					return err
				}
			}
		}
	}
}
