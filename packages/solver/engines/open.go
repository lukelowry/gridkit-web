// Package engines selects an installed simulation engine.
package engines

import (
	"context"
	"fmt"
	"path/filepath"

	"workspace/packages/solver/engines/andes"
	"workspace/packages/solver/engines/gridkit"
	"workspace/packages/solver/engines/powerworld"
	"workspace/packages/solver/server"
)

func Open(ctx context.Context, name, installation string) (server.Engine, error) {
	// An omitted path selects registered SimAuto. Abs("") would select the working directory.
	if installation != "" {
		var err error
		installation, err = filepath.Abs(installation)
		if err != nil {
			return nil, err
		}
	}
	switch name {
	case "gridkit":
		return gridkit.Open(installation)
	case "andes":
		return andes.Open(ctx, installation)
	case "powerworld":
		return powerworld.Open(ctx, installation)
	default:
		return nil, fmt.Errorf("unknown engine %q", name)
	}
}
