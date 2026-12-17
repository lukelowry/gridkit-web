package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"time"
)

// Docker checks the local listener without opening another engine.
func health() error {
	probe := http.Client{Timeout: 2 * time.Second}
	res, err := probe.Get("http://127.0.0.1:8080/health")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusNoContent {
		return fmt.Errorf("solver health check: %s", res.Status)
	}
	return nil
}

// The Windows launcher holds this pipe open while the web container is running.
func stopOnPipeClose(in *os.File, stop func()) {
	if info, err := in.Stat(); err == nil && info.Mode()&os.ModeNamedPipe != 0 {
		go func() {
			io.Copy(io.Discard, in)
			stop()
		}()
	}
}

// Caddy checks the browser origin and strips it before proxying a local request.
func localHandler(solver http.Handler) http.Handler {
	root := http.NewServeMux()
	root.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	root.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+r.Host {
			http.Error(w, "This site cannot use this solver.", http.StatusForbidden)
			return
		}
		solver.ServeHTTP(w, r)
	})
	return root
}

func serve(ctx context.Context, address string, solver http.Handler) error {
	server := &http.Server{
		Addr: address, Handler: localHandler(solver), ReadHeaderTimeout: 10 * time.Second,
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	done := make(chan error, 1)
	go func() { done <- server.ListenAndServe() }()
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		ending, finish := context.WithTimeout(context.Background(), 5*time.Second)
		defer finish()
		if err := server.Shutdown(ending); err != nil {
			log.Print(err)
			return server.Close()
		}
	}
	return nil
}
