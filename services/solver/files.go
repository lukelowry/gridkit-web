package main

import (
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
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

// Files are the files solver files name. The service keeps the ones its last run named, so a page sends a case once however
// many studies it runs of it, and hears which files a run names that are not here.
type Files struct {
	dir     string
	mu      sync.Mutex
	active  map[string]bool
	pending map[string]bool
}

// newFiles keeps nothing from before: a page is asked again for what it sent a service that has since restarted.
func newFiles(dir string) (*Files, error) {
	if err := os.RemoveAll(dir); err != nil {
		return nil, err
	}
	return &Files{dir: dir}, os.MkdirAll(dir, 0o700)
}

// path is where the file named `name` is kept, if it is.
func (f *Files) path(name string) (string, bool) {
	path := filepath.Join(f.dir, name)
	info, err := os.Stat(path)
	return path, err == nil && info.Mode().IsRegular()
}

// put keeps what `source` holds as `name`, whole or not at all, streamed to disk as it arrives. GridKit reads a file as its
// model wherever a solver file says so, so every file is held to what a model is: JSON, naming no output files of its own.
func (f *Files) put(name string, source io.Reader) error {
	// No file's name begins with a dot: what is still arriving is never named, kept, or forgotten as one.
	incoming, err := os.CreateTemp(f.dir, ".incoming-*")
	if err != nil {
		return err
	}
	defer os.Remove(incoming.Name())
	through := io.TeeReader(source, incoming)
	err = checkModel(through)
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
	if err := os.Rename(incoming.Name(), filepath.Join(f.dir, name)); err != nil {
		return err
	}
	if !f.pending[name] && !f.active[name] {
		f.bound(name)
	}
	return nil
}

// held is each file kept, oldest first.
func (f *Files) held() []string {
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

// prepare checks and reserves the inputs together so an upload cannot evict a named file between them.
func (f *Files) prepare(settings map[string]any) ([]byte, []string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	text, named, missing, err := solverSettings(settings, f.path)
	if err == nil {
		f.pending = make(map[string]bool, len(named))
		for _, name := range named {
			f.pending[name] = true
		}
		f.bound("")
	}
	return text, missing, err
}

// keep forgets every file but those named: a run has started that names only these.
func (f *Files) keep() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.active, f.pending = f.pending, nil
	for _, name := range f.held() {
		if !f.active[name] {
			os.Remove(filepath.Join(f.dir, name))
		}
	}
}

// bound forgets the oldest files past maxFiles, never the one just kept.
func (f *Files) bound(kept string) {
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
