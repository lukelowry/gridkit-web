package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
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

// A page that points its own name at this machine reaches a local listener under that name.
// Only an address or a localhost name is this machine by definition.
func localHost(host string) bool {
	name, _, err := net.SplitHostPort(host)
	if err != nil {
		name = host
	}
	name = strings.Trim(name, "[]")
	return name == "localhost" || strings.HasSuffix(name, ".localhost") || net.ParseIP(name) != nil
}

// Caddy checks the browser's host and origin, and proxies under a local name without the origin.
func localHandler(solver http.Handler) http.Handler {
	root := http.NewServeMux()
	root.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	root.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); !localHost(r.Host) || (origin != "" && origin != "http://"+r.Host) {
			http.Error(w, "This site cannot use this solver.", http.StatusForbidden)
			return
		}
		solver.ServeHTTP(w, r)
	})
	return root
}

func serve(ctx context.Context, address string, solver http.Handler) error {
	server := &http.Server{
		Addr: address, Handler: localHandler(solver), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute,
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
