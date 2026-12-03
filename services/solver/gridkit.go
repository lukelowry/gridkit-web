package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"slices"
	"strings"
)

// All this service knows of GridKit: the command, how a solver file names files, and the recording it writes.
// A new model, input file, output, event or solver setting passes through without touching this file.
const (
	solverCommand = "DynamicSimulation"
	// The recording's write end is the first extra file a child inherits.
	recordingPath = "/proc/self/fd/3"
	// GridKit's component versions, served as-is at the API root.
	enginePath = "/opt/gridkit/share/gridkit/versions.json"
)

// solverSettings fixes which files a run reads and writes, and that GridKit records numbers, not text; everything else is
// GridKit's to judge. A solver file names each file it reads under a key ending in _file: each becomes where `held` says the
// service keeps it, and output_file is the service's own recording, whatever a page says of it. It answers the files the
// solver file names, and which of them the service lacks: lacking any, there are no settings.
func solverSettings(settings map[string]any, held func(name string) (path string, ok bool)) (text []byte, named, missing []string, err error) {
	delete(settings, "output_file")
	for _, key := range slices.Sorted(maps.Keys(settings)) {
		if !strings.HasSuffix(key, "_file") {
			continue
		}
		name, _ := settings[key].(string)
		if !fileName.MatchString(name) {
			return nil, nil, nil, invalid("The solver file names no plain file as its " + key + ".")
		}
		named = append(named, name)
		if path, ok := held(name); ok {
			settings[key] = path
		} else {
			missing = append(missing, name)
		}
	}
	if missing != nil {
		return nil, named, missing, nil
	}
	settings["output_file"], settings["output_format"] = recordingPath, "binary"
	text, err = json.Marshal(settings)
	return text, named, nil, err
}

// checkModel reads a file through once, as the model GridKit may read it as: well-formed, and naming no output files of its
// own.
func checkModel(source io.Reader) error {
	decoder := json.NewDecoder(source)
	if open, err := decoder.Token(); err != nil || open != json.Delim('{') {
		return errors.New("expected a model object")
	}
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return err
		}
		if key == "monitors" {
			return errors.New("a model cannot name its own output files")
		}
		for depth := 0; ; {
			token, err := decoder.Token()
			if err != nil {
				return err
			}
			if delim, ok := token.(json.Delim); ok {
				if delim == '{' || delim == '[' {
					depth++
				} else {
					depth--
				}
			}
			if depth == 0 {
				break
			}
		}
	}
	_, err := decoder.Token()
	return err
}

// cutShort is a recording that ends partway through its header or a row: GridKit's failure where GridKit failed, as its
// output flushes at buffer boundaries, not rows.
type cutShort string

func (c cutShort) Error() string { return string(c) }

// readRecording parses a header naming the columns, then whole rows of doubles, t first, as they arrive. GridKit writes its
// machine's doubles beside this service, so the rows are read straight into the numbers committed, which `commit` must not
// keep.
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
	if err := begin(columns[1:]); err != nil {
		return err
	}
	// Room for one row, and as many more as fit in 256 KiB; it holds whatever was read past the header.
	width := len(columns)
	values := make([]float64, width*max(1, 32*1024/width))
	into := raw(values)
	read, _ := reader.Peek(reader.Buffered())
	filled := copy(into, read)
	// Whole rows are committed before waiting on more: GridKit may write some, then compute for a long time.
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
