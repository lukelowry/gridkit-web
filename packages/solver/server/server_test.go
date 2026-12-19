package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/lukelowry/gridkit-web/packages/protocol"
)

// A case, and a solver file that names it.
const (
	aModel  = "\x81\xa5buses\x90"
	aSolver = `{"tmax":1,"system_model_file":"a.case.msgpack"}`
)

var testApp = Manifest{
	Engine: map[string]string{"GridKit": "test"},
	Models: []json.RawMessage{json.RawMessage(`{"class":"ExampleDevice","parameters":[],"buses":[],"inputs":[],"outputs":[],"monitors":[],"initial_values":[]}`)},
}

var testDigest = func() string {
	info, _ := json.Marshal(testApp)
	return fmt.Sprintf("%x", sha256.Sum256(info))
}()

func testPrepare(_ context.Context, study Study) (Run, error) {
	if study.Settings["incompatible"] == true {
		return nil, ErrUnsupportedCase
	}
	path, err := study.WriteSettings()
	if err != nil {
		return nil, err
	}
	return func(ctx context.Context, rows *os.File, log io.Writer) error {
		cmd := exec.CommandContext(ctx, "simulate", path)
		cmd.Dir, cmd.Stdout, cmd.Stderr = study.Directory, log, log
		cmd.ExtraFiles = []*os.File{rows}
		cmd.WaitDelay = 3 * time.Second
		return cmd.Run()
	}, nil
}

func testService(t *testing.T) *httptest.Server {
	t.Helper()
	service, err := New(testApp, testPrepare)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(service)
	t.Cleanup(func() {
		server.Close()
		service.Close()
	})
	return server
}

// fakeSolver puts a shell script on the PATH as the solver: it reads its recording descriptor as the real one does.
func fakeSolver(t *testing.T, script string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("a child inherits extra files on Unix only")
	}
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, "simulate"), []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", directory+string(os.PathListSeparator)+os.Getenv("PATH"))
}

// printed is a shell command writing `recording` to the solver's recording descriptor, byte for byte.
func printed(recording []byte) string {
	var text strings.Builder
	for _, b := range recording {
		fmt.Fprintf(&text, `\%03o`, b)
	}
	return "printf '" + text.String() + "' >&3"
}

// put gives the service `text` as the file `name`.
func put(t *testing.T, server *httptest.Server, name, text string) *http.Response {
	t.Helper()
	request, _ := http.NewRequest(http.MethodPut, server.URL+"/files/"+name, strings.NewReader(text))
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	return response
}

// begin asks the service to run a solver file.
func begin(t *testing.T, server *httptest.Server, solver string) *http.Response {
	t.Helper()
	return beginWithDigest(t, server, solver, testDigest)
}

func beginWithDigest(t *testing.T, server *httptest.Server, solver, digest string) *http.Response {
	t.Helper()
	var id [16]byte
	rand.Read(id[:])
	address := fmt.Sprintf("%s/runs/%x-%x-%x-%x-%x", server.URL, id[:4], id[4:6], id[6:8], id[8:10], id[10:])
	request, _ := http.NewRequest(http.MethodPut, address, strings.NewReader(solver))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Solver-Manifest", digest)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	return response
}

// missing is the files the service says a solver file names that it does not hold, in order.
func missing(t *testing.T, response *http.Response) []string {
	t.Helper()
	var failure apiError
	if err := json.NewDecoder(response.Body).Decode(&failure); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusConflict || failure.Code != "missing" {
		t.Fatalf("%d %+v", response.StatusCode, failure)
	}
	slices.Sort(failure.Files)
	return failure.Files
}

