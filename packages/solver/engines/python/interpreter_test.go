package python

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"testing"

	"workspace/packages/solver/server"
)

func TestWorkerFailureFrame(t *testing.T) {
	input, err := os.CreateTemp(t.TempDir(), "input")
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	var output, log bytes.Buffer
	p := interpreter{in: input, out: bufio.NewReader(&output)}
	const message = "PowerWorld did not record the requested end time."
	binary.Write(&output, binary.LittleEndian, int32(-len(message)))
	output.WriteString(message)
	binary.Write(&output, binary.LittleEndian, int32(0))
	output.WriteString("{\"solveSeconds\":0.125}\n")
	var stats server.Stats
	if err := p.stream(io.Discard, &log, &stats); err != studyError(message) || log.String() != message {
		t.Fatal(err, log.String())
	}
	if err := p.stream(io.Discard, &log, &stats); err != nil {
		t.Fatal(err)
	}
	if stats.SolveSeconds == nil || *stats.SolveSeconds != 0.125 {
		t.Fatal(stats)
	}
	binary.Write(&output, binary.LittleEndian, int32(-10))
	output.WriteString("short")
	if err := p.stream(io.Discard, &log, &stats); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatal(err)
	}
}
