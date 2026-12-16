package gridkit

import (
	"encoding/json"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type GridKit struct{ Directory string }

func (GridKit) Command() string { return "DynamicSimulation" }

func (g GridKit) Info() ([]byte, []byte, error) {
	versions, err := os.ReadFile(filepath.Join(g.Directory, "versions.json"))
	if err != nil {
		return nil, nil, err
	}
	models, err := os.ReadFile(filepath.Join(g.Directory, "component-manifest.json"))
	return versions, models, err
}

// GridKit takes its input paths from *_file settings. Only the service chooses the output.
func (GridKit) Prepare(settings map[string]any, input func(string) (string, error), output string) error {
	for _, key := range slices.Sorted(maps.Keys(settings)) {
		if key == "output_file" || !strings.HasSuffix(key, "_file") {
			continue
		}
		name, _ := settings[key].(string)
		path, err := input(name)
		if err != nil {
			return err
		}
		settings[key] = path
	}
	settings["output_file"], settings["output_format"] = output, "binary"
	return nil
}

// Any uploaded JSON object can be used as a model. It cannot specify additional output paths.
func (GridKit) CheckInput(source io.Reader) error {
	decoder := json.NewDecoder(source)
	if open, err := decoder.Token(); err != nil || open != json.Delim('{') {
		return errors.New("expected a model object")
	}
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return err
		}
		if key == "monitors" {
			return errors.New("a model cannot name its own output files")
		}
		for depth := 0; ; {
			token, err := decoder.Token()
			if err != nil {
				return err
			}
			if delim, ok := token.(json.Delim); ok {
				if delim == '{' || delim == '[' {
					depth++
				} else {
					depth--
				}
			}
			if depth == 0 {
				break
			}
		}
	}
	if _, err := decoder.Token(); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("unexpected data after model")
	}
	return nil
}
