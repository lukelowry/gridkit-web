package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLaunchModes(t *testing.T) {
	for _, check := range []struct {
		args        []string
		local, path string
	}{
		{nil, "", ""},
		{[]string{"/opt/gridkit"}, "", "/opt/gridkit"},
		{[]string{"--local"}, "127.0.0.1:8090", ""},
		{[]string{"--local=:8080", "/usr/local"}, ":8080", "/usr/local"},
	} {
		opts, err := parse(check.args)
		if err != nil || opts.local != check.local || opts.installation != check.path {
			t.Errorf("%v: %v, %v", check.args, opts, err)
		}
		if check.local == "" && (opts.site == nil || *opts.site != *defaultSite()) || check.local != "" && opts.site != nil {
			t.Errorf("unexpected site for %v: %v", check.args, opts.site)
		}
	}
	for _, args := range [][]string{
		{""}, {"a", "b"}, {"--local", "--site", "https://example.org"}, {"--local="}, {"--site="},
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
		host, path, origin string
		want               int
	}{
		{"localhost:8090", "/health", "", 204},
		{"localhost:8090", "/runs/test?from=42", "", 200},
		{"localhost:8090", "/runs/test?from=42", "http://localhost:8090", 200},
		{"localhost:8090", "/runs/test?from=42", "http://localhost:8091", 403},
		{"localhost:8090", "/runs/test?from=42", "https://other.test", 403},
		{"localhost:8090", "/runs/test?from=42", "null", 403},
		{"127.0.0.1:8090", "/runs/test?from=42", "", 200},
		{"[::1]:8090", "/runs/test?from=42", "http://[::1]:8090", 200},
		{"gridkit.localhost:8080", "/runs/test?from=42", "", 200},
		// A name pointed at this machine is still not this machine's, whatever page asks under it.
		{"other.test:8090", "/runs/test?from=42", "", 403},
		{"other.test:8090", "/runs/test?from=42", "http://other.test:8090", 403},
		{"localhost.other.test:8090", "/runs/test?from=42", "", 403},
		{"127.0.0.1.other.test:8090", "/runs/test?from=42", "", 403},
		{"gridkit:8080", "/runs/test?from=42", "", 403},
	} {
		req := httptest.NewRequest("GET", "http://"+check.host+check.path, nil)
		req.Header.Set("Origin", check.origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != check.want {
			t.Errorf("%v: %d", check, w.Code)
		}
	}
}
