package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"testing"
)

func runWith(store *rowStore, state string) *simulation {
	return &simulation{id: "run", state: state, store: store, sequence: 1, changed: make(chan struct{}), done: make(chan struct{})}
}

// The solver package's tests read the same fixture, so both solvers agree on what a read answers, and on its bytes.
type sharedFixture struct {
	Columns []string    `json:"columns"`
	Rows    [][]float64 `json:"rows"`
	Reply   string      `json:"reply"`
	Reads   []struct {
		Query json.RawMessage `json:"query"`
		First int             `json:"first"`
		Count int             `json:"count"`
		Code  string          `json:"code"`
	} `json:"reads"`
}

// fixtureRun serves the fixture's rows as a completed run at /runs/run.
func fixtureRun(t *testing.T) (sharedFixture, string) {
	t.Helper()
	text, err := os.ReadFile("../test/stream.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture sharedFixture
	if err := json.Unmarshal(text, &fixture); err != nil {
		t.Fatal(err)
	}
	store := newTestStore(t, fixture.Columns)
	for _, row := range fixture.Rows {
		if err := store.append(row); err != nil {
			t.Fatal(err)
		}
	}
	server := httptest.NewServer((&service{runtime: &simulations{current: runWith(store, "completed")}}).routes())
	t.Cleanup(server.Close)
	return fixture, server.URL + "/runs/run/rows"
}

func TestSharedWireFixture(t *testing.T) {
	fixture, address := fixtureRun(t)
	body, _ := io.ReadAll(postJSON(t, address, map[string]any{"columns": fixture.Columns, "maxBytes": 4096}).Body)
	if encoded := base64.StdEncoding.EncodeToString(body); encoded != fixture.Reply {
		t.Errorf("the reply changed; the solver package's tests read this fixture too:\n%s", encoded)
	}
}

func TestReadsAnswerAsTheSharedFixtureSays(t *testing.T) {
	fixture, address := fixtureRun(t)
	for _, read := range fixture.Reads {
		response, err := http.Post(address, "application/json", bytes.NewReader(read.Query))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { response.Body.Close() })
		if read.Code != "" {
			if response.StatusCode != http.StatusBadRequest || codeOf(t, response) != read.Code {
				t.Errorf("%s: %d", read.Query, response.StatusCode)
			}
			continue
		}
		var header sampleWindow
		values := answer(t, response, &header)
		rows := fixture.Rows[min(read.First, len(fixture.Rows)):min(read.First+read.Count, len(fixture.Rows))]
		var want []float64
		for _, row := range rows {
			want = append(want, row[0])
		}
		for _, row := range rows {
			want = append(want, row[1])
		}
		if header.Rows != len(fixture.Rows) || header.State != "completed" || header.First != read.First || header.Count != read.Count || !slices.Equal(values, want) {
			t.Errorf("%s: %+v %v", read.Query, header, values)
		}
	}
}
