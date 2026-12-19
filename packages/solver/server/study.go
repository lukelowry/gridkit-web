package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"

	"workspace/packages/solver/protocol"
)

// Engine validates and prepares a study before the previous run is retired.
// A Server owns exactly one engine.
type Engine interface {
	Manifest() Manifest
	Prepare(context.Context, Study) (Run, error)
	Close() error
}

type Manifest struct {
	Preparation bool              `json:"preparation,omitempty"`
	Engine      map[string]string `json:"engine"`
	Formats     map[string]Format `json:"formats"`
}

// Stats reports the solver's own timing when the engine exposes it.
type Stats struct {
	SolveSeconds *float64 `json:"solveSeconds,omitempty"`
}

// A Run writes a column header followed by little-endian float64 rows.
// The server owns both streams and closes them when the function returns.
type Run func(ctx context.Context, recording *os.File, log io.Writer, stats *Stats) error

var ErrUnsupportedCase = errors.New("This solver cannot simulate this case.")

// Study belongs to one submission. Input filenames have already been resolved.
type Study struct {
	PrepareOnly bool
	Directory   string
	Settings    map[string]any
}

func (s Study) Write(name string, data any) (string, error) {
	if !protocol.ValidFileName(name) {
		return "", errors.New("invalid study filename")
	}
	path := filepath.Join(s.Directory, name)
	text, err := json.Marshal(data)
	if err != nil {
		return "", err
	}
	return path, os.WriteFile(path, text, 0600)
}