// started gives the service a case and runs a solver file that names it.
func started(t *testing.T, server *httptest.Server) string {
	t.Helper()
	response := begin(t, server, aSolver)
	if response.StatusCode == http.StatusConflict {
		if names := missing(t, response); !slices.Equal(names, []string{"a.case.msgpack"}) {
			t.Fatal(names)
		}
		if upload := put(t, server, "a.case.msgpack", aModel); upload.StatusCode != http.StatusNoContent {
			t.Fatal(upload.Status)
		}
		response = begin(t, server, aSolver)
	}
	if response.StatusCode != http.StatusCreated {
		text, _ := io.ReadAll(response.Body)
		t.Fatalf("%d %s", response.StatusCode, text)
	}
	return response.Request.URL.String()
}

func finished(t *testing.T, address string) runPage {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for from := 0; time.Now().Before(deadline); {
		page, _ := answer(t, address, from)
		from += page.Count
		if terminal(page.State) && page.Rows == from {
			return page
		}
	}
	t.Fatal("the run did not end")
	return runPage{}
}

func answer(t *testing.T, address string, first int) (runPage, []float64) {
	t.Helper()
	response, err := http.Get(fmt.Sprintf("%s?from=%d", address, first))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK {
		t.Fatalf("%d %s", response.StatusCode, body)
	}
	reader, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	body, err = io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	size := binary.LittleEndian.Uint32(body)
	var header runPage
	if err := json.Unmarshal(body[4:4+size], &header); err != nil {
		t.Fatal(err)
	}
	numbers := body[4+size:]
	values := make([]float64, len(numbers)/8)
	for i := range values {
		values[i] = math.Float64frombits(binary.LittleEndian.Uint64(numbers[i*8:]))
	}
	if header.First != first || response.Header.Get("Content-Type") != "application/gzip" {
		t.Fatal("unexpected page", header, response.Header)
	}
	return header, values
}

func getJSON(t *testing.T, address string, status int, into any) {
	t.Helper()
	response, err := http.Get(address)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	text, _ := io.ReadAll(response.Body)
	if response.StatusCode != status {
		t.Fatalf("%s: %d %s", address, response.StatusCode, text)
	}
	if into != nil {
		if err := json.Unmarshal(text, into); err != nil {
			t.Fatalf("%s: %v in %s", address, err, text)
		}
	}
}

func postJSON(t *testing.T, address string, body any) *http.Response {
	t.Helper()
	text, _ := json.Marshal(body)
	response, err := http.Post(address, "application/json", bytes.NewReader(text))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	return response
}

func codeOf(t *testing.T, response *http.Response) string {
	t.Helper()
	var failure apiError
	if err := json.NewDecoder(response.Body).Decode(&failure); err != nil {
		t.Fatal(err)
	}
	return failure.Code
}

