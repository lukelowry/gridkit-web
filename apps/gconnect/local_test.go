package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLaunchModes(t *testing.T) {
	remote, err := parse([]string{"gridkit", "/opt/gridkit"})
	if err != nil || remote.local != "" || remote.site == nil || remote.site.String() != "https://app.gridkit.us" {
		t.Fatal(remote, err)
	}
	for _, engine := range []string{"gridkit", "powerworld", "andes"} {
		opts, err := parse([]string{engine})
		if err != nil || opts.engine != engine || opts.installation != "" || opts.local != "" || opts.site == nil || *opts.site != *remote.site {
			t.Fatal(opts, err)
		}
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
		{}, {"powerworld", ""}, {"gridkit", ""}, {"--local"}, {"andes", "a", "b"},
		{"--local", "--site", "https://example.org", "gridkit", "/opt/gridkit"},
		{"--local=", "gridkit", "/opt/gridkit"}, {"--site=", "gridkit", "/opt/gridkit"},
	} {
		if _, err := parse(args); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
}

func TestChooseEngine(t *testing.T) {
	for input, want := range map[string]string{"1": "gridkit", "2": "powerworld", "bad\n3": "andes", "": ""} {
		var output strings.Builder
		got, err := choose(strings.NewReader(input+"\n"), &output)
		if got != want || err != nil {
			t.Fatalf("input %q: got %q, %v", input, got, err)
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
