package powerworld

import (
	"context"
	"errors"
	"path/filepath"
	"syscall"
	"testing"
)

func TestConcurrentSetup(t *testing.T) {
	path := filepath.Join(t.TempDir(), "setup.lock")
	h, err := lock(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err = lock(ctx, path)
	syscall.CloseHandle(h)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("waiting for setup: %v", err)
	}
	h, err = lock(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	syscall.CloseHandle(h)
}
