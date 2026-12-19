package library

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

const example = `{"header":{"case_name":"A"},"params":{"z":-0.0},"buses":[{"class":"Bus","number":1},{"class":"Bus","number":2}],"devices":[]}`

func TestCompile(t *testing.T) {
	root := t.TempDir()
	out := filepath.Join(t.TempDir(), "library")
	paths := map[string]string{
		"cases/A/A.case.json": example, "cases/A/states/A.state.json": `{"header":{}}`,
		"cases/A/partitions/A.partition.json": `{"name":"all","internal":[1,2]}`,
		"library.yml":                         "cases: {favorites: [A]}", "cases/A/stale.case.msgpack": "junk", "cases/.hidden/Bad.json": "junk",
	}
	for name, source := range paths {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(source), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := Compile(root, out); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(out, "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	var catalog settings
	if err := json.Unmarshal(data, &catalog); err != nil {
		t.Fatal(err)
	}
	if len(catalog.Files) != 3 || catalog.Cases.Favorites[0] != "A" {
		t.Fatal(string(data))
	}
	for _, f := range catalog.Files {
		path := filepath.Join(out, f.Path)
		for file, size := range map[string]int{path: f.Size, path[:len(path)-8] + ".index.msgpack": f.IndexSize} {
			info, err := os.Stat(file)
			if err != nil || int(info.Size()) != size {
				t.Fatal(file, err)
			}
		}
	}
	if err := Compile(root, out); err == nil {
		t.Fatal("replaced existing output")
	}
}
