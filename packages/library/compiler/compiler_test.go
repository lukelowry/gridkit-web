package compiler

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/tinylib/msgp/msgp"
)

const example = `{"header":{"case_name":"A"},"params":{"z":-0.0},"buses":[{"class":"Bus","number":1},{"class":"Bus","number":2}],"devices":[]}`

func TestCompile(t *testing.T) {
	a, err := CompileCase([]byte(example))
	if err != nil {
		t.Fatal(err)
	}
	b, err := CompileCase([]byte(example))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(a.Bytes(), b.Bytes()) {
		t.Fatal("non-deterministic output")
	}
	root, rest, err := msgp.ReadIntfBytes(a.Data)
	if err != nil || len(rest) > 0 {
		t.Fatal(err)
	}
	if !math.Signbit(obj(obj(root)["params"])["z"].(float64)) {
		t.Fatal("signed zero lost")
	}
	if _, err := a.CompilePartition([]byte(`{"name":"cut","internal":[1]}`)); err == nil {
		t.Fatal("accepted missing bus")
	}
	if _, err := a.CompilePartition([]byte(`{"name":"cut","internal":[1,1,2]}`)); err == nil {
		t.Fatal("accepted duplicate bus")
	}
	for _, src := range []string{`{"header":{}}`, `{"header":{},"devices":{},"buses":{"1":{"Vr":1,"Vi":0}}}`} {
		state, err := a.CompileState([]byte(src))
		if err != nil {
			t.Fatal(err)
		}
		root, _, err := msgp.ReadIntfBytes(state.Data)
		if err != nil {
			t.Fatal(err)
		}
		if len(obj(root)) == 1 && obj(root)["buses"] != nil {
			t.Fatal("added missing groups")
		}
		idx, _, err := msgp.ReadIntfBytes(state.Index)
		if err != nil || obj(idx)["caseDigest"] != a.digest {
			t.Fatal("wrong case binding")
		}
	}
}

func TestCompileLibrary(t *testing.T) {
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
	if err := CompileLibrary(root, out); err != nil {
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
	if err := CompileLibrary(root, out); err == nil {
		t.Fatal("replaced existing output")
	}
}
