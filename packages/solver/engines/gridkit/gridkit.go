package gridkit

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"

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
	build, err := fingerprint(root, executable)
	if err != nil {
		return nil, err
	}
	app.Engine["Build"] = build
	app.Formats = map[string]server.Format{"gridkit": format}
	return &engine{executable, app}, nil
}

// The upstream version alone does not identify patches in the executable and its shared libraries.
func fingerprint(root, executable string) (string, error) {
	hash := sha256.New()
	add := func(path string) error {
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = io.Copy(hash, f)
		return err
	}
	if err := add(executable); err != nil {
		return "", err
	}
	for _, dir := range []string{"bin", "lib"} {
		files, err := os.ReadDir(filepath.Join(root, dir))
		if err != nil && !os.IsNotExist(err) {
			return "", err
		}
		for _, file := range files {
			name := strings.ToLower(file.Name())
			if !file.Type().IsRegular() || !strings.Contains(name, "gridkit") ||
				!(strings.Contains(name, ".so") || strings.HasSuffix(name, ".dll") || strings.HasSuffix(name, ".dylib")) {
				continue
			}
			if err := add(filepath.Join(root, dir, file.Name())); err != nil {
				return "", err
			}
		}
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}

func (e *engine) Manifest() server.Manifest { return e.manifest }
func (e *engine) Close() error              { return nil }
func (e *engine) Prepare(_ context.Context, study server.Study) (server.Run, error) {
	if name, _ := study.Settings["system_model_file"].(string); !strings.HasSuffix(name, ".case.msgpack") {
		return nil, fmt.Errorf("expected a packed GridKit case")
	}
	study.Settings["output_format"] = "binary"
	study.Settings["output_file"] = recordingPath(study.Directory)
	path, err := study.Write("solver.json", study.Settings)
	if err != nil {
		return nil, err
	}
	return simulationProcess(study.Directory, e.executable, path), nil
}