func TestRoutesOwnTheirMethodsAndNothingElse(t *testing.T) {
	server := testService(t)
	for path, status := range map[string]int{
		"/":                     http.StatusOK,
		"/missing":              http.StatusNotFound,
		"/api/runs":             http.StatusNotFound,
		"/runs":                 http.StatusNotFound,
		"/files/a.case.msgpack": http.StatusMethodNotAllowed,
		"/files":                http.StatusNotFound,
		"/runs/none/cancel":     http.StatusMethodNotAllowed,
		"/runs/none/missing":    http.StatusNotFound,
		"/runs/none":            http.StatusBadRequest,
		"/health":               http.StatusNotFound,
	} {
		response, err := http.Get(server.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != status {
			t.Errorf("%s: %d", path, response.StatusCode)
		}
	}
}

func TestARunRecordsAndServesWhatTheSolverWrites(t *testing.T) {
	fakeSolver(t, `cat "$1" >&2`+"\n"+printed(recordingOf("t,Bus_1_Vm,Bus_1_Va", 0, 1, 2))+"\n"+printed(doubles(1, 3, 4)))
	server := testService(t)
	address := started(t, server)
	status := finished(t, address)
	if status.State != "completed" || status.Rows != 2 || *status.Range != [2]float64{0, 1} {
		t.Fatalf("%+v", status)
	}

	page, values := answer(t, address, 0)
	columns := page.Columns
	if !slices.Equal(columns, []string{"Bus_1_Vm", "Bus_1_Va"}) || !slices.Equal(values, []float64{0, 1, 2, 1, 3, 4}) {
		t.Fatal(columns, values)
	}

	download := func(name string) string {
		response, err := http.Get(address + "/" + name)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.Header.Get("Content-Type") != "text/plain" || !strings.HasPrefix(response.Header.Get("Content-Disposition"), "attachment") {
			t.Errorf("%s: %v", name, response.Header)
		}
		text, _ := io.ReadAll(response.Body)
		return string(text)
	}
	// The script writes the settings it was given to its log: the case it names, where the service keeps it.
	if log := download("log"); !strings.Contains(log, `/inputs/a.case.msgpack"`) {
		t.Errorf("%s", log)
	}

}

func TestStatusWakesOnPublication(t *testing.T) {
	fakeSolver(t, printed(recordingOf("t,a", 0, 1))+"; sleep 0.5")
	server := testService(t)
	address := started(t, server)
	first, _ := answer(t, address, 0)
	began := time.Now()
	next, _ := answer(t, address, first.Count)
	if !terminal(next.State) || time.Since(began) > 5*time.Second {
		t.Errorf("%+v after %v", next, time.Since(began))
	}
}

func TestProgressIncludesTheLastRowsBeforeAPause(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		run := newRun("study")
		run.store = &rowStore{}
		run.store.extent.Store(&extent{rows: 14, end: 0.13})
		run.rowsReady()
		time.Sleep(12 * time.Millisecond)
		changed := run.changed
		run.store.extent.Store(&extent{rows: 101, end: 1})
		run.rowsReady()

		// The solver is computing its next batch. No further writes wake readers.
		time.Sleep(40 * time.Millisecond)
		synctest.Wait()
		status, err := run.page(t.Context(), 14)
		if err != nil || run.changed == changed || status.Rows != 101 || *status.Range != [2]float64{0, 1} {
			t.Fatalf("progress after burst: %+v, %v", status, err)
		}

		run.rowsReady()
		run.publish("completed", nil)
		changed = run.changed
		time.Sleep(time.Second)
		synctest.Wait()
		if final, _ := run.page(t.Context(), 101); final.State != "completed" || run.changed != changed {
			t.Fatalf("unexpected update after completion: %+v", final)
		}
	})
}

func TestAFailedRunSaysWhy(t *testing.T) {
	for script, code := range map[string]string{
		`exit 3`:                                "simulation",
		printed(recordingOf("t,a")):             "output", // no samples
		`exit 0`:                                "output",
		printed(recordingOf("t,a", 0, 1, 2)):    "output", // a partial row
		printed([]byte("t,a")):                  "output", // a partial header
		printed(recordingOf("t,a", 1, 0, 0, 1)): "output", // time running backwards
		// the solver's output flushes at buffer boundaries: where it fails, a recording cut short is its failure.
		printed(recordingOf("t,a", 0, 1, 2)) + "; exit 3": "simulation",
		printed([]byte("t,a")) + "; exit 3":               "simulation",
		// One the service refuses is the recording's, however the solver then ends.
		printed(recordingOf("a,b", 0, 1)) + "; exit 3": "output",
	} {
		t.Run(script, func(t *testing.T) {
			fakeSolver(t, script)
			status := finished(t, started(t, testService(t)))
			if status.State != "failed" || status.Error == nil || status.Error.Code != code {
				t.Errorf("%+v", status)
			}
		})
	}
}

