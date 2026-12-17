package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestLaunchModes(t *testing.T) {
	remote, err := parse([]string{"gridkit", "/opt/gridkit"})
	if err != nil || remote.local != "" || remote.site == nil || remote.site.String() != "https://app.gridkit.us" {
		t.Fatal(remote, err)
	}
	for _, check := range []struct {
		args []string
		want string
	}{
		{[]string{"--local", "powerworld"}, "127.0.0.1:8090"},
		{[]string{"--local", "gridkit", "/opt/gridkit"}, "127.0.0.1:8090"},
		{[]string{"--local=:8080", "andes", "/usr/local"}, ":8080"},
	} {
		opts, err := parse(check.args)
		if err != nil || opts.local != check.want || opts.site != nil {
			t.Errorf("%v: %v, %v", check.args, opts, err)
		}
	}
	for _, args := range [][]string{
		{"powerworld"}, {"--local", "andes"}, {"gridkit", ""},
		{"--local", "--site", "https://example.org", "gridkit", "/opt/gridkit"},
		{"--local=", "gridkit", "/opt/gridkit"}, {"--site=", "gridkit", "/opt/gridkit"},
	} {
		if _, err := parse(args); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
}

func TestLocalListener(t *testing.T) {
	handler := localHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RequestURI() != "/runs/test?from=42" {
			t.Fatalf("unexpected solver request %s", r.URL)
		}
		w.WriteHeader(http.StatusOK)
	}))
	for _, check := range []struct {
		path, origin string
		want         int
	}{
		{"/health", "", 204},
		{"/runs/test?from=42", "", 200},
		{"/runs/test?from=42", "http://localhost:8090", 200},
		{"/runs/test?from=42", "http://localhost:8091", 403},
		{"/runs/test?from=42", "https://other.test", 403},
		{"/runs/test?from=42", "null", 403},
	} {
		req := httptest.NewRequest("GET", "http://localhost:8090"+check.path, nil)
		req.Header.Set("Origin", check.origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != check.want {
			t.Errorf("%v: %d", check, w.Code)
		}
	}
}

func TestSupervisorShutdown(t *testing.T) {
	in, out, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	stopOnPipeClose(in, cancel)
	if err := out.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ctx.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("closing the launcher pipe did not stop the solver")
	}
}
