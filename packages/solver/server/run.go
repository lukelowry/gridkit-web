package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/lukelowry/gridkit-web/packages/protocol"
)

// hold is the longest a request waits for news before answering; the page then asks again.
var hold = time.Duration(protocol.Timing.HoldSeconds) * time.Second

// unwatched is how long a run may go unread before it stops: the page that started it gives up on a solver it has not
// heard from for its patience, so by then nobody is coming back for the rows.
var unwatched = hold + time.Duration(protocol.Timing.PatienceSeconds)*time.Second

// A simulation owns its recording and the waiters for its next update.
type simulation struct {
	submission *submission
	id, dir    string
	cancel     context.CancelFunc
	done       chan struct{}
	mu         sync.Mutex
	readers    int
	abandon    *time.Timer
	abandoned  bool
	state      string
	failure    *apiError
	store      *rowStore
	expired    bool
	pending    *time.Timer
	// Closed and replaced on every publication: every waiter wakes, and none holds a thread.
	changed chan struct{}
}

func newRun(dir string) *simulation {
	run := &simulation{id: filepath.Base(dir), dir: dir, state: "running", changed: make(chan struct{}), done: make(chan struct{})}
	return run
}

// idle starts the wait for a reader; the run stops if none comes. The caller holds r.mu.
func (r *simulation) idle() {
	if r.readers != 0 || r.expired || terminal(r.state) {
		return
	}
	var wait *time.Timer
	wait = time.AfterFunc(unwatched, func() {
		r.mu.Lock()
		// A reader that came as the wait ran out could not stop it, and replaced or cleared it.
		unread := r.abandon == wait
		if unread {
			r.abandoned = true
		}
		r.mu.Unlock()
		if unread {
			r.cancel()
		}
	})
	r.abandon = wait
}

// pin counts a reader. An active response keeps the run going, including a slow transfer.
func (r *simulation) pin() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.readers++
	if r.abandon != nil {
		r.abandon.Stop()
		r.abandon = nil
	}
}

// live reports whether the run is still going for someone: the next study waits for it.
func (r *simulation) live() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return !terminal(r.state) && !r.abandoned
}

func terminal(state string) bool {
	return state == "completed" || state == "failed" || state == "cancelled"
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
	r.mu.Lock()
	r.idle()
	r.mu.Unlock()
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
	r.idle()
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