func TestOneRunAtATimeAndABadRequestKeepsTheLast(t *testing.T) {
	fakeSolver(t, printed(recordingOf("t,a", 0, 1))+`; while [ ! -e "$PWD/done" ]; do sleep 0.01; done`)
	server := testService(t)
	address := started(t, server)
	if response := begin(t, server, aSolver); response.StatusCode != http.StatusConflict || codeOf(t, response) != "busy" {
		t.Errorf("%d", response.StatusCode)
	}
	if response := postJSON(t, address+"/cancel", nil); response.StatusCode != http.StatusNoContent {
		t.Errorf("%d", response.StatusCode)
	}
	if status := finished(t, address); status.State != "cancelled" {
		t.Errorf("%+v", status)
	}
	for _, solver := range []string{`not json`, `[]`, `null`, `{"system_model_file":"../a.case.msgpack"}`, `{"system_model_file":7}`} {
		if response := begin(t, server, solver); response.StatusCode != http.StatusBadRequest || codeOf(t, response) != "invalid" {
			t.Errorf("%s: %d", solver, response.StatusCode)
		}
	}
	if files := missing(t, begin(t, server, `{"system_model_file":"b.case.msgpack"}`)); !slices.Equal(files, []string{"b.case.msgpack"}) {
		t.Errorf("%v", files)
	}
	if status, _ := answer(t, address, 0); status.State != "cancelled" {
		t.Errorf("%+v", status)
	}
}

func TestARunIsToldWhichFilesItNamesAreNotHeld(t *testing.T) {
	server := testService(t)
	solver := `{"tmax":1,"system_model_file":"a.case.msgpack","state_file":"a.state.msgpack","output_file":"anywhere"}`
	if files := missing(t, begin(t, server, solver)); !slices.Equal(files, []string{"a.case.msgpack", "a.state.msgpack"}) {
		t.Errorf("%v", files)
	}
	if response := put(t, server, "a.case.msgpack", aModel); response.StatusCode != http.StatusNoContent {
		t.Fatalf("%d", response.StatusCode)
	}
	if files := missing(t, begin(t, server, solver)); !slices.Equal(files, []string{"a.state.msgpack"}) {
		t.Errorf("%v", files)
	}
}

func TestAFileIsKeptWholeUnderAPlainNameOrNotAtAll(t *testing.T) {
	server := testService(t)
	for name, text := range map[string]string{
		"a.case.msgpack":  "\x81\xa8monitors\x90",
		"b.case.msgpack":  "invalid",
		"c.case.msgpack":  "\x81\xa5buses\x91",
		".hidden":         aModel,
		"a%2Fb.json":      aModel,
		"..%2Fb.json":     aModel,
		"a%20b.json":      aModel,
		"%2E%2E":          aModel,
		"d.state.msgpack": `[]`,
	} {
		if response := put(t, server, name, text); response.StatusCode != http.StatusBadRequest || codeOf(t, response) != "invalid" {
			t.Errorf("%s: %d", name, response.StatusCode)
		}
	}
	// None of them is held, by any name a solver file could give.
	for _, name := range []string{"a.case.msgpack", "b.case.msgpack", "c.case.msgpack", "d.state.msgpack", "b.json"} {
		if files := missing(t, begin(t, server, `{"future_file":"`+name+`"}`)); !slices.Equal(files, []string{name}) {
			t.Errorf("%s: %v", name, files)
		}
	}
}

func TestAnAbandonedFileIsNotHeld(t *testing.T) {
	server := testService(t)
	body, writer := io.Pipe()
	ctx, abandon := context.WithCancel(context.Background())
	request, _ := http.NewRequestWithContext(ctx, http.MethodPut, server.URL+"/files/a.case.msgpack", body)
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		if response, err := http.DefaultClient.Do(request); err == nil {
			response.Body.Close()
		}
	}()
	io.WriteString(writer, "\x81\xa5buses\x91")
	abandon()
	writer.CloseWithError(io.ErrUnexpectedEOF)
	<-answered
	if files := missing(t, begin(t, server, aSolver)); !slices.Equal(files, []string{"a.case.msgpack"}) {
		t.Errorf("%v", files)
	}
}

