// Package engines selects an installed simulation engine.
package engines

import (
	"context"
	"fmt"
	"os/exec"
	"path/filepath"

	"workspace/packages/solver/engines/andes"
	"workspace/packages/solver/engines/gridkit"
	"workspace/packages/solver/engines/powerworld"
	"workspace/packages/solver/server"
)

func installationPath(name, path string) (string, error) {
	if path != "" {
		return filepath.Abs(path)
	}
	program := map[string]string{"gridkit": "DynamicSimulation", "andes": "andes"}[name]
	if program == "" {
		return "", nil
	}
	path, err := exec.LookPath(program)
	if err != nil {
		return "", fmt.Errorf("%s not found on PATH. Specify the installation path", program)
	}
	return filepath.EvalSymlinks(path)
}

func Open(ctx context.Context, name, installation string) (server.Engine, error) {
	path, err := installationPath(name, installation)
	if err != nil {
		return nil, err
	}
	switch name {
	case "gridkit":
		return gridkit.Open(path)
	case "andes":
		return andes.Open(ctx, path)
	case "powerworld":
		return powerworld.Open(ctx, path)
	default:
		return nil, fmt.Errorf("unknown engine %q", name)
	}
}
