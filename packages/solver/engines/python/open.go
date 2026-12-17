// Package python owns the private interpreter and adapter files for one engine.
package python

import (
	"context"
	"embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"workspace/packages/solver/server"
)

//go:embed *.py state-fields.json
var common embed.FS

func Open(ctx context.Context, adapter fs.FS, interpreter func(string) (string, error), args ...string) (_ server.Engine, err error) {
	dir, err := os.MkdirTemp("", "gridkit-python-")
	if err != nil {
		return nil, err
	}
	e := &engine{ctx: ctx, dir: dir}
	defer func() {
		if err != nil {
			err = errors.Join(err, e.Close())
		}
	}()
	if err = os.CopyFS(dir, common); err != nil {
		return nil, err
	}
	app := filepath.Join(dir, "app")
	if err = os.CopyFS(app, adapter); err != nil {
		return nil, err
	}
	e.python, err = interpreter(app)
	if err != nil {
		return nil, err
	}
	e.args = append([]string{"-B", "-u", "-X", "utf8", filepath.Join(dir, "worker.py"), app}, args...)
	e.idle, e.info, err = e.launch()
	if err != nil {
		return nil, err
	}
	return e, nil
}

func (e *engine) Manifest() server.Manifest { return e.info }
func (e *engine) Close() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.idle != nil {
		e.idle.close()
		e.idle = nil
	}
	return os.RemoveAll(e.dir)
}
