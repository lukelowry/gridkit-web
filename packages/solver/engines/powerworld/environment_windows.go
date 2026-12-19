package powerworld

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const pythonVersion = "3.14"

//go:embed requirements.txt
var requirements string

// Let Windows release the exclusive handle even if a first launch is interrupted.
func lock(ctx context.Context, path string) (syscall.Handle, error) {
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return 0, err
	}
	const sharingViolation = syscall.Errno(32)
	for {
		h, err := syscall.CreateFile(name, syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
		if !errors.Is(err, sharingViolation) {
			return h, err
		}
		select {
		case <-ctx.Done():
			return 0, ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// Share only the Python environment. Each solver owns its worker, adapter and SimAuto session.
func interpreter(ctx context.Context, startupErr error) (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	key := sha256.Sum256([]byte(pythonVersion + "\n" + requirements))
	root := filepath.Join(cache, "GridKit", "gconnect", "powerworld", fmt.Sprintf("%x", key[:12]))
	if err := os.MkdirAll(root, 0700); err != nil {
		return "", err
	}
	h, err := lock(ctx, filepath.Join(root, "setup.lock"))
	if err != nil {
		return "", err
	}
	defer syscall.CloseHandle(h)

	venv := filepath.Join(root, "venv")
	exe := filepath.Join(venv, "Scripts", "python.exe")
	// The worker imports the dependencies itself. Check them separately only
	// after a failed launch so a SimAuto error cannot trigger a reinstall.
	if info, err := os.Stat(exe); err == nil && info.Mode().IsRegular() {
		if startupErr == nil {
			return exe, nil
		}
		if exec.CommandContext(ctx, exe, "-I", "-B", "-c", "from esapp import PowerWorld; import pandas").Run() == nil {
			return "", startupErr
		}
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	uv, err := exec.LookPath("uv")
	if err != nil {
		return "", errors.New("install uv to set up PowerWorld")
	}
	for _, args := range [][]string{
		{"venv", "--quiet", "--clear", "--python", pythonVersion, venv},
		{"pip", "install", "--quiet", "--link-mode", "copy", "--python", exe, "-r", "-"},
	} {
		cmd := exec.CommandContext(ctx, uv, args...)
		cmd.Stdin = strings.NewReader(requirements)
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			return "", fmt.Errorf("PowerWorld setup: %w", err)
		}
	}
	return exe, nil
}
