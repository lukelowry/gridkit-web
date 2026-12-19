package compiler

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"go.yaml.in/yaml/v3"
)

func kind(name string) string {
	for _, k := range []string{"case", "state", "partition"} {
		if strings.HasSuffix(name, "."+k+".json") {
			return k
		}
	}
	return ""
}

func compile(paths []string, write func(string, Artifact) error) error {
	var c *Case
	for i, path := range paths {
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var a Artifact
		switch kind(path) {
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
			if kind(path) == "state" {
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
	return compile(paths, func(name string, a Artifact) error {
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

type entry struct {
	Path      string `json:"path"`
	Size      int    `json:"size"`
	IndexSize int    `json:"indexSize"`
}
type settings struct {
	Cases *struct {
		Favorites   []string            `yaml:"favorites" json:"favorites,omitempty"`
		Collections map[string][]string `yaml:"collections" json:"collections,omitempty"`
	} `yaml:"cases" json:"cases,omitempty"`
	Files []entry `yaml:"-" json:"files"`
}

// A library exposes the two parts independently. Publish the catalog only after all inputs succeed.
func CompileLibrary(root, out string) error {
	if out == "" {
		return fmt.Errorf("specify a new output directory with -o")
	}
	var catalog settings
	catalog.Files = []entry{}
	file, err := os.Open(filepath.Join(root, "library.yml"))
	if err == nil {
		defer file.Close()
		decoder := yaml.NewDecoder(file)
		decoder.KnownFields(true)
		if err := decoder.Decode(&catalog); err != nil {
			return err
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	cases := map[string][]string{}
	var order []string
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path == root {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		if d.IsDir() {
			if filepath.Dir(rel) == "." && rel != "cases" {
				return filepath.SkipDir
			}
			return nil
		}
		k := kind(path)
		if k == "" || !d.Type().IsRegular() {
			return nil
		}
		dir := filepath.Dir(rel)
		if k != "case" {
			if filepath.Base(dir) != k+"s" {
				return nil
			}
			dir = filepath.Dir(dir)
		}
		stem := strings.TrimSuffix(d.Name(), "."+k+".json")
		if stem != filepath.Base(dir) && (k == "case" || !strings.HasPrefix(stem, filepath.Base(dir)+".")) {
			return nil
		}
		if k == "case" {
			order = append(order, dir)
			cases[dir] = append([]string{path}, cases[dir]...)
		} else {
			cases[dir] = append(cases[dir], path)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if len(cases) != len(order) {
		return fmt.Errorf("an input has no matching case")
	}
	if err := os.MkdirAll(filepath.Dir(out), 0755); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(filepath.Dir(out), ".library-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	if err := os.Chmod(tmp, 0755); err != nil {
		return err
	}
	for _, dir := range order {
		err := compile(cases[dir], func(name string, a Artifact) error {
			path, err := filepath.Rel(root, name)
			if err != nil {
				return err
			}
			target := filepath.Join(tmp, path)
			if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
				return err
			}
			if err := os.WriteFile(target, a.Data, 0644); err != nil {
				return err
			}
			if err := os.WriteFile(strings.TrimSuffix(target, ".msgpack")+".index.msgpack", a.Index, 0644); err != nil {
				return err
			}
			catalog.Files = append(catalog.Files, entry{filepath.ToSlash(path), len(a.Data), len(a.Index)})
			return nil
		})
		if err != nil {
			return err
		}
	}
	data, err := json.Marshal(catalog)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(tmp, "index.json"), data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, out)
}
