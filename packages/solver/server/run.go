package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// hold is the longest a request waits for news before answering; the page then asks again.
const hold = 20 * time.Second

// unwatched is how long a run may go unpolled before the next study replaces it: a hold plus the page's 30 s of retries.
var unwatched = 3 * hold

// A simulation owns its recording and the waiters for its next update.
type simulation struct {
	submission *submission
	id, dir    string
	cancel     context.CancelFunc
	done       chan struct{}
	mu         sync.Mutex
	heard      time.Time
	readers    int
	state      string
	stats      Stats
	failure    *apiError
	store      *rowStore
	expired    bool
	pending    *time.Timer
	// Closed and replaced on every publication: every waiter wakes, and none holds a thread.
	changed chan struct{}
}

func newRun(dir string) *simulation {
	run := &simulation{id: filepath.Base(dir), dir: dir, state: "running", heard: time.Now(), changed: make(chan struct{}), done: make(chan struct{})}
	return run
}

// An active response keeps the run watched, including a slow transfer.
func (r *simulation) watched() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.readers != 0 || time.Since(r.heard) < unwatched
}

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
	close(r.changed)
	r.changed = make(chan struct{})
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
		done <- execute(runCtx, write, logged, &r.stats)
	}()

	var store *rowStore
	recording := readRecording(read, func(columns []string) (err error) {
		if store, err = newRowStore(r.dir, columns); err != nil {
			return err
		}
		r.mu.Lock()
		r.store = store
		r.mu.Unlock()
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

// Retirement wakes waiters immediately. The last reader owns file cleanup.
func (r *simulation) retire() {
	r.mu.Lock()
	r.expired = true
	close(r.changed)
	remove := r.readers == 0
	r.mu.Unlock()
	if remove {
		r.remove()
	}
}

func (r *simulation) release() {
	r.mu.Lock()
	r.readers--
	r.heard = time.Now()
	remove := r.expired && r.readers == 0
	r.mu.Unlock()
	if remove {
		r.remove()
	}
}

func (r *simulation) remove() {
	if r.store != nil {
		r.store.file.Close()
	}
	os.RemoveAll(r.dir)
}