func TestTheServiceKeepsTheFilesItsLastRunNamesAndForgetsTheRest(t *testing.T) {
	fakeSolver(t, `cat "$1" >&2`+"\n"+printed(recordingOf("t,a", 0, 1)))
	server := testService(t)
	for _, name := range []string{"a.case.msgpack", "a.state.msgpack", "b.case.msgpack"} {
		if response := put(t, server, name, aModel); response.StatusCode != http.StatusNoContent {
			t.Fatalf("%s: %d", name, response.StatusCode)
		}
	}
	run := func(solver string) string {
		t.Helper()
		response := begin(t, server, solver)
		if response.StatusCode != http.StatusCreated {
			text, _ := io.ReadAll(response.Body)
			t.Fatalf("%d %s", response.StatusCode, text)
		}
		address := response.Request.URL.String()
		finished(t, address)
		return address
	}
	// A run names its case and the state it starts from; the solver is pointed at where the service keeps each.
	run(`{"tmax":1,"system_model_file":"a.case.msgpack","state_file":"a.state.msgpack"}`)
	// Another study of the same case sends nothing but its solver file: the service holds what the last run named.
	run(`{"tmax":2,"system_model_file":"a.case.msgpack"}`)
	// What neither run named is forgotten, and so is the state the last run did not name.
	for _, name := range []string{"b.case.msgpack", "a.state.msgpack"} {
		if files := missing(t, begin(t, server, `{"future_file":"`+name+`"}`)); !slices.Equal(files, []string{name}) {
			t.Errorf("%s: %v", name, files)
		}
	}
}

func TestTheRootDescribesTheRunningEngineAndGuardsItsRuns(t *testing.T) {
	server := testService(t)
	response, err := http.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var info Manifest
	if err := json.NewDecoder(response.Body).Decode(&info); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "application/json" || response.Header.Get("Solver-Manifest") != testDigest ||
		info.Engine["GridKit"] != "test" || !reflect.DeepEqual(info.Models, testApp.Models) {
		t.Fatalf("%d %s %+v", response.StatusCode, response.Header.Get("Solver-Manifest"), info)
	}
	for digest, status := range map[string]int{"": http.StatusPreconditionRequired, strings.Repeat("0", 64): http.StatusConflict} {
		refused := beginWithDigest(t, server, aSolver, digest)
		if refused.StatusCode != status || codeOf(t, refused) != "schema_changed" {
			t.Fatalf("digest %q: %d", digest, refused.StatusCode)
		}
	}
	if files := missing(t, beginWithDigest(t, server, aSolver, testDigest)); !slices.Equal(files, []string{"a.case.msgpack"}) {
		t.Fatalf("current manifest: %v", files)
	}
}

func TestARunNobodyFollowsGivesWayToTheNext(t *testing.T) {
	fakeSolver(t, printed(recordingOf("t,a", 0, 1))+`; while [ ! -e "$PWD/done" ]; do sleep 0.01; done`)
	// Set before the service starts; restored after it stops.
	previous := unwatched
	t.Cleanup(func() { unwatched = previous })
	unwatched = 500 * time.Millisecond
	server := testService(t)
	first := started(t, server)
	// A polled run refuses another.
	answer(t, first, 0)
	if response := begin(t, server, aSolver); response.StatusCode != http.StatusConflict || codeOf(t, response) != "busy" {
		t.Errorf("%d", response.StatusCode)
	}
	// Unpolled past unwatched, it is stopped and replaced.
	time.Sleep(2 * unwatched)
	second := started(t, server)
	var failure apiError
	getJSON(t, first+"?from=0", http.StatusGone, &failure)
	if failure.Code != "expired" {
		t.Errorf("%+v", failure)
	}
	if response := postJSON(t, second+"/cancel", nil); response.StatusCode != http.StatusNoContent {
		t.Errorf("%d", response.StatusCode)
	}
}

func TestStartingARunRetiresTheLast(t *testing.T) {
	fakeSolver(t, printed(recordingOf("t,a", 0, 1)))
	server := testService(t)
	first := started(t, server)
	finished(t, first)
	second := started(t, server)
	finished(t, second)
	var failure apiError
	getJSON(t, first+"?from=0", http.StatusGone, &failure)
	if failure.Code != "expired" {
		t.Errorf("%+v", failure)
	}
}

