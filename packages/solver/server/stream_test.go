package server

import (
	"bytes"
	"encoding/binary"
	"errors"
	"math"
	"strings"
	"testing"
	"testing/iotest"
)

// doubles is values as Engine writes them: doubles, little-endian on its platform, with no separators.
func doubles(values ...float64) []byte {
	var out []byte
	for _, value := range values {
		out = binary.LittleEndian.AppendUint64(out, math.Float64bits(value))
	}
	return out
}

// recordingOf is a recording as Engine writes it: its header line, then its rows.
func recordingOf(header string, values ...float64) []byte {
	return append([]byte(header+"\n"), doubles(values...)...)
}

func TestReadsNumbersAsEngineWritesThem(t *testing.T) {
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

// A recording cut short is told apart from one that is wrong: where Engine failed, the failure is Engine's.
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
