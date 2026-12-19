package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"workspace/packages/solver/protocol"
)

func TestSolverContract(t *testing.T) {
	data, err := os.ReadFile("../test/contract.json")
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		Files, BadFiles                        []string
		Paths, Denied                          [][2]string
		PageBytes, MaxHeaderBytes, MaxRowBytes int
	}
	if err := json.Unmarshal(data, &spec); err != nil {
		t.Fatal(err)
	}
	if spec.PageBytes != pageBytes || spec.MaxHeaderBytes != maxHeaderBytes || spec.MaxRowBytes != maxRowBytes {
		t.Fatal("recording limits differ")
	}
	if protocol.ManifestHeader != "Solver-Manifest" {
		t.Fatal(protocol.ManifestHeader)
	}
	for _, name := range spec.Files {
		if !protocol.ValidFileName(name) {
			t.Errorf("rejected %q", name)
		}
	}
	for _, name := range spec.BadFiles {
		if protocol.ValidFileName(name) {
			t.Errorf("accepted %q", name)
		}
	}

	// Probe the same bindings without running an engine. Unknown or malformed
	// requests must never enter a handler, including GET's implicit HEAD alias.
	mux := http.NewServeMux()
	r := protocol.Routes
	for _, op := range []protocol.Operation{r.Manifest, r.Upload, r.Prepare, r.Start, r.Page, r.Log, r.Cancel} {
		op.Bind(mux, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) },
			func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadRequest) })
	}
	accepts := func(pair [2]string) bool {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest(pair[0], "/"+pair[1], nil))
		return response.Code == http.StatusNoContent
	}
	api := (&Server{preparation: true}).routes()
	for _, pair := range spec.Paths {
		_, pattern := api.Handler(httptest.NewRequest(pair[0], "/"+pair[1], nil))
		if pattern == "" || !accepts(pair) {
			t.Errorf("missing operation %v", pair)
		}
	}
	for _, pair := range spec.Denied {
		if accepts(pair) {
			t.Errorf("accepted %v", pair)
		}
	}
	withoutPrepare := (&Server{}).routes()
	if _, pattern := withoutPrepare.Handler(httptest.NewRequest("PUT", "/prepare", nil)); pattern != "" {
		t.Fatal("registered preparation on an engine without it")
	}
}
