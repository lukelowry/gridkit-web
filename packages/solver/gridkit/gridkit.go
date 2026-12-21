package gridkit

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"

	"github.com/lukelowry/gridkit-web/packages/formats"
	"github.com/lukelowry/gridkit-web/packages/solver/server"
)

// Set by the container build. Standalone gconnect uses a local installation.
var image string

func installationPath(path string) (string, error) {
	if path != "" {
		return filepath.Abs(path)
	}
	const program = "DynamicSimulation"
	path, err := exec.LookPath(program)
	if err != nil {
		return "", fmt.Errorf("%s not found on PATH. Specify the installation path", program)
	}
	return filepath.EvalSymlinks(path)
}

// Open loads both the executable and its manifest from the same installation.
func Open(path string) (*server.Server, error) {
	root, err := installationPath(path)
	if err != nil {
		return nil, err
	}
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
	if err := read("versions.json", &app.Engine); err != nil {
		return nil, err
	}
	if err := read("component-manifest.json", &app.Models); err != nil {
		return nil, err
	}
	if app.Engine == nil {
		return nil, fmt.Errorf("missing GridKit versions")
	}
	build, err := fingerprint(root, executable)
	if err != nil {
		return nil, err
	}
	app.Engine["Build"] = build
	if image != "" {
		app.Engine["Image"] = image
	}
	return server.New(app, func(_ context.Context, study server.Study) (server.Run, error) {
		if _, present := study.Settings[formats.Inputs["case"]]; !present {
			return nil, server.ErrUnsupportedCase
		}
		study.Settings["output_format"] = "binary"
		study.Settings["output_file"] = recordingPath(study.Directory)
		path, err := study.WriteSettings()
		if err != nil {
			return nil, err
		}
		return simulationProcess(study.Directory, executable, path), nil
	})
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

var (
	colour = regexp.MustCompile("\x1b\\[[0-9;]*m")
	// The tags and source location before an error's text.
	tags = regexp.MustCompile(`^(\[[^\]]*\])+\s*(DynamicSimulation failed: (\[[^\]]*\] )?)?`)
)

// An engineLog writes what GridKit prints to the run's log without the colours of its tags, a line at a time, and keeps
// the first error among them: why the run stopped.
type engineLog struct {
	out    io.Writer
	line   []byte
	reason string
}

func (l *engineLog) Write(p []byte) (int, error) {
	l.line = append(l.line, p...)
	for {
		end := bytes.IndexByte(l.line, '\n')
		if end < 0 {
			return len(p), nil
		}
		if err := l.flush(end + 1); err != nil {
			return 0, err
		}
	}
}

func (l *engineLog) flush(end int) error {
	line := colour.ReplaceAll(l.line[:end], nil)
	l.line = l.line[end:]
	if l.reason == "" && bytes.HasPrefix(line, []byte("[ERROR]")) {
		l.reason = string(bytes.TrimSpace(tags.ReplaceAll(line, nil)))
	}
	_, err := l.out.Write(line)
	return err
}

// end writes a last line GridKit left unfinished, and gives a run that failed its reason.
func (l *engineLog) end(exit error) error {
	if len(l.line) > 0 {
		l.flush(len(l.line))
	}
	if exit != nil && l.reason != "" {
		return errors.New(l.reason)
	}
	return exit
}
