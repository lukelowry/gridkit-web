package gridkit

import (
	"strings"
	"testing"
)

func TestModelsPassThroughButCannotNameFiles(t *testing.T) {
	for text, good := range map[string]bool{
		`{"buses":[{"monitors":1}],"new_section":{"x":[1,2]}}`: true,
		`{"a":1}`: true,
		`{"monitors":[{"format":"CSV","file_name":"/x"}]}`: false,
		`{} {}`:      false,
		`[]`:         false,
		`{"buses":[`: false,
		``:           false,
	} {
		if err := (GridKit{}).CheckInput(strings.NewReader(text)); (err == nil) != good {
			t.Errorf("%s: %v", text, err)
		}
	}
}
