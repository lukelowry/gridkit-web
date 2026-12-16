package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

const (
	// The most a read may ask for, in bytes.
	maxReadBytes   = 16 << 20
	maxSolverBytes = 1 << 20
	maxQueryBytes  = 16 << 20
)

// Failure is what a client is told: a code to act on and a message to show. One whose code is missing lists the files a
// solver file names that the service does not hold.
type Failure struct {
	Code    string   `json:"code"`
	Message string   `json:"message"`
	Files   []string `json:"files,omitempty"`
	status  int
}

func (f *Failure) Error() string { return f.Message }

func failure(code, message string, status int) *Failure {
	return &Failure{Code: code, Message: message, status: status}
}
func invalid(message string) *Failure { return failure("invalid", message, http.StatusBadRequest) }
func internal(err error) *Failure {
	return failure("simulation", err.Error(), http.StatusInternalServerError)
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, err error) {
	var failure *Failure
	var missing missingFiles
	switch {
	case errors.As(err, &missing):
		reply(w, http.StatusConflict, &Failure{Code: "missing", Message: missing.Error(), Files: missing})
	case errors.As(err, &failure):
		reply(w, failure.status, failure)
	case errors.Is(err, errBusy):
		reply(w, http.StatusConflict, &Failure{Code: "busy", Message: err.Error()})
	case errors.Is(err, errClosing):
		reply(w, http.StatusServiceUnavailable, &Failure{Code: "unavailable", Message: err.Error()})
	case errors.Is(err, errExpired):
		reply(w, http.StatusGone, &Failure{Code: "expired", Message: "This simulation has expired."})
	default:
		log.Print(err)
		reply(w, http.StatusInternalServerError, &Failure{Code: "internal", Message: "The solver could not answer."})
	}
}

type Server struct {
	info     []byte
	manifest string
	runtime  *Runtime
}

func newServer(data, metadata string) (*Server, error) {
	versions, err := os.ReadFile(filepath.Join(metadata, "versions.json"))
	if err != nil {
		return nil, err
	}
	var engine map[string]string
	if err := json.Unmarshal(versions, &engine); err != nil || len(engine) == 0 {
		return nil, errors.New("invalid GridKit versions.json")
	}
	manifest, err := os.ReadFile(filepath.Join(metadata, "component-manifest.json"))
	if err != nil {
		return nil, err
	}
	var models []json.RawMessage
	if err := json.Unmarshal(manifest, &models); err != nil || len(models) == 0 {
		return nil, errors.New("invalid GridKit component-manifest.json")
	}
	info, err := json.Marshal(struct {
		Engine map[string]string `json:"engine"`
		Models []json.RawMessage `json:"models"`
	}{engine, models})
	if err != nil {
		return nil, err
	}
	runtime, err := newRuntime(data)
	if err != nil {
		return nil, err
	}
	return &Server{info: info, manifest: fmt.Sprintf("%x", sha256.Sum256(manifest)), runtime: runtime}, nil
}

// routes serves the API at this service's root, where a UI host mounts it as api/solver/.
func (s *Server) routes() http.Handler {
	api := http.NewServeMux()
	route := func(pattern string, handler func(http.ResponseWriter, *http.Request) error) {
		api.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if err := handler(w, r); err != nil {
				fail(w, err)
			}
		})
	}
	api.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("GridKit-Manifest", s.manifest)
		w.Write(s.info)
	})
	route("PUT /files/{name}", s.put)
	route("PUT /runs/{id}", s.begin)
	route("GET /runs/{id}", s.status)
	route("POST /runs/{id}/rows", s.rows)
	route("POST /runs/{id}/cancel", s.cancel)
	route("GET /runs/{id}/results", s.results)
	route("GET /runs/{id}/log", s.file("run.log", "text/plain"))
	root := http.NewServeMux()
	root.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	root.Handle("/", sameOrigin(api))
	return root
}

func sameOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" {
			if parsed, err := url.Parse(origin); err != nil || parsed.Host != r.Host {
				fail(w, failure("origin", "Use the UI's origin for simulation requests.", http.StatusForbidden))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// recording is a run and its store, once it has one.
func (s *Server) recording(r *http.Request) (*Run, *Store, error) {
	run, err := s.runtime.run(r.PathValue("id"))
	if err != nil {
		return nil, nil, err
	}
	run.mu.Lock()
	defer run.mu.Unlock()
	if run.store == nil {
		return nil, nil, failure("unavailable", "Nothing is recorded yet.", http.StatusConflict)
	}
	return run, run.store, nil
}

// put keeps a file under the name solver files call it by.
func (s *Server) put(w http.ResponseWriter, r *http.Request) error {
	name := r.PathValue("name")
	if !fileName.MatchString(name) {
		return invalid("Invalid file name.")
	}
	if err := s.runtime.files.put(name, http.MaxBytesReader(w, r.Body, maxFileBytes)); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) begin(w http.ResponseWriter, r *http.Request) error {
	if r.Header.Get("GridKit-Manifest") == "" {
		return failure("schema_changed", "Read the solver's model metadata before starting a simulation.", http.StatusPreconditionRequired)
	}
	if r.Header.Get("GridKit-Manifest") != s.manifest {
		return failure("schema_changed", "GridKit model metadata has changed. Reconnect before starting a simulation.", http.StatusConflict)
	}
	created, err := s.runtime.start(r.Context(), r.PathValue("id"), http.MaxBytesReader(w, r.Body, maxSolverBytes))
	if err != nil {
		return err
	}
	if created {
		w.WriteHeader(http.StatusCreated)
	} else {
		w.WriteHeader(http.StatusNoContent)
	}
	return nil
}

// status holds until the run moves past `after`, for at most a hold.
func (s *Server) status(w http.ResponseWriter, r *http.Request) error {
	run, err := s.runtime.run(r.PathValue("id"))
	if err != nil {
		return err
	}
	after := -1
	if text := r.URL.Query().Get("after"); text != "" {
		if after, err = strconv.Atoi(text); err != nil {
			return invalid("Expected an integer after.")
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), hold)
	defer cancel()
	run.waitUntil(ctx, func() bool { return run.sequence > after })
	status, err := run.status()
	if err != nil {
		return err
	}
	reply(w, http.StatusOK, status)
	return nil
}

func (s *Server) cancel(w http.ResponseWriter, r *http.Request) error {
	if err := s.runtime.cancel(r.Context(), r.PathValue("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func readQuery(w http.ResponseWriter, r *http.Request, query any) error {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxQueryBytes)).Decode(query); err != nil {
		return invalid("Expected a JSON query.")
	}
	return nil
}

func attach(w http.ResponseWriter, name, kind string) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
}

func (s *Server) results(w http.ResponseWriter, r *http.Request) error {
	_, store, err := s.recording(r)
	if err != nil {
		return err
	}
	attach(w, "results.csv", "text/csv")
	return store.writeCSV(store.extent.Load(), func(text []byte) error {
		_, err := w.Write(text)
		return err
	})
}

func (s *Server) file(name, kind string) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		run, err := s.runtime.run(r.PathValue("id"))
		if err != nil {
			return err
		}
		file, err := os.Open(filepath.Join(run.dir, name))
		if err != nil {
			return failure("unavailable", "This download is not available.", http.StatusNotFound)
		}
		defer file.Close()
		attach(w, name, kind)
		http.ServeContent(w, r, name, time.Time{}, file)
		return nil
	}
}
