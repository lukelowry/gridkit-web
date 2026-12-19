//go:build !windows

package powerworld

import (
	"context"
	"errors"

	"workspace/packages/solver/server"
)

func Open(context.Context, string) (server.Engine, error) {
	return nil, errors.New("PowerWorld requires Windows and registered SimAuto")
}
