package andes

import (
	"context"
	"embed"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"workspace/packages/solver/engines/python"
	"workspace/packages/solver/server"
)

//go:embed *.py
var adapter embed.FS

// Open accepts an ANDES environment, its interpreter, or its andes entry point.
func Open(ctx context.Context, path string) (server.Engine, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() && (strings.EqualFold(info.Name(), "andes") || strings.EqualFold(info.Name(), "andes.exe")) {
		path = filepath.Dir(filepath.Dir(path))
		info, err = os.Stat(path)
		if err != nil {
			return nil, err
		}
	}
	if info.IsDir() {
		if runtime.GOOS == "windows" {
			if _, err := os.Stat(filepath.Join(path, "pyvenv.cfg")); err == nil {
				path = filepath.Join(path, "Scripts")
			}
			path = filepath.Join(path, "python.exe")
		} else {
			path = filepath.Join(path, "bin", "python")
		}
	}
	return python.Open(ctx, adapter, func(string) (string, error) { return path, nil })
}
