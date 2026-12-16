// Package solver serves one simulation at a time and streams its results.
package solver

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// Every image in this repository listens on 8080; the deployment chooses the published port.
const address = ":8080"

// Engine supplies model metadata, validates uploads and translates a study into
// settings for its executable. The command receives a JSON path and writes rows to fd 3.
type Engine interface {
	Command() string
	Info() (versions, models []byte, err error)
	CheckInput(io.Reader) error
	Prepare(settings map[string]any, input func(string) (string, error), output string) error
}

func Main(engine Engine) {
	if len(os.Args) > 1 && os.Args[1] == "health" {
		response, err := http.Get("http://127.0.0.1" + address + "/health")
		if err != nil || response.StatusCode != http.StatusNoContent {
			os.Exit(1)
		}
		return
	}
	stopping, release := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer release()
	service, err := newServer("/data", engine)
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{Addr: address, Handler: service.routes(), ReadHeaderTimeout: 10 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.ListenAndServe() }()
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	case <-stopping.Done():
		if err := service.runtime.shutdown(); err != nil {
			log.Print(err)
		}
		ending, finish := context.WithTimeout(context.Background(), 5*time.Second)
		defer finish()
		if err := server.Shutdown(ending); err != nil {
			log.Print(err)
			server.Close()
		}
	}
}
