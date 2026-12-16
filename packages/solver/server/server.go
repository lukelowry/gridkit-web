package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	// The most a read may ask for, in bytes.
	maxReadBytes   = 16 << 20
	maxSolverBytes = 1 << 20
	maxQueryBytes  = 16 << 20
)

// apiError is what a client is told: a code to act on and a message to show. One whose code is missing lists the files a
// solver file names that the service does not hold.
type apiError struct {
	Code    string   `json:"code"`
	Message string   `json:"message"`
	Files   []string `json:"files,omitempty"`
	status  int
}

func (f *apiError) Error() string { return f.Message }

func failure(code, message string, status int) *apiError {
	return &apiError{Code: code, Message: message, status: status}
}
func invalid(message string) *apiError { return failure("invalid", message, http.StatusBadRequest) }
func internal(err error) *apiError {
	return failure("simulation", err.Error(), http.StatusInternalServerError)
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, err error) {
	var failure *apiError
	var missing missingFiles
	switch {
	case errors.As(err, &missing):
		reply(w, http.StatusConflict, &apiError{Code: "missing", Message: missing.Error(), Files: missing})
	case errors.As(err, &failure):
		reply(w, failure.status, failure)
	case errors.Is(err, ErrUnsupportedCase):
		reply(w, http.StatusUnprocessableEntity, &apiError{Code: "unsupported_case", Message: ErrUnsupportedCase.Error()})
	case errors.Is(err, errBusy):
		reply(w, http.StatusConflict, &apiError{Code: "busy", Message: err.Error()})
	case errors.Is(err, errClosing):
		reply(w, http.StatusServiceUnavailable, &apiError{Code: "unavailable", Message: err.Error()})
	case errors.Is(err, errExpired):
		reply(w, http.StatusGone, &apiError{Code: "expired", Message: "This simulation has expired."})
	default:
		log.Print(err)
		reply(w, http.StatusInternalServerError, &apiError{Code: "internal", Message: "The solver could not answer."})
	}
}

type service struct {
	selection bool
	info      []byte
	manifest  string
	runtime   *simulations
}

func newServer(directory string, app Server) (*service, error) {
	if app.Prepare == nil || len(app.Engine) == 0 || len(app.Formats) == 0 {
		return nil, errors.New("missing solver configuration")
	}
	for name, format := range app.Formats {
		if name == "" || len(format.Models) == 0 || format.Events == nil {
			return nil, fmt.Errorf("invalid case format %q", name)
		}
		classes := make(map[string]bool, len(format.Models))
		for _, model := range format.Models {
			if model.Class == "" || classes[model.Class] {
				return nil, fmt.Errorf("invalid solver model %q", model.Class)
			}
			classes[model.Class] = true
		}
	}
	info, err := json.Marshal(app)
	if err != nil {
		return nil, err
	}
	rt, err := newSimulations(directory, app.Prepare)
	if err != nil {
		return nil, err
	}
	return &service{selection: app.Selection, info: info, manifest: fmt.Sprintf("%x", sha256.Sum256(info)), runtime: rt}, nil
}

// routes serves the API at this solver’s root.
func (s *service) routes() http.Handler {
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
		w.Header().Set("Solver-Manifest", s.manifest)
		w.Write(s.info)
	})
	route("PUT /files/{name}", s.put)
	if s.selection {
		route("PUT /case", s.begin(loadCase))
		route("PUT /state", s.begin(loadState))
	}
	route("PUT /runs/{id}", s.begin(startRun))
	route("GET /runs/{id}", s.status)
	route("POST /runs/{id}/rows", s.rows)
	route("POST /runs/{id}/cancel", s.cancel)
	route("GET /runs/{id}/results", s.results)
	route("GET /runs/{id}/log", s.file("run.log", "text/plain"))
	root := http.NewServeMux()
	root.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	root.Handle("/", allowOrigins(api, os.Getenv("SOLVER_ORIGINS")))
	return root
}

// Browsers from other sites may use only explicitly configured origins.
// This is a browser policy. The deployment owns network access and authentication.
func allowOrigins(next http.Handler, origins string) http.Handler {
	allowed := make(map[string]bool)
	for _, origin := range strings.Fields(origins) {
		if strings.HasPrefix(origin, "https://") || strings.HasPrefix(origin, "http://") {
			allowed[origin] = true
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Vary", "Origin")
		origin := r.Header.Get("Origin")
		scheme := "http://"
		if r.TLS != nil {
			scheme = "https://"
		}
		if origin != "" && origin != scheme+r.Host {
			if !allowed[origin] {
				fail(w, failure("origin", "This site cannot use this solver.", http.StatusForbidden))
				return
			}
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Expose-Headers", "Solver-Manifest")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Allow-Methods", "GET, PUT, POST")
				h.Set("Access-Control-Allow-Headers", "Content-Type, Solver-Manifest")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// recording is a run and its store, once it has one.
func (s *service) recording(r *http.Request) (*simulation, *rowStore, error) {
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
func (s *service) put(w http.ResponseWriter, r *http.Request) error {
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

func (s *service) begin(op operation) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		if r.Header.Get("Solver-Manifest") == "" {
			return failure("schema_changed", "Connect to the solver before starting a simulation.", http.StatusPreconditionRequired)
		}
		if r.Header.Get("Solver-Manifest") != s.manifest {
			return failure("schema_changed", "The solver has changed. Reconnect before starting a simulation.", http.StatusConflict)
		}
		created, err := s.runtime.submit(r.Context(), op, r.PathValue("id"), http.MaxBytesReader(w, r.Body, maxSolverBytes))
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
}

// status holds until the run moves past `after`, for at most a hold.
func (s *service) status(w http.ResponseWriter, r *http.Request) error {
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

func (s *service) cancel(w http.ResponseWriter, r *http.Request) error {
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

func (s *service) results(w http.ResponseWriter, r *http.Request) error {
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

func (s *service) file(name, kind string) func(http.ResponseWriter, *http.Request) error {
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