func TestCancellingKeepsAReadablePartialResult(t *testing.T) {
	fakeSolver(t, printed(recordingOf("t,a", 0, 1, 1, 2))+"; trap 'exit 1' TERM; while :; do sleep 0.01; done")
	server := testService(t)
	address := started(t, server)
	for first := 0; first < 2; {
		page, _ := answer(t, address, first)
		first += page.Count
	}
	if response := postJSON(t, address+"/cancel", nil); response.StatusCode != http.StatusNoContent {
		t.Errorf("%d", response.StatusCode)
	}
	status, _ := answer(t, address, 0)
	if status.State != "cancelled" || status.Rows != 2 {
		t.Errorf("%+v", status)
	}
	_, values := answer(t, address, 0)
	if !slices.Equal(values, []float64{0, 1, 1, 2}) {
		t.Fatal(values)
	}
	var failure apiError
	getJSON(t, address+"?from=soon", http.StatusBadRequest, &failure)
}

func TestStudyCanStageMoreThanEightInputs(t *testing.T) {
	server := testService(t)
	settings := map[string]string{}
	for i := range maxFiles + 2 {
		settings[fmt.Sprintf("input%d_file", i)] = fmt.Sprintf("input%d.msgpack", i)
	}
	study, _ := json.Marshal(settings)
	names := missing(t, begin(t, server, string(study)))
	if len(names) != len(settings) {
		t.Fatal(names)
	}
	for _, name := range names {
		if response := put(t, server, name, aModel); response.StatusCode != http.StatusNoContent {
			t.Fatal(response.Status)
		}
	}
	if response := begin(t, server, string(study)); response.StatusCode != http.StatusCreated {
		t.Fatal(response.Status)
	}
}

func TestCancelWaitsForAStartWhoseBodyIsStillArriving(t *testing.T) {
	handler := testService(t).Config.Handler
	address := "/runs/7bf14e6f-fcad-4fb3-85ee-ea8f91ce210c"
	send := func(method, path string, body io.Reader) int {
		request := httptest.NewRequest(method, path, body)
		request.Header.Set("Solver-Manifest", testDigest)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		return response.Code
	}
	body, writer := io.Pipe()
	defer writer.Close()
	started, stopped := make(chan int, 1), make(chan int, 1)
	go func() { started <- send(http.MethodPut, address, body) }()
	// Writing to this pipe completes only when begin has reserved the ID and reads the body.
	if _, err := io.WriteString(writer, "{"); err != nil {
		t.Fatal(err)
	}
	go func() { stopped <- send(http.MethodPost, address+"/cancel", nil) }()
	select {
	case code := <-stopped:
		t.Fatalf("cancel answered before acceptance: %d", code)
	case <-time.After(25 * time.Millisecond):
	}
	if _, err := io.WriteString(writer, "}"); err != nil {
		t.Fatal(err)
	}
	writer.Close()
	if code := <-started; code != http.StatusCreated {
		t.Fatal(code)
	}
	if code := <-stopped; code != http.StatusNoContent {
		t.Fatal(code)
	}
	if code := send(http.MethodPut, address, strings.NewReader("{}")); code != http.StatusNoContent {
		t.Fatal(code)
	}
}

