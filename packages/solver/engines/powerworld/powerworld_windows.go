package powerworld

import (
	"context"
	"embed"
	"os"
	"path/filepath"

	"workspace/packages/solver/engines/python"
	"workspace/packages/solver/server"
)

//go:embed *.py
var adapter embed.FS

// Open verifies the registered SimAuto installation when a path is supplied.
func Open(ctx context.Context, installation string) (server.Engine, error) {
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
	exe, err := interpreter(ctx, nil)
	if err != nil {
		return nil, err
	}
	engine, err := python.Open(ctx, adapter, exe, args...)
	if err == nil || ctx.Err() != nil {
		return engine, err
	}
	exe, err = interpreter(ctx, err)
	if err != nil {
		return nil, err
	}
	return python.Open(ctx, adapter, exe, args...)
}
