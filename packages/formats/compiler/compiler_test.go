package compiler

import (
	"bytes"
	"math"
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
