package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

type Manifest struct {
	Engine map[string]string `json:"engine"`
	Models []json.RawMessage `json:"models"`
}

// A Run writes a column header followed by little-endian float64 rows.
// The server owns both streams and closes them when the function returns.
type Run func(ctx context.Context, recording *os.File, log io.Writer) error

var ErrUnsupportedCase = errors.New("This solver cannot simulate this case.")

// Study belongs to one submission. Input filenames have already been resolved.
type Study struct {
	Directory string
	Settings  map[string]any
}

func (s Study) WriteSettings() (string, error) {
	path := filepath.Join(s.Directory, "solver.json")
	text, err := json.Marshal(s.Settings)
	if err != nil {
		return "", err
	}
	return path, os.WriteFile(path, text, 0600)
}
