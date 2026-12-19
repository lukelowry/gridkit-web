// Package formats names GridKit's input files for the compiler and every solver.
package formats

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"strings"
)

//go:embed formats.json
var document []byte

// Inputs is the solver-file key that names each kind of input.
var Inputs map[string]string

func init() {
	var spec struct{ Inputs map[string]string }
	decoder := json.NewDecoder(bytes.NewReader(document))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&spec); err != nil {
		panic(err)
	}
	Inputs = spec.Inputs
}

// Kind is the input a file is named as, by its ".kind" and extension: "" for any other name.
func Kind(name, extension string) string {
	for kind := range Inputs {
		if strings.HasSuffix(name, "."+kind+extension) {
			return kind
		}
	}
	return ""
}
