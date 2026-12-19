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
	"sync"
	"time"

	"github.com/lukelowry/gridkit-web/packages/protocol"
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
	temporary string
	closeOnce sync.Once
	closeErr  error
	info      []byte
	manifest  string
	runtime   *simulations
}

// New creates a solver with a private recording directory.
func New(app Manifest, prepare func(context.Context, Study) (Run, error)) (*Server, error) {
	if prepare == nil || app.Engine["GridKit"] == "" || len(app.Models) == 0 {
		return nil, errors.New("missing solver configuration")
	}
	info, err := json.Marshal(app)
	if err != nil {
		return nil, err
	}
	sweep(os.TempDir())
	dir, err := os.MkdirTemp("", fmt.Sprintf("gridkit-%d-", os.Getpid()))
	if err != nil {
		return nil, err
	}
	rt, err := newSimulations(dir, prepare)
	if err != nil {
		return nil, errors.Join(err, os.RemoveAll(dir))
	}
	s := &Server{temporary: dir, runtime: rt, info: info, manifest: fmt.Sprintf("%x", sha256.Sum256(info))}
	s.Handler = s.routes()
	return s, nil
}

// sweep removes what solvers that are gone left in `root`: one that was killed, or a container restarted on its volume.
// Each directory is named for the process that owns it; this process has made none yet.
func sweep(root string) {
	entries, _ := os.ReadDir(root)
	for _, entry := range entries {
		var pid int
		if _, err := fmt.Sscanf(entry.Name(), "gridkit-%d-", &pid); err != nil || pid <= 0 || !entry.IsDir() {
			continue
		}
		if pid == os.Getpid() || !running(pid) {
			os.RemoveAll(filepath.Join(root, entry.Name()))
		}
	}
}

// Close stops the last run and removes private files.
func (s *Server) Close() error {
	s.closeOnce.Do(func() { s.closeErr = errors.Join(s.runtime.shutdown(), os.RemoveAll(s.temporary)) })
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
	bind(protocol.Routes.Start, s.begin)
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

func (s *Server) begin(w http.ResponseWriter, r *http.Request) error {
	if r.Header.Get(protocol.ManifestHeader) == "" {
		return failure("schema_changed", "Connect to the solver before starting a simulation.", http.StatusPreconditionRequired)
	}
	if r.Header.Get(protocol.ManifestHeader) != s.manifest {
		return failure("schema_changed", "The solver has changed. Reconnect before starting a simulation.", http.StatusConflict)
	}
	// A solver file is small. One still arriving after the page's patience holds the only slot for nothing.
	controller := http.NewResponseController(w)
	if controller.SetReadDeadline(time.Now().Add(time.Duration(protocol.Timing.PatienceSeconds)*time.Second)) == nil {
		defer controller.SetReadDeadline(time.Time{})
	}
	created, err := s.runtime.submit(r.Context(), r.PathValue("id"), http.MaxBytesReader(w, r.Body, maxSolverBytes))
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
