package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sync"
)

var (
	ErrBusy    = errors.New("A simulation is already active.")
	errClosing = errors.New("The solver is shutting down.")
)

var runID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type missingFiles []string

func (missingFiles) Error() string { return "The solver does not hold a file this run names." }

// All requests for the same run ID observe one preparation outcome.
// Closing done publishes both the unmodified settings digest and the result.
type submission struct {
	done   chan struct{}
	digest [sha256.Size]byte
	err    error
}

func settingsOf(body io.Reader) (map[string]any, [sha256.Size]byte, error) {
	var settings map[string]any
	decoder := json.NewDecoder(body)
	decoder.UseNumber()
	if err := decoder.Decode(&settings); err != nil || settings == nil || decoder.Decode(new(any)) != io.EOF {
		return nil, [sha256.Size]byte{}, invalid("Expected a solver file.")
	}
	// json.Marshal sorts object keys. File resolution later mutates this map.
	canonical, err := json.Marshal(settings)
	return settings, sha256.Sum256(canonical), err
}

func (s *submission) retry(ctx context.Context, body io.Reader) error {
	_, digest, err := settingsOf(body)
	if err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-s.done:
		if s.digest != digest {
			return failure("conflict", "This run ID belongs to a different solver file.", 409)
		}
		return s.err
	}
}

type pendingStart struct {
	*submission
	id     string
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

func newSimulations(root string, prepare func(context.Context, Study) (Run, error)) (*simulations, error) {
	rt := &simulations{dir: filepath.Join(root, "runs"), prepare: prepare, files: inputs{dir: filepath.Join(root, "inputs")}}
	for _, dir := range []string{rt.dir, rt.files.dir} {
		if err := os.Mkdir(dir, 0o700); err != nil {
			return nil, err
		}
	}
	return rt, nil
}

// Pin the files before releasing the runtime lock. Retiring a run prevents new acquisitions.
func (rt *simulations) acquire(id string) (*simulation, error) {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if rt.current == nil || rt.current.id != id {
		return nil, errExpired
	}
	rt.current.mu.Lock()
	rt.current.readers++
	rt.current.mu.Unlock()
	return rt.current, nil
}

type operation uint8

const (
	startRun operation = iota
	prepareStudy
)

// Preparing alone shares the exclusive preparation slot, without retiring the last run.
func (rt *simulations) submit(ctx context.Context, op operation, id string, body io.Reader) (created bool, result error) {
	if op == startRun && !runID.MatchString(id) {
		return false, invalid("Expected a UUID for the run.")
	}
	rt.mu.Lock()
	previous := rt.current
	switch {
	case rt.closing:
		rt.mu.Unlock()
		return false, errClosing
	case op == startRun && rt.starting != nil && rt.starting.id == id:
		pending := rt.starting.submission
		rt.mu.Unlock()
		return false, pending.retry(ctx, body)
	case op == startRun && previous != nil && previous.id == id:
		rt.mu.Unlock()
		return false, previous.submission.retry(ctx, body)
	case rt.starting != nil || (previous != nil && !previous.ended() && (op != startRun || previous.watched())):
		rt.mu.Unlock()
		return false, ErrBusy
	}
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	request := &submission{done: make(chan struct{})}
	rt.starting = &pendingStart{id: id, submission: request, cancel: cancel}
	rt.mu.Unlock()
	defer func() {
		rt.mu.Lock()
		request.err = result
		close(request.done)
		rt.starting = nil
		rt.mu.Unlock()
	}()

	settings, digest, err := settingsOf(body)
	if err != nil {
		return false, err
	}
	request.digest = digest
	if err := context.Cause(ctx); err != nil {
		return false, err
	}
	if op == prepareStudy && settings["system_model_file"] == nil {
		return false, invalid("Expected a case file.")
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
		_, err = rt.prepare(ctx, Study{Settings: settings, PrepareOnly: true})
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
	rt.current.submission = rt.starting.submission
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
	run, err := rt.acquire(id)
	if err != nil {
		return err
	}
	defer run.release()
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
