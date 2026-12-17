package gridkit

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"

	"workspace/packages/solver/server"
)

//go:embed format.json
var capabilities []byte

type engine struct {
	executable string
	manifest   server.Manifest
}

// Open loads both the executable and its manifest from the same installation.
func Open(root string) (server.Engine, error) {
	var app server.Manifest
	selected, err := os.Stat(root)
	if err != nil {
		return nil, err
	}
	if !selected.IsDir() {
		root = filepath.Dir(filepath.Dir(root))
	}
	executable := filepath.Join(root, "bin", "DynamicSimulation")
	if runtime.GOOS == "windows" {
		executable += ".exe"
	}
	if info, err := os.Stat(executable); err != nil {
		return nil, err
	} else if !info.Mode().IsRegular() || (!selected.IsDir() && !os.SameFile(selected, info)) {
		return nil, fmt.Errorf("expected a file at %s", executable)
	}
	read := func(name string, target any) error {
		path := filepath.Join(root, "share", "gridkit", name)
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err = json.Unmarshal(data, target); err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		return nil
	}
	var format server.Format
	if err := json.Unmarshal(capabilities, &format); err != nil {
		return nil, err
	}
	if err := read("versions.json", &app.Engine); err != nil {
		return nil, err
	}
	if err := read("component-manifest.json", &format.Models); err != nil {
		return nil, err
	}
	app.Formats = map[string]server.Format{"gridkit": format}
	return &engine{executable, app}, nil
}

func (e *engine) Manifest() server.Manifest { return e.manifest }
func (e *engine) Close() error              { return nil }
func (e *engine) Prepare(_ context.Context, study server.Study) (server.Run, error) {
	study.Settings["output_format"] = "binary"
	study.Settings["output_file"] = recordingPath(study.Directory)
	path, err := study.Write("solver.json", study.Settings)
	if err != nil {
		return nil, err
	}
	return simulationProcess(study.Directory, e.executable, path), nil
}
