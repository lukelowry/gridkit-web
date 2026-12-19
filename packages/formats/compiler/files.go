package compiler

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/lukelowry/gridkit-web/packages/formats"
)

// Compile packs a case, then the states and partitions that follow it, and hands each to write under its compiled name.
func Compile(paths []string, write func(string, Artifact) error) error {
	var c *Case
	for i, path := range paths {
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var a Artifact
		kind := formats.Kind(path, ".json")
		switch kind {
		case "case":
			if i != 0 {
				return fmt.Errorf("choose one case")
			}
			c, err = CompileCase(src)
			if err == nil {
				a = c.Artifact
			}
		case "state", "partition":
			if c == nil {
				return fmt.Errorf("supply the case first")
			}
			if kind == "state" {
				a, err = c.CompileState(src)
			} else {
				a, err = c.CompilePartition(src)
			}
		default:
			return fmt.Errorf("expected a case, state or partition: %s", path)
		}
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		if err := write(strings.TrimSuffix(path, ".json")+".msgpack", a); err != nil {
			return err
		}
	}
	return nil
}

// Individual inputs become self-contained files, ready to open or share.
func CompileFiles(paths []string, out string) error {
	if out != "" {
		if err := os.MkdirAll(out, 0755); err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	return Compile(paths, func(name string, a Artifact) error {
		if out != "" {
			name = filepath.Join(out, filepath.Base(name))
		}
		if seen[name] {
			return fmt.Errorf("duplicate output: %s", name)
		}
		seen[name] = true
		return os.WriteFile(name, a.Bytes(), 0644)
	})
}