func TestFilesStayTheServicesChoice(t *testing.T) {
	held := func(name string) (string, bool) { return "/kept/" + name, name != "absent.state.msgpack" }
	// A solver file names files; the service says where each is, and where the recording goes, whatever the page said.
	future := map[string]any{"flags": []any{false, nil}}
	events := []any{map[string]any{"type": "future_event", "payload": []any{"value"}}}
	settings := map[string]any{"dt_monitor": 0.02, "max_steps": 0, "events": events, "future_setting": future, "output_file": "/data/x", "output_format": "csv",
		"system_model_file": "a.case.msgpack", "state_file": "a.state.msgpack", "future_file": "a.future.json"}
	named, missing, err := solverSettings(settings, held)
	if err != nil || missing != nil || !slices.Equal(named, []string{"a.future.json", "a.state.msgpack", "a.case.msgpack"}) {
		t.Fatalf("%v %v %v", named, missing, err)
	}
	for _, key := range []string{"output_file", "output_format"} {
		if _, ok := settings[key]; ok {
			t.Errorf("retained %s", key)
		}
	}
	for key, value := range map[string]any{"future_setting": future, "events": events, "max_steps": 0, "dt_monitor": 0.02,
		"system_model_file": "/kept/a.case.msgpack", "state_file": "/kept/a.state.msgpack", "future_file": "/kept/a.future.json"} {
		if !reflect.DeepEqual(settings[key], value) {
			t.Errorf("%s: %v", key, settings[key])
		}
	}
	if _, ok := settings["abs_tol"]; ok {
		t.Fatal("an omitted integration setting was supplied")
	}
	// Lacking a file it names, there are no settings to run: only which files those are.
	named, missing, err = solverSettings(map[string]any{"system_model_file": "a.case.msgpack", "state_file": "absent.state.msgpack"}, held)
	if err != nil || !slices.Equal(missing, []string{"absent.state.msgpack"}) || len(named) != 2 {
		t.Errorf("%v %v %v", named, missing, err)
	}
	for kind, key := range protocol.Inputs {
		for _, bad := range []string{"input." + kind + ".json", "wrong.msgpack"} {
			if _, _, err := solverSettings(map[string]any{key: bad}, held); err == nil {
				t.Errorf("%s accepted %s", key, bad)
			}
		}
	}
	// No name reaches outside what the service keeps.
	for _, name := range []any{"/etc/passwd", "../a.case.msgpack", "a/b.json", `a\b.json`, ".hidden", "", 7, nil, []any{"a.case.msgpack"}} {
		if _, _, err := solverSettings(map[string]any{"system_model_file": name}, held); err == nil {
			t.Errorf("%v was accepted", name)
		}
	}
}

func TestUnsupportedCasePreservesRecording(t *testing.T) {
	fakeSolver(t, printed(recordingOf("t,x", 0, 1)))
	service := testService(t)
	address := started(t, service)
	if finished(t, address).State != "completed" {
		t.Fatal("first run did not complete")
	}
	refused := begin(t, service, `{"system_model_file":"a.case.msgpack","incompatible":true}`)
	if refused.StatusCode != 422 || codeOf(t, refused) != "unsupported_case" {
		t.Fatal(refused.Status)
	}
	if page, _ := answer(t, address, 0); page.Rows != 1 {
		t.Fatal("previous recording lost")
	}
}

func TestServerOwnsPrivateFiles(t *testing.T) {
	if _, err := New(Manifest{}, testPrepare); err == nil {
		t.Fatal("accepted empty manifest")
	}
	svc, err := New(testApp, testPrepare)
	if err != nil {
		t.Fatal(err)
	}
	dir := svc.temporary
	if _, err := os.Stat(dir); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := svc.Close(); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}

func TestStartingClearsWhatDeadSolversLeft(t *testing.T) {
	gone := exec.Command(os.Args[0], "-test.run=^$")
	if err := gone.Run(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	left := fmt.Sprintf("gridkit-%d-left", gone.Process.Pid)
	mine := fmt.Sprintf("gridkit-%d-restarted", os.Getpid())
	theirs := fmt.Sprintf("gridkit-%d-running", os.Getppid())
	for _, name := range []string{left, mine, theirs, "gridkit-notes", "other"} {
		if err := os.MkdirAll(filepath.Join(root, name, "inputs"), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	file := fmt.Sprintf("gridkit-%d-file", gone.Process.Pid)
	if err := os.WriteFile(filepath.Join(root, file), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	sweep(root)
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	var kept []string
	for _, entry := range entries {
		kept = append(kept, entry.Name())
	}
	want := []string{file, theirs, "gridkit-notes", "other"}
	slices.Sort(want)
	if !slices.Equal(kept, want) {
		t.Fatalf("kept %v, wanted %v", kept, want)
	}
}
