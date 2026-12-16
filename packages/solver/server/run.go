package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

// hold is the longest a request waits for news before answering; the page then asks again.
const hold = 20 * time.Second

// unwatched is how long a run may go unpolled before the next study replaces it: a hold plus the page's 30 s of retries.
var unwatched = 3 * hold

// runStatus is what a run's address answers.
type runStatus struct {
	Sequence int         `json:"sequence"`
	State    string      `json:"state"`
	Rows     int         `json:"rows"`
	Range    *[2]float64 `json:"range"`
	Error    *apiError   `json:"error,omitempty"`
}

// A simulation owns its recording and the waiters for its next update.
type simulation struct {
	id, dir string
	cancel  context.CancelFunc
	done    chan struct{}
	// Last request for this run, Unix nanoseconds.
	heard atomic.Int64

	mu       sync.Mutex
	state    string
	sequence int
	failure  *apiError
	store    *rowStore
	expired  bool
	pending  *time.Timer
	// Closed and replaced on every publication: every waiter wakes, and none holds a thread.
	changed chan struct{}
}

func newRun(dir string) *simulation {
	run := &simulation{id: filepath.Base(dir), dir: dir, state: "running", sequence: 1, changed: make(chan struct{}), done: make(chan struct{})}
	run.hear()
	return run
}

// hear notes that a request named this run.
func (r *simulation) hear() { r.heard.Store(time.Now().UnixNano()) }

// watched reports whether its page still polls it.
func (r *simulation) watched() bool { return time.Since(time.Unix(0, r.heard.Load())) < unwatched }

func terminal(state string) bool {
	return state == "completed" || state == "failed" || state == "cancelled"
}

func (r *simulation) ended() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return terminal(r.state)
}

// Coalesce writes without relying on another write to announce the last rows.
func (r *simulation) rowsReady() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.pending == nil {
		r.pending = time.AfterFunc(50*time.Millisecond, func() { r.publish("", nil) })
	}
}

func (r *simulation) publish(state string, failure *apiError) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.expired || terminal(r.state) {
		return
	}
	if r.pending != nil {
		r.pending.Stop()
		r.pending = nil
	}
	if state != "" {
		r.state = state
	}
	r.failure = failure
	r.sequence++
	close(r.changed)
	r.changed = make(chan struct{})
}

// waitUntil checks ready under the run lock on each publication.
func (r *simulation) waitUntil(ctx context.Context, ready func() bool) {
	for {
		r.mu.Lock()
		finished, changed := terminal(r.state) || r.expired || ready(), r.changed
		r.mu.Unlock()
		if finished {
			return
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return
		}
	}
}

// current is the run's state, unless it has been replaced.
func (r *simulation) current() (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.expired {
		return "", errExpired
	}
	return r.state, nil
}

func (r *simulation) start(execute Run) {
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel = cancel
	go func() {
		defer close(r.done)
		defer cancel()
		failure := r.simulate(ctx, execute)
		switch {
		case ctx.Err() != nil:
			r.publish("cancelled", nil)
		case failure != nil:
			r.publish("failed", failure)
		default:
			r.publish("completed", nil)
		}
	}()
}

func (r *simulation) simulate(ctx context.Context, execute Run) *apiError {
	logged, err := os.Create(filepath.Join(r.dir, "run.log"))
	if err != nil {
		return internal(err)
	}
	defer logged.Close()
	read, write, err := os.Pipe()
	if err != nil {
		return internal(err)
	}
	defer read.Close()
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	done := make(chan error, 1)
	go func() {
		defer write.Close()
		done <- execute(runCtx, write, logged)
	}()

	var store *rowStore
	recording := readRecording(read, func(columns []string) (err error) {
		if store, err = newRowStore(r.dir, columns); err != nil {
			return err
		}
		r.mu.Lock()
		r.store = store
		r.mu.Unlock()
		r.publish("", nil)
		return nil
	}, func(rows []float64) error {
		if err := store.append(rows); err != nil {
			return err
		}
		r.rowsReady()
		return nil
	})
	// A partial final row can result from a failed process. Preserve the exit code.
	short := errors.As(recording, new(cutShort))
	if recording != nil && !short {
		cancel()
		read.Close()
	}
	exit := <-done
	switch {
	case recording != nil && !(short && exit != nil):
		return &apiError{Code: "output", Message: recording.Error()}
	case exit != nil:
		return &apiError{Code: "simulation", Message: exit.Error()}
	case store == nil || store.extent.Load().rows == 0:
		return &apiError{Code: "output", Message: "The solver recorded no samples."}
	}
	return nil
}

func (r *simulation) status() (runStatus, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.expired {
		return runStatus{}, errExpired
	}
	status := runStatus{Sequence: r.sequence, State: r.state, Error: r.failure}
	if r.store != nil {
		view := r.store.extent.Load()
		status.Rows, status.Range = view.rows, view.timeRange()
	}
	return status, nil
}

// stop ends a run and confirms it.
func (r *simulation) stop() error {
	r.cancel()
	select {
	case <-r.done:
		return nil
	case <-time.After(10 * time.Second):
		return failure("unavailable", "Could not confirm the simulation stopped.", 503)
	}
}

// retire expires a finished run and removes what it recorded.
func (r *simulation) retire() {
	r.mu.Lock()
	r.expired = true
	store := r.store
	close(r.changed)
	r.changed = make(chan struct{})
	r.mu.Unlock()
	if store != nil {
		store.retire()
	}
	os.RemoveAll(r.dir)
}
