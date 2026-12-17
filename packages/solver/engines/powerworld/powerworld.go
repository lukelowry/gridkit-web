package powerworld

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"workspace/packages/solver/engines/python"
	"workspace/packages/solver/server"
)

//go:embed *.py requirements.txt
var adapter embed.FS

// Open verifies the registered SimAuto installation when a path is supplied.
func Open(ctx context.Context, installation string) (server.Engine, error) {
	if runtime.GOOS != "windows" {
		return nil, errors.New("PowerWorld requires Windows and registered SimAuto")
	}
	var args []string
	if installation != "" {
		info, err := os.Stat(installation)
		if err != nil {
			return nil, err
		}
		if info.IsDir() {
			installation = filepath.Join(installation, "pwrworld.exe")
		}
		if _, err := os.Stat(installation); err != nil {
			return nil, err
		}
		args = []string{installation}
	}
	// Run the interpreter directly so cancellation reaches the SimAuto owner.
	// Copy dependencies because other sessions may hold uv's hard links open.
	return python.Open(ctx, adapter, func(dir string) (string, error) {
		venv := filepath.Join(dir, "venv")
		exe := filepath.Join(venv, "Scripts", "python.exe")
		for _, cmdline := range [][]string{
			{"venv", "--quiet", "--python", "3.14", venv},
			{"pip", "install", "--quiet", "--link-mode", "copy", "--python", exe, "-r", filepath.Join(dir, "requirements.txt")},
		} {
			cmd := exec.CommandContext(ctx, "uv", cmdline...)
			cmd.Stderr = os.Stderr
			if err := cmd.Run(); err != nil {
				return "", fmt.Errorf("preparing PowerWorld with uv: %w", err)
			}
		}
		return exe, nil
	}, args...)
}
