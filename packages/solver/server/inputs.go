package server

import (
	"errors"
	"io"
	"log"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/go-json-experiment/json/jsontext"
	"github.com/tinylib/msgp/msgp"

	"github.com/lukelowry/gridkit-web/packages/formats"
	"github.com/lukelowry/gridkit-web/packages/protocol"
)

const (
	// maxFileBytes is the largest file a solver file may name.
	maxFileBytes = 4 << 30
	// maxFiles bounds what pages leave here without running it.
	maxFiles = 8
)

// inputs holds the files named by studies. The service keeps the ones its last run named, so a page sends a case once however
// many studies it runs of it, and hears which files a run names that are not here.
type inputs struct {
	dir       string
	mu        sync.Mutex
	active    map[string]bool
	pending   map[string]bool
	preparing bool
}

// path is where the file named `name` is kept, if it is.
func (f *inputs) path(name string) (string, bool) {
	path := filepath.Join(f.dir, name)
	info, err := os.Stat(path)
	return path, err == nil && info.Mode().IsRegular()
}

// kept remembers why a file could not be written, apart from what is wrong with the file.
type kept struct {
	*os.File
	err error
}

func (k *kept) Write(p []byte) (int, error) {
	n, err := k.File.Write(p)
	if err != nil {
		k.err = err
	}
	return n, err
}

// refusal is why a file was not kept, if it was not: the solver could not write it, it is too large, or it is no model.
func refusal(written, read error) error {
	var large *http.MaxBytesError
	switch {
	case written != nil:
		log.Print(written)
		return failure("storage", "The solver could not keep this file. Check its free space.", http.StatusInsufficientStorage)
	case errors.As(read, &large):
		return failure("too_large", "This file is larger than the solver accepts.", http.StatusRequestEntityTooLarge)
	case read != nil:
		return invalid("Invalid file: " + read.Error() + ".")
	}
	return nil
}

// Validate while streaming to a temporary file. Only complete inputs become visible.
func (f *inputs) put(name string, source io.Reader) error {
	// No file's name begins with a dot: what is still arriving is never named, kept, or forgotten as one.
	file, err := os.CreateTemp(f.dir, ".incoming-*")
	if err != nil {
		return err
	}
	incoming := &kept{File: file}
	defer os.Remove(incoming.Name())
	through := io.TeeReader(source, incoming)
	if filepath.Ext(name) == ".msgpack" {
		err = checkPacked(through)
	} else {
		err = checkInput(through)
	}
	if closed := incoming.Close(); incoming.err == nil {
		incoming.err = closed
	}
	if err := refusal(incoming.err, err); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.active[name] || f.preparing && f.pending[name] {
		return invalid("A simulation is already using this filename.")
	}
	if err := os.Rename(incoming.Name(), filepath.Join(f.dir, name)); err != nil {
		return err
	}
	if !f.pending[name] {
		f.bound(name)
	}
	return nil
}

// held is each file kept, oldest first.
func (f *inputs) held() []string {
	entries, _ := os.ReadDir(f.dir)
	arrived := map[string]time.Time{}
	var names []string
	for _, entry := range entries {
		if info, err := entry.Info(); err == nil && protocol.ValidFileName(entry.Name()) {
			arrived[entry.Name()] = info.ModTime()
			names = append(names, entry.Name())
		}
	}
	slices.SortFunc(names, func(a, b string) int { return arrived[a].Compare(arrived[b]) })
	return names
}

// Solver files reference inputs with *_file keys. Outputs always belong to the application.
func solverSettings(settings map[string]any, held func(string) (string, bool)) (named, missing []string, err error) {
	delete(settings, "output_file")
	delete(settings, "output_format")
	for kind, key := range formats.Inputs {
		if value, present := settings[key]; present {
			if name, _ := value.(string); formats.Kind(name, ".msgpack") != kind {
				return nil, nil, invalid("Expected a packed GridKit " + kind + ".")
			}
		}
	}
	for _, key := range slices.Sorted(maps.Keys(settings)) {
		if !strings.HasSuffix(key, "_file") {
			continue
		}
		name, _ := settings[key].(string)
		if !protocol.ValidFileName(name) {
			return nil, nil, invalid("Expected a plain input filename.")
		}
		named = append(named, name)
		path, ok := held(name)
		if !ok {
			missing = append(missing, name)
		}
		settings[key] = path
	}
	return
}

// Keep inputs immutable from submission until the run takes ownership.
func (f *inputs) reserve(settings map[string]any) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	named, missing, err := solverSettings(settings, f.path)
	if err == nil {
		f.preparing = len(missing) == 0
		f.pending = make(map[string]bool, len(named))
		for _, name := range named {
			f.pending[name] = true
		}
		f.bound("")
	}
	return missing, err
}

// release frees an unsuccessful submission's inputs for eviction.
func (f *inputs) release() {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.preparing {
		return
	}
	f.preparing = false
	f.pending = nil
	f.bound("")
}

// keep forgets every file but those named: a run has started that names only these.
func (f *inputs) keep() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.active, f.pending = f.pending, nil
	f.preparing = false
	for _, name := range f.held() {
		if !f.active[name] {
			os.Remove(filepath.Join(f.dir, name))
		}
	}
}

// bound forgets the oldest files past maxFiles, never the one just kept.
func (f *inputs) bound(kept string) {
	names := slices.DeleteFunc(f.held(), func(name string) bool { return f.active[name] || f.pending[name] })
	excess := len(names) - maxFiles
	for _, name := range names {
		if excess <= 0 {
			break
		}
		if name != kept && os.Remove(filepath.Join(f.dir, name)) == nil {
			excess--
		}
	}
}

// Only inspect the root. A model may never choose where the engine writes output.
var outputPath = errors.New("a model cannot name its own output files")
var trailing = errors.New("unexpected data after model")

func checkInput(source io.Reader) error {
	d := jsontext.NewDecoder(source)
	if open, err := d.ReadToken(); err != nil || open.Kind() != '{' {
		return errors.New("expected a model object")
	}
	for d.PeekKind() != '}' {
		key, err := d.ReadToken()
		if err != nil {
			return err
		}
		if key.String() == "monitors" {
			return outputPath
		}
		if err := d.SkipValue(); err != nil {
			return err
		}
	}
	if _, err := d.ReadToken(); err != nil {
		return err
	}
	if _, err := d.ReadToken(); err != io.EOF {
		return trailing
	}
	return nil
}

func checkPacked(source io.Reader) error {
	d := msgp.NewReader(source)
	d.SetMaxRecursionDepth(256)
	d.SetMaxStringLength(1 << 20)
	count, err := d.ReadMapHeader()
	if err != nil {
		return err
	}
	for range count {
		key, err := d.ReadString()
		if err != nil {
			return err
		}
		if key == "monitors" {
			return outputPath
		}
		if _, err := d.CopyNext(io.Discard); err != nil {
			return err
		}
	}
	if _, err := d.R.Peek(1); err != io.EOF {
		return trailing
	}
	return nil
}
