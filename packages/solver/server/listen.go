// Package server serves one simulation at a time and streams its results.
package server

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// CheckHealth handles the container probe before any engine initialization.
func CheckHealth(address string) {
	if len(os.Args) > 1 && os.Args[1] == "health" {
		response, err := http.Get("http://127.0.0.1" + address + "/health")
		if err != nil || response.StatusCode != http.StatusNoContent {
			os.Exit(1)
		}
		response.Body.Close()
		os.Exit(0)
	}
}

func (s Server) ListenAndServe(ctx context.Context, address, directory string) error {
	stopping, release := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer release()
	service, err := newServer(directory, s)
	if err != nil {
		return err
	}
	server := &http.Server{Addr: address, Handler: service.routes(), ReadHeaderTimeout: 10 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.ListenAndServe() }()
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-stopping.Done():
		if err := service.runtime.shutdown(); err != nil {
			log.Print(err)
		}
		ending, finish := context.WithTimeout(context.Background(), 5*time.Second)
		defer finish()
		if err := server.Shutdown(ending); err != nil {
			log.Print(err)
			return server.Close()
		}
	}
	return nil
}
