package server

import (
	"bufio"
	"errors"
	"io"
	"strings"

	"github.com/lukelowry/gridkit-web/packages/protocol"
)

// An engine writes a CSV header starting with t, then little-endian float64 rows on fd 3.
type cutShort string

func (c cutShort) Error() string { return string(c) }

// The consumer must copy rows before returning. The next read reuses the buffer.
func readRecording(source io.Reader, begin func(columns []string) error, commit func(rows []float64) error) error {
	reader := bufio.NewReader(source)
	header, err := reader.ReadString('\n')
	switch {
	case err == io.EOF && header == "":
		return nil
	case err == io.EOF:
		return cutShort("the recording ends in its header")
	case err != nil:
		return err
	}
	columns := strings.Split(strings.TrimSpace(header), ",")
	if len(columns) < 2 || columns[0] != "t" {
		return errors.New("the recording has no time column")
	}
	if len(columns) > protocol.Recording.MaxRowBytes/8 {
		return errors.New("the recording row is too wide")
	}
	if err := begin(columns[1:]); err != nil {
		return err
	}
	// Room for one row, and as many more as fit in 256 KiB; it holds whatever was read past the header.
	width := len(columns)
	values := make([]float64, width*max(1, 32*1024/width))
	into := raw(values)
	read, _ := reader.Peek(reader.Buffered())
	filled := copy(into, read)
	// Whole rows are committed before waiting on more: The engine may write some, then compute for a long time.
	for ended := false; ; {
		if rows := filled / (8 * width); rows > 0 {
			if err := commit(values[:rows*width]); err != nil {
				return err
			}
			filled = copy(into, into[rows*8*width:filled])
		}
		if ended {
			if filled > 0 {
				return cutShort("the recording ends in an incomplete row")
			}
			return nil
		}
		n, failed := source.Read(into[filled:])
		filled += n
		if failed == io.EOF {
			ended = true
		} else if failed != nil {
			return failed
		}
	}
}
