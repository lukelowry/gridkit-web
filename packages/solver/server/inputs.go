package server

import (
	"encoding/json"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	// maxFileBytes is the largest file a solver file may name.
	maxFileBytes = 4 << 30
	// maxFiles bounds what pages leave here without running it.
	maxFiles = 8
)

// fileName is a file's name as the service keeps it: a plain name, never a path.
var fileName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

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

// Validate while streaming to a temporary file. Only complete inputs become visible.
func (f *inputs) put(name string, source io.Reader) error {
	// No file's name begins with a dot: what is still arriving is never named, kept, or forgotten as one.
	incoming, err := os.CreateTemp(f.dir, ".incoming-*")
	if err != nil {
		return err
	}
	defer os.Remove(incoming.Name())
	through := io.TeeReader(source, incoming)
	err = checkInput(through)
	if err == nil {
		_, err = io.Copy(io.Discard, through)
	}
	if closed := incoming.Close(); err == nil {
		err = closed
	}
	if err != nil {
		return invalid("Invalid file: " + err.Error() + ".")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.active[name] || f.preparing && f.pending[name] {
		return invalid("A study already holds this filename.")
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
		if info, err := entry.Info(); err == nil && fileName.MatchString(entry.Name()) {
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
	for _, key := range slices.Sorted(maps.Keys(settings)) {
		if !strings.HasSuffix(key, "_file") {
			continue
		}
		name, _ := settings[key].(string)
		if !fileName.MatchString(name) {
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

// Reserve the inputs together before doing any potentially expensive translation.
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

// An uploaded model cannot name its own output files.
func checkInput(source io.Reader) error {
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
	if _, err := decoder.Token(); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("unexpected data after model")
	}
	return nil
}
