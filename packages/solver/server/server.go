package server

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"workspace/packages/solver/protocol"
)

const maxSolverBytes = 1 << 20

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
		reply(w, http.StatusUnprocessableEntity, &apiError{Code: "unsupported_case", Message: err.Error()})
	case errors.Is(err, ErrBusy):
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

// Server owns one engine and its recording. It can be served directly or over Connect.
type Server struct {
	http.Handler
	engine      Engine
	temporary   string
	closeOnce   sync.Once
	closeErr    error
	preparation bool
	info        []byte
	manifest    string
	runtime     *simulations
}

// New owns one engine and its private recording directory, including on startup failure.
func New(engine Engine) (_ *Server, err error) {
	if engine == nil {
		return nil, errors.New("missing solver engine")
	}
	s := &Server{engine: engine}
	defer func() {
		if err != nil {
			err = errors.Join(err, s.Close())
		}
	}()
	app := engine.Manifest()
	if len(app.Engine) == 0 || len(app.Formats) == 0 {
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
	s.temporary, err = os.MkdirTemp("", "gridkit-")
	if err != nil {
		return nil, err
	}
	rt, err := newSimulations(s.temporary, engine.Prepare)
	if err != nil {
		return nil, err
	}
	s.preparation, s.runtime = app.Preparation, rt
	s.info, s.manifest = info, fmt.Sprintf("%x", sha256.Sum256(info))
	s.Handler = s.routes()
	return s, nil
}

// Close stops the last run and releases engine resources after requests drain.
func (s *Server) Close() error {
	s.closeOnce.Do(func() {
		if s.runtime != nil {
			s.closeErr = s.runtime.shutdown()
		}
		s.closeErr = errors.Join(s.closeErr, s.engine.Close())
		if s.temporary != "" {
			s.closeErr = errors.Join(s.closeErr, os.RemoveAll(s.temporary))
		}
	})
	return s.closeErr
}

// routes serves the API at this solver’s root.
func (s *Server) routes() *http.ServeMux {
	api := http.NewServeMux()
	reject := func(w http.ResponseWriter, _ *http.Request) { fail(w, invalid("Invalid solver request.")) }
	bind := func(op protocol.Operation, handle func(http.ResponseWriter, *http.Request) error) {
		op.Bind(api, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			if op.Media != "" {
				w.Header().Set("Content-Type", op.Media)
			}
			if err := handle(w, r); err != nil {
				fail(w, err)
			}
		}, reject)
	}
	bind(protocol.Routes.Manifest, s.describe)
	bind(protocol.Routes.Upload, s.put)
	if s.preparation {
		bind(protocol.Routes.Prepare, s.begin(prepareStudy))
	}
	bind(protocol.Routes.Start, s.begin(startRun))
	bind(protocol.Routes.Page, s.read)
	bind(protocol.Routes.Cancel, s.cancel)
	bind(protocol.Routes.Log, s.log)
	return api
}

func (s *Server) describe(w http.ResponseWriter, _ *http.Request) error {
	w.Header().Set(protocol.ManifestHeader, s.manifest)
	w.Write(s.info)
	return nil
}

// put keeps a file under the name solver files call it by.
func (s *Server) put(w http.ResponseWriter, r *http.Request) error {
	name := r.PathValue("name")
	if err := s.runtime.files.put(name, http.MaxBytesReader(w, r.Body, maxFileBytes)); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) begin(op operation) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		if r.Header.Get(protocol.ManifestHeader) == "" {
			return failure("schema_changed", "Connect to the solver before starting a simulation.", http.StatusPreconditionRequired)
		}
		if r.Header.Get(protocol.ManifestHeader) != s.manifest {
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

func (s *Server) cancel(w http.ResponseWriter, r *http.Request) error {
	if err := s.runtime.cancel(r.Context(), r.PathValue("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) log(w http.ResponseWriter, r *http.Request) error {
	run, err := s.runtime.acquire(r.PathValue("id"))
	if err != nil {
		return err
	}
	defer run.release()
	file, err := os.Open(filepath.Join(run.dir, "run.log"))
	if err != nil {
		return failure("unavailable", "This download is not available.", http.StatusNotFound)
	}
	defer file.Close()
	w.Header().Set("Content-Disposition", `attachment; filename="run.log"`)
	http.ServeContent(w, r, "run.log", time.Time{}, file)
	return nil
}
