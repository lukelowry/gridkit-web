package server

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRestartOnlyClearsSolverData(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"other", "solver/other", "solver/inputs", "solver/runs"} {
		dir := filepath.Join(root, name)
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "data"), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	rt, err := newSimulations(root, testPrepare)
	if err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{rt.dir, rt.files.dir} {
		if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
			t.Fatal(entries, err)
		}
	}
	for _, name := range []string{"other", "solver/other"} {
		if _, err := os.Stat(filepath.Join(root, name, "data")); err != nil {
			t.Fatal(err)
		}
	}
}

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
