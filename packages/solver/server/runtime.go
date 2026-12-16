package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sync"
)

var (
	errBusy    = errors.New("A simulation is already active.")
	errClosing = errors.New("The solver is shutting down.")
)

var runID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type missingFiles []string

func (missingFiles) Error() string { return "The solver does not hold a file this run names." }

type pendingStart struct {
	id     string
	done   chan struct{}
	cancel context.CancelCauseFunc
}

// simulations retains one run. A pending start reserves its ID while its inputs arrive.
type simulations struct {
	dir     string
	files   inputs
	prepare func(context.Context, Study) (Run, error)

	mu       sync.Mutex
	current  *simulation
	starting *pendingStart
	closing  bool
}

func newSimulations(data string, prepare func(context.Context, Study) (Run, error)) (*simulations, error) {
	root := filepath.Join(data, "solver")
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(root)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, errors.New("solver data must be a directory")
	}
	// Only these two directories belong to this process. Neither survives a restart.
	rt := &simulations{dir: filepath.Join(root, "runs"), prepare: prepare, files: inputs{dir: filepath.Join(root, "inputs")}}
	for _, dir := range []string{rt.dir, rt.files.dir} {
		if err := os.RemoveAll(dir); err != nil {
			return nil, err
		}
		if err := os.Mkdir(dir, 0o700); err != nil {
			return nil, err
		}
	}
	return rt, nil
}

func (rt *simulations) run(id string) (*simulation, error) {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if rt.current == nil || rt.current.id != id {
		return nil, errExpired
	}
	rt.current.hear()
	return rt.current, nil
}

type operation uint8

const (
	startRun operation = iota
	loadCase
	loadState
)

// Selection shares the exclusive preparation slot, without retiring the last run.
func (rt *simulations) submit(ctx context.Context, op operation, id string, body io.Reader) (bool, error) {
	if op == startRun && !runID.MatchString(id) {
		return false, invalid("Expected a UUID for the run.")
	}
	rt.mu.Lock()
	previous := rt.current
	switch {
	case rt.closing:
		rt.mu.Unlock()
		return false, errClosing
	case previous != nil && previous.id == id:
		rt.mu.Unlock()
		return false, nil
	case rt.starting != nil || (previous != nil && !previous.ended() && (op != startRun || previous.watched())):
		rt.mu.Unlock()
		return false, errBusy
	}
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	rt.starting = &pendingStart{id: id, done: make(chan struct{}), cancel: cancel}
	rt.mu.Unlock()
	defer func() {
		rt.mu.Lock()
		close(rt.starting.done)
		rt.starting = nil
		rt.mu.Unlock()
	}()

	var settings map[string]any
	decoder := json.NewDecoder(body)
	decoder.UseNumber()
	if err := decoder.Decode(&settings); err != nil || settings == nil || decoder.Decode(new(any)) != io.EOF {
		return false, invalid("Expected a solver file.")
	}
	if err := context.Cause(ctx); err != nil {
		return false, err
	}
	switch op {
	case loadCase:
		if len(settings) != 1 || settings["system_model_file"] == nil {
			return false, invalid("Expected a case file.")
		}
	case loadState:
		if len(settings) != 2 || settings["system_model_file"] == nil || settings["state_file"] == nil {
			return false, invalid("Expected the selected case and its state file.")
		}
	}
	missing, err := rt.files.reserve(settings)
	if err != nil {
		return false, err
	}
	if len(missing) > 0 {
		return false, missingFiles(missing)
	}
	defer rt.files.release()
	if op != startRun {
		_, err = rt.prepare(ctx, Study{Settings: settings, LoadOnly: true})
		return false, err
	}
	dir := filepath.Join(rt.dir, id)
	if err := os.Mkdir(dir, 0o700); err != nil {
		return false, err
	}
	execute, err := rt.prepare(ctx, Study{Directory: dir, Settings: settings})
	if cause := context.Cause(ctx); cause != nil {
		err = cause
	} else if err == nil {
		if execute == nil {
			err = errors.New("solver returned no run")
		} else {
			err = rt.activate(ctx, previous, dir, execute)
		}
	}
	if err != nil {
		os.RemoveAll(dir)
		return false, err
	}
	return true, nil
}

// Only a valid request can replace the previous run. Shutdown and activation
// share the same lock so a late request cannot leave a child process behind.
func (rt *simulations) activate(ctx context.Context, previous *simulation, dir string, execute Run) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if previous != nil {
		if err := previous.stop(); err != nil {
			return err
		}
	}
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if rt.closing {
		return errClosing
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if previous != nil {
		previous.retire()
	}
	rt.files.keep()
	rt.current = newRun(dir)
	rt.current.start(execute)
	return nil
}

func (rt *simulations) cancel(ctx context.Context, id string) error {
	rt.mu.Lock()
	starting := rt.starting
	rt.mu.Unlock()
	if starting != nil && starting.id == id {
		select {
		case <-starting.done:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	run, err := rt.run(id)
	if err != nil {
		return err
	}
	return run.stop()
}

func (rt *simulations) shutdown() error {
	rt.mu.Lock()
	rt.closing = true
	if rt.starting != nil {
		rt.starting.cancel(errClosing)
	}
	run := rt.current
	rt.current = nil
	rt.mu.Unlock()
	if run != nil {
		if err := run.stop(); err != nil {
			return err
		}
		run.retire()
	}
	return nil
}
