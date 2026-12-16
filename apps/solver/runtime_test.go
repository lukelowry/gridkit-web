package solver

import (
	"errors"
	"gridkit/adapters/gridkit"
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
	rt, err := newRuntime(root, gridkit.GridKit{})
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
	rt, err := newRuntime(t.TempDir(), gridkit.GridKit{})
	if err != nil {
		t.Fatal(err)
	}
	const id = "7bf14e6f-fcad-4fb3-85ee-ea8f91ce210c"
	reader, writer := io.Pipe()
	defer writer.Close()
	result := make(chan error, 1)
	go func() {
		defer reader.Close()
		_, err := rt.start(t.Context(), id, reader)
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
	if _, err := rt.start(t.Context(), id, strings.NewReader("{}")); !errors.Is(err, errClosing) {
		t.Fatal(err)
	}
}
