package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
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
	switch {
	case errors.As(err, &failure):
		reply(w, failure.status, failure)
	case errors.Is(err, errExpired):
		reply(w, http.StatusGone, &Failure{Code: "expired", Message: "This simulation has expired."})
	default:
		log.Print(err)
		reply(w, http.StatusInternalServerError, &Failure{Code: "internal", Message: "The solver could not answer."})
	}
}

// Service owns the one run it retains, and the files that run names. It reads neither models nor settings: GridKit judges
// those.
type Service struct {
	data, token string
	info        []byte
	manifest    string
	files       *Files

	mu       sync.Mutex
	current  *Run
	starting bool
}

// newService requires `token` of every API request when it is set.
func newService(data, token, metadata string) (*Service, error) {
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
	if err := os.MkdirAll(data, 0o700); err != nil {
		return nil, err
	}
	// Runs do not outlive the process that owns them.
	entries, err := os.ReadDir(data)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			os.RemoveAll(filepath.Join(data, entry.Name()))
		}
	}
	files, err := newFiles(filepath.Join(data, "files"))
	if err != nil {
		return nil, err
	}
	return &Service{data: data, token: token, info: info, manifest: fmt.Sprintf("%x", sha256.Sum256(manifest)), files: files}, nil
}

// stop ends a run still going, as the service shuts down.
func (s *Service) stop() {
	s.mu.Lock()
	run := s.current
	s.mu.Unlock()
	if run != nil {
		run.stop()
	}
}

// routes serves the API at this service's root, where a UI host mounts it as api/solver/. Only /health is open.
func (s *Service) routes() http.Handler {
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
	route("POST /runs", s.begin)
	route("GET /runs/{id}", s.status)
	route("POST /runs/{id}/rows", s.rows)
	route("POST /runs/{id}/cancel", s.cancel)
	route("GET /runs/{id}/results", s.results)
	route("GET /runs/{id}/log", s.file("run.log", "text/plain"))
	route("GET /runs/{id}/solver", s.file("solver.json", "application/json"))
	root := http.NewServeMux()
	root.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	root.Handle("/", s.gate(api))
	return root
}

// gate admits requests that carry its token and come from its own origin.
func (s *Service) gate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.token != "" && subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.token)) != 1 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			fail(w, failure("authentication", "Solver authentication required.", http.StatusUnauthorized))
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			if parsed, err := url.Parse(origin); err != nil || parsed.Host != r.Host {
				fail(w, failure("origin", "Use the UI's origin for simulation requests.", http.StatusForbidden))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Service) run(r *http.Request) (*Run, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil || s.current.id != r.PathValue("id") {
		return nil, errExpired
	}
	s.current.hear()
	return s.current, nil
}

// recording is a run and its store, once it has one.
func (s *Service) recording(r *http.Request) (*Run, *Store, error) {
	run, err := s.run(r)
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
func (s *Service) put(w http.ResponseWriter, r *http.Request) error {
	name := r.PathValue("name")
	if !fileName.MatchString(name) {
		return invalid("Invalid file name.")
	}
	if err := s.files.put(name, http.MaxBytesReader(w, r.Body, maxFileBytes)); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// begin takes a solver file. It starts it only where the service holds every file it names: where it does not, it answers
// which, and starts nothing. An unfinished run refuses a solver file only while its page still polls.
func (s *Service) begin(w http.ResponseWriter, r *http.Request) error {
	if r.Header.Get("GridKit-Manifest") == "" {
		return failure("schema_changed", "Read the solver's model metadata before starting a simulation.", http.StatusPreconditionRequired)
	}
	if r.Header.Get("GridKit-Manifest") != s.manifest {
		return failure("schema_changed", "GridKit model metadata has changed. Reconnect before starting a simulation.", http.StatusConflict)
	}
	s.mu.Lock()
	previous := s.current
	if s.starting || (previous != nil && !previous.ended() && previous.watched()) {
		s.mu.Unlock()
		return failure("busy", "A simulation is already active.", http.StatusConflict)
	}
	s.starting = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.starting = false
		s.mu.Unlock()
	}()

	var settings map[string]any
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSolverBytes))
	decoder.UseNumber() // Settings reach GridKit as written.
	if err := decoder.Decode(&settings); err != nil || settings == nil {
		return invalid("Expected a solver file.")
	}
	text, named, missing, err := solverSettings(settings, s.files.path)
	if err != nil {
		return err
	}
	if len(missing) > 0 {
		return &Failure{Code: "missing", Message: "The solver does not hold a file this run names.", Files: missing, status: http.StatusConflict}
	}

	name := make([]byte, 16)
	rand.Read(name)
	dir := filepath.Join(s.data, hex.EncodeToString(name))
	if err := os.Mkdir(dir, 0o700); err != nil {
		return err
	}
	solver := filepath.Join(dir, "solver.json")
	err = os.WriteFile(solver, text, 0o600)
	// A UI that left while it asked has nothing to follow this run with.
	if err == nil {
		err = r.Context().Err()
	}
	if err != nil {
		os.RemoveAll(dir)
		return err
	}
	// Only a valid request replaces the previous run, stopping it if still going.
	if previous != nil {
		if err := previous.stop(); err != nil {
			os.RemoveAll(dir)
			return err
		}
	}
	run := newRun(dir)
	s.mu.Lock()
	s.current = run
	s.mu.Unlock()
	if previous != nil {
		previous.retire()
	}
	// The files this run names are kept for the next; the rest are forgotten with the run that named them.
	s.files.keep(named)
	run.start(solver)
	reply(w, http.StatusCreated, map[string]string{"id": run.id})
	return nil
}

// status holds until the run moves past `after`, for at most a hold.
func (s *Service) status(w http.ResponseWriter, r *http.Request) error {
	run, err := s.run(r)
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
	run.wait(ctx, after)
	status, err := run.status()
	if err != nil {
		return err
	}
	reply(w, http.StatusOK, status)
	return nil
}

func (s *Service) cancel(w http.ResponseWriter, r *http.Request) error {
	run, err := s.run(r)
	if err != nil {
		return err
	}
	if err := run.stop(); err != nil {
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

func (s *Service) results(w http.ResponseWriter, r *http.Request) error {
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

func (s *Service) file(name, kind string) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		run, err := s.run(r)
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
