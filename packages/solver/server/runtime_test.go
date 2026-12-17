package server

import (
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"testing/synctest"
)

func TestShutdownRefusesPendingAndNewStarts(t *testing.T) {
	rt, err := newSimulations(t.TempDir(), testPrepare)
	if err != nil {
		t.Fatal(err)
	}
	const id = "7bf14e6f-fcad-4fb3-85ee-ea8f91ce210c"
	reader, writer := io.Pipe()
	defer writer.Close()
	result := make(chan error, 1)
	go func() {
		defer reader.Close()
		_, err := rt.submit(t.Context(), startRun, id, reader)
		result <- err
	}()
	if _, err := io.WriteString(writer, "{"); err != nil {
		t.Fatal(err)
	}
	if err := rt.shutdown(); err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(writer, "}"); err != nil {
		t.Fatal(err)
	}
	writer.Close()
	if err := <-result; !errors.Is(err, errClosing) || rt.current != nil {
		t.Fatal(err, rt.current)
	}
	if _, err := rt.submit(t.Context(), startRun, id, strings.NewReader("{}")); !errors.Is(err, errClosing) {
		t.Fatal(err)
	}
}

func TestShutdownInterruptsPreparation(t *testing.T) {
	entered := make(chan struct{})
	rt, err := newSimulations(t.TempDir(), func(ctx context.Context, _ Study) (Run, error) {
		close(entered)
		<-ctx.Done()
		return nil, ctx.Err()
	})
	if err != nil {
		t.Fatal(err)
	}
	result := make(chan error, 1)
	go func() {
		_, err := rt.submit(t.Context(), startRun, "7bf14e6f-fcad-4fb3-85ee-ea8f91ce210c", strings.NewReader("{}"))
		result <- err
	}()
	<-entered
	if err := rt.shutdown(); err != nil {
		t.Fatal(err)
	}
	if err := <-result; !errors.Is(err, errClosing) {
		t.Fatal(err)
	}
}

func TestReservedInputsAreImmutableOnlyDuringPreparationAndUse(t *testing.T) {
	files := inputs{dir: t.TempDir()}
	reserve := func(n int) {
		t.Helper()
		missing, err := files.reserve(map[string]any{"system_model_file": "a.json"})
		if err != nil || len(missing) != n {
			t.Fatal(missing, err)
		}
	}
	upload := func() error { return files.put("a.json", strings.NewReader(aModel)) }
	reserve(1)
	for range 2 {
		if err := upload(); err != nil {
			t.Fatal("retry while staging:", err)
		}
	}
	reserve(0)
	if upload() == nil {
		t.Fatal("replaced input during preparation")
	}
	files.release()
	if err := upload(); err != nil {
		t.Fatal("input held after refusal:", err)
	}
	reserve(0)
	files.keep()
	if upload() == nil {
		t.Fatal("replaced active input")
	}
}

func TestShutdownReleasesLastRecording(t *testing.T) {
	rt, err := newSimulations(t.TempDir(), func(context.Context, Study) (Run, error) {
		return func(_ context.Context, out *os.File, _ io.Writer, _ *Stats) error {
			if _, err := io.WriteString(out, "t,Bus_1_Vm\n"); err != nil {
				return err
			}
			_, err := out.Write(raw([]float64{0, 1}))
			return err
		}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	const id = "b6e48257-ec96-4d9b-9628-562c150e0d0a"
	if _, err := rt.submit(t.Context(), startRun, id, strings.NewReader("{}")); err != nil {
		t.Fatal(err)
	}
	run := rt.current
	<-run.done
	if run.store == nil {
		t.Fatal("missing recording")
	}
	if err := rt.shutdown(); err != nil {
		t.Fatal(err)
	}
	if _, err := run.store.file.Stat(); err == nil {
		t.Fatal("recording still open")
	}
	if _, err := os.Stat(run.dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("run directory retained", err)
	}
}

func TestIdenticalStartsSharePreparationAndRejectConflictingSettings(t *testing.T) {
	const id = "7bf14e6f-fcad-4fb3-85ee-ea8f91ce210c"
	const study = `{"tmax":1,"events":[]}`
	const retry = `{ "events": [], "tmax": 1 }`
	const changed = `{"tmax":2,"events":[]}`
	root := t.TempDir()
	synctest.Test(t, func(t *testing.T) {
		entered, release := make(chan struct{}), make(chan struct{})
		rt, err := newSimulations(root, func(_ context.Context, s Study) (Run, error) {
			close(entered)
			s.Settings["tmax"] = 42 // The original request owns its digest.
			<-release
			return func(ctx context.Context, _ *os.File, _ io.Writer, _ *Stats) error { <-ctx.Done(); return ctx.Err() }, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		defer rt.shutdown()
		submit := func(body string, created bool) error {
			ok, err := rt.submit(t.Context(), startRun, id, strings.NewReader(body))
			if ok != created {
				t.Errorf("created %v, expected %v: %v", ok, created, err)
			}
			return err
		}
		conflict := func(err error) {
			var api *apiError
			if !errors.As(err, &api) || api.status != 409 || api.Code != "conflict" {
				t.Errorf("expected conflict, got %v", err)
			}
		}
		first, second, other := make(chan error, 1), make(chan error, 1), make(chan error, 1)
		go func() { first <- submit(study, true) }()
		<-entered
		go func() { second <- submit(retry, false) }()
		go func() { other <- submit(changed, false) }()
		synctest.Wait()
		if len(second)+len(other) != 0 {
			t.Error("a retry answered before the preparation outcome")
		}
		close(release)
		if err := <-first; err != nil {
			t.Fatal(err)
		}
		if err := <-second; err != nil {
			t.Fatal(err)
		}
		conflict(<-other)
		if err := submit(retry, false); err != nil {
			t.Fatal(err)
		}
		conflict(submit(changed, false))
	})
}

func TestCancelledRetryDoesNotCancelOriginal(t *testing.T) {
	const id = "7bf14e6f-fcad-4fb3-85ee-ea8f91ce210c"
	reader, writer := io.Pipe()
	defer reader.Close()
	defer writer.Close()
	rt, err := newSimulations(t.TempDir(), func(context.Context, Study) (Run, error) { return nil, ErrUnsupportedCase })
	if err != nil {
		t.Fatal(err)
	}
	defer rt.shutdown()
	result := make(chan error, 1)
	go func() { _, err := rt.submit(t.Context(), startRun, id, reader); result <- err }()
	if _, err := io.WriteString(writer, "{"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := rt.submit(ctx, startRun, id, strings.NewReader("{}")); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := io.WriteString(writer, "}"); err != nil {
		t.Fatal(err)
	}
	writer.Close()
	if err := <-result; !errors.Is(err, ErrUnsupportedCase) {
		t.Fatal(err)
	}
}
