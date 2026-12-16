package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/iotest"
)

// doubles is values as GridKit writes them: doubles, little-endian on its platform, with no separators.
func doubles(values ...float64) []byte {
	var out []byte
	for _, value := range values {
		out = binary.LittleEndian.AppendUint64(out, math.Float64bits(value))
	}
	return out
}

// recordingOf is a recording as GridKit writes it: its header line, then its rows.
func recordingOf(header string, values ...float64) []byte {
	return append([]byte(header+"\n"), doubles(values...)...)
}

func TestReadsNumbersAsGridKitWritesThem(t *testing.T) {
	var columns []string
	var rows []float64
	// C++ writes a signed NaN.
	signed := math.Float64frombits(0xfff8000000000000)
	recording := recordingOf("t,Bus_1_Vm,Bus_1_Va", 0, 1.5, signed, 1, math.Inf(1), math.NaN())
	// The rows arrive however the pipe splits them.
	err := readRecording(iotest.OneByteReader(bytes.NewReader(recording)), func(names []string) error { columns = names; return nil },
		func(values []float64) error { rows = append(rows, values...); return nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(columns) != 2 || columns[0] != "Bus_1_Vm" || len(rows) != 6 {
		t.Fatalf("columns %v rows %v", columns, rows)
	}
	if rows[1] != 1.5 || !math.IsNaN(rows[2]) || !math.IsInf(rows[4], 1) || !math.IsNaN(rows[5]) {
		t.Fatalf("rows %v", rows)
	}
}

// A recording cut short is told apart from one that is wrong: where GridKit failed, the failure is GridKit's.
func TestRefusesARecordingItCannotTrust(t *testing.T) {
	begin, commit := func([]string) error { return nil }, func([]float64) error { return nil }
	for recording, short := range map[string]bool{
		string(append(recordingOf("t,a", 0, 1), 0, 0, 0)): true,  // ends partway through a value
		string(recordingOf("t,a", 0, 1, 2)):               true,  // ends partway through a row
		"t,a":                                             true,  // its header never ends
		string(recordingOf("a,b", 0, 1)):                  false, // has no time column
	} {
		err := readRecording(strings.NewReader(recording), begin, commit)
		if err == nil || errors.As(err, new(cutShort)) != short {
			t.Errorf("%q: %v", recording, err)
		}
	}
}

func TestModelsPassThroughButCannotNameFiles(t *testing.T) {
	for text, good := range map[string]bool{
		`{"buses":[{"monitors":1}],"new_section":{"x":[1,2]}}`: true,
		`{"a":1}`: true,
		`{"monitors":[{"format":"CSV","file_name":"/x"}]}`: false,
		`[]`:         false,
		`{"buses":[`: false,
		``:           false,
	} {
		if err := checkModel(strings.NewReader(text)); (err == nil) != good {
			t.Errorf("%s: %v", text, err)
		}
	}
}

func TestFilesStayTheServicesChoice(t *testing.T) {
	held := func(name string) (string, bool) { return "/kept/" + name, name != "absent.json" }
	// A solver file names files; the service says where each is, and where the recording goes, whatever the page said.
	future := map[string]any{"flags": []any{false, nil}}
	events := []any{map[string]any{"type": "future_event", "payload": []any{"value"}}}
	text, named, missing, err := solverSettings(map[string]any{"dt_monitor": 0.02, "max_steps": 0, "events": events, "future_setting": future, "output_file": "/data/x", "output_format": "csv",
		"system_model_file": "a.case.json", "state_file": "a.state.json", "future_file": "a.future.json"}, held)
	if err != nil || missing != nil || !slices.Equal(named, []string{"a.future.json", "a.state.json", "a.case.json"}) {
		t.Fatalf("%v %v %v", named, missing, err)
	}
	var settings map[string]any
	if err := json.Unmarshal(text, &settings); err != nil {
		t.Fatal(err)
	}
	for key, value := range map[string]any{"output_file": recordingPath, "output_format": "binary", "future_setting": future, "events": events, "max_steps": float64(0), "dt_monitor": 0.02,
		"system_model_file": "/kept/a.case.json", "state_file": "/kept/a.state.json", "future_file": "/kept/a.future.json"} {
		if !reflect.DeepEqual(settings[key], value) {
			t.Errorf("%s: %v", key, settings[key])
		}
	}
	if _, ok := settings["abs_tol"]; ok {
		t.Fatal("an omitted integration setting was supplied")
	}
	// Lacking a file it names, there are no settings to run: only which files those are.
	text, named, missing, err = solverSettings(map[string]any{"system_model_file": "a.case.json", "state_file": "absent.json"}, held)
	if err != nil || text != nil || !slices.Equal(missing, []string{"absent.json"}) || len(named) != 2 {
		t.Errorf("%s %v %v %v", text, named, missing, err)
	}
	// No name reaches outside what the service keeps.
	for _, name := range []any{"/etc/passwd", "../a.case.json", "a/b.json", `a\b.json`, ".hidden", "", 7, nil, []any{"a.case.json"}} {
		if _, _, _, err := solverSettings(map[string]any{"system_model_file": name}, held); err == nil {
			t.Errorf("%v was accepted", name)
		}
	}
}
