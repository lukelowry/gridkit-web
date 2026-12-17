package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestSolverContract(t *testing.T) {
	data, err := os.ReadFile("../test/contract.json")
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		Files, BadFiles                        []string
		Paths                                  [][2]string
		PageBytes, MaxHeaderBytes, MaxRowBytes int
	}
	if err = json.Unmarshal(data, &spec); err != nil {
		t.Fatal(err)
	}
	if spec.PageBytes != pageBytes || spec.MaxHeaderBytes != maxHeaderBytes || spec.MaxRowBytes != maxRowBytes {
		t.Fatal("recording limits differ")
	}
	for _, name := range spec.Files {
		if !fileName.MatchString(name) {
			t.Errorf("rejected %q", name)
		}
	}
	for _, name := range spec.BadFiles {
		if fileName.MatchString(name) {
			t.Errorf("accepted %q", name)
		}
	}
	api := (&Server{preparation: true}).routes()
	for _, pair := range spec.Paths {
		req := httptest.NewRequest(pair[0], "/"+pair[1], nil)
		_, pattern := api.Handler(req)
		if pattern == "" {
			t.Errorf("missing route %v", pair)
		}
		if strings.HasPrefix(pair[1], "runs/") && !runID.MatchString(strings.Split(req.URL.Path, "/")[2]) {
			t.Errorf("invalid run ID %v", pair)
		}
	}
	if _, pattern := api.Handler(httptest.NewRequest(http.MethodGet, "/health", nil)); pattern != "" {
		t.Error("health must stay on the listener")
	}
}
