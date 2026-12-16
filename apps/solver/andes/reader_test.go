package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"workspace/packages/solver/server"
)

func TestRead(t *testing.T) {
	settings, err := os.ReadFile("testdata/TwoBus.solver.json")
	if err != nil {
		t.Fatal(err)
	}
	var input map[string]any
	if err := json.Unmarshal(settings, &input); err != nil {
		t.Fatal(err)
	}
	source := filepath.Join("testdata", input["system_model_file"].(string))
	input["system_model_file"] = source
	var reader AndesCaseReader
	study, err := reader.Read(t.Context(), input)
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"Bus", "Bus", "Slack", "Line", "Shunt", "Fault"} {
		if study.Models[i].Name != want {
			t.Fatal(study.Models[i])
		}
	}
	if study.Models[4].Params["g"] != 1.0 || len(study.Columns["Vm"]) != 2 {
		t.Fatal(study)
	}
	for _, key := range []string{"state_file", "partition_file", "SYSTEM_MODEL_FILE"} {
		input[key] = "other.json"
		if _, err := reader.Read(t.Context(), input); err != server.ErrUnsupportedCase {
			t.Fatalf("%s: %v", key, err)
		}
		delete(input, key)
	}
	example, err := os.ReadFile(source)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "network.case.json")
	input["system_model_file"] = path
	for _, change := range [][2]string{
		{"LoadZ", "Genrou"}, {"BusInfinite", "Bus"}, {"Vm", "p1"},
		{`"R": 1`, `"R": 1, "extra": 1`}, {`"signals": []`, `"signals": [{}]`}, {`"signals": []`, `"_config": {}`},
	} {
		if err := os.WriteFile(path, []byte(strings.Replace(string(example), change[0], change[1], 1)), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := reader.Read(t.Context(), input); err != server.ErrUnsupportedCase {
			t.Fatalf("%s: %v", change, err)
		}
	}
}
