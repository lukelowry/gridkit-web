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
