package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func TestOriginAndFraming(t *testing.T) {
	for _, raw := range []string{"file:///tmp", "http://example.org", "https://user:pass@example.org", "https://site.example/path", "https://site.example/?u=a"} {
		if _, err := originOf(raw); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
	for _, raw := range []string{"https://app.gridkit.us/", "http://localhost:8787", "http://[::1]:8787"} {
		if _, err := originOf(raw); err != nil {
			t.Error(err)
		}
	}
	data, err := os.ReadFile("../../packages/solver/test/contract.json")
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		FrameBytes, Window int
	}
	if err = json.Unmarshal(data, &spec); err != nil {
		t.Fatal(err)
	}
	if spec.FrameBytes != chunk || spec.Window != window {
		t.Fatal("relay framing differs")
	}
}

type notices chan string

func (n notices) Write(data []byte) (int, error) { n <- string(data); return len(data), nil }

type peer struct {
	t      *testing.T
	socket *websocket.Conn
	ctx    context.Context
}

func (p peer) send(msg map[string]any) {
	p.t.Helper()
	if err := wsjson.Write(p.ctx, p.socket, msg); err != nil {
		p.t.Fatal(err)
	}
}
func (p peer) read() (websocket.MessageType, []byte) {
	p.t.Helper()
	kind, data, err := p.socket.Read(p.ctx)
	if err != nil {
		p.t.Fatal(err)
	}
	return kind, data
}
func (p peer) control(op string, id uint32) {
	p.t.Helper()
	_, data := p.read()
	var m message
	if err := json.Unmarshal(data, &m); err != nil || m.Op != op || m.ID != id {
		p.t.Fatalf("wanted %s/%d, got %s", op, id, data)
	}
}

func TestRegistrationRetriesTransientErrorsOnly(t *testing.T) {
	var attempts atomic.Int32
	relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusForbidden)
	}))
	origin, _ := originOf(relay.URL)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	err := connect(ctx, origin, http.NotFoundHandler(), strings.NewReader(""), io.Discard)
	relay.Close()
	if err == nil || attempts.Load() != 2 {
		t.Fatalf("expected one retry followed by rejection, got %d attempts and %v", attempts.Load(), err)
	}
}

func TestConnect(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Second)
	defer cancel()
	type registration struct {
		conn      *websocket.Conn
		path, key string
	}
	events := make(chan registration, 3)
	relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		event := registration{path: r.URL.Path, key: r.Header.Get("Authorization")}
		if r.Method == http.MethodDelete {
			events <- event
			w.WriteHeader(204)
			return
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		c.SetReadLimit(chunk + 4)
		event.conn = c
		events <- event
	}))
	defer relay.Close()
	call := func() registration {
		t.Helper()
		select {
		case event := <-events:
			return event
		case <-ctx.Done():
			t.Fatal("host did not connect")
			return registration{}
		}
	}
	origin, _ := originOf(relay.URL)
	terminal, keys := io.Pipe()
	output := make(chan string, 16)
	defer keys.Close()
	defer terminal.Close()
	payload := bytes.Repeat([]byte("0123456789abcdef"), 65536)
	waiting, stopped := make(chan struct{}), make(chan struct{})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/":
			w.WriteHeader(http.StatusOK)
		case "/files/test.case.json":
			data, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(data, payload) {
				t.Error("wrong file bytes", err)
			}
			w.WriteHeader(204)
		case "/runs/a0b264c0-f46b-4a95-848b-9819460d723a":
			if r.URL.Query().Get("from") != "42" {
				t.Error("lost row cursor")
			}
			w.Write(payload)
		case "/runs/a0b264c0-f46b-4a95-848b-9819460d723a/log":
			close(waiting)
			<-r.Context().Done()
			close(stopped)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	})
	done := make(chan error, 1)
	go func() { done <- connect(ctx, origin, handler, terminal, notices(output)) }()
	first := call()
	p := peer{t, first.conn, ctx}
	defer p.socket.CloseNow()
	if !strings.HasPrefix(first.key, "Bearer ") || !strings.HasSuffix(first.path, "/host") {
		t.Fatal("host registration missing")
	}
	select {
	case text := <-output:
		want := relay.URL + strings.TrimSuffix(first.path, "host")
		line, rest, _ := strings.Cut(text, "\n")
		if line != want || strings.Contains(rest, relay.URL) || strings.Contains(text, strings.TrimPrefix(first.key, "Bearer ")) {
			t.Fatal("expected only the direct solver URL and no host credential")
		}
		if !regexp.MustCompile("^/api/connect/[0-9a-f]{32}/host$").MatchString(first.path) {
			t.Fatal("invalid host registration path")
		}
	case <-ctx.Done():
		t.Fatal("solver URL missing")
	}
	ask := func(id uint32) {
		p.send(map[string]any{"op": "request", "method": "GET", "path": "", "approval": true, "id": id})
		p.send(map[string]any{"op": "end", "id": id})
		for {
			select {
			case line := <-output:
				if strings.Contains(line, "Type y or yes") {
					return
				}
			case <-ctx.Done():
				t.Fatal("approval not requested")
			}
		}
	}
	ask(40)
	p.send(map[string]any{"op": "abort", "id": 40})
	ask(41)
	if _, err := io.WriteString(keys, "no\n"); err != nil {
		t.Fatal(err)
	}
	p.control("headers", 41)
	kind, data := p.read()
	if kind != websocket.MessageBinary || !bytes.Contains(data, []byte("declined")) {
		t.Fatal("approval not declined")
	}
	p.control("end", 41)
	ask(42)
	if _, err := io.WriteString(keys, "maybe\n"); err != nil {
		t.Fatal(err)
	}
	select {
	case line := <-output:
		if !strings.Contains(line, "Enter y or yes") {
			t.Fatal("expected a correction without declining the request")
		}
	case <-ctx.Done():
		t.Fatal("approval correction missing")
	}
	if _, err := io.WriteString(keys, " Y \n"); err != nil {
		t.Fatal(err)
	}
	p.control("headers", 42)
	p.control("end", 42)
	p.send(map[string]any{"op": "request", "id": 1, "method": "PUT", "path": "files/test.case.json"})
	for offset := 0; offset < len(payload); offset += chunk {
		frame := binary.BigEndian.AppendUint32(nil, 1)
		frame = append(frame, payload[offset:offset+chunk]...)
		if err := p.socket.Write(ctx, websocket.MessageBinary, frame); err != nil {
			t.Fatal(err)
		}
		p.control("credit", 1)
	}
	p.send(map[string]any{"op": "end", "id": 1})
	p.control("headers", 1)
	p.control("end", 1)

	// One stalled query must not prevent a second request or its cancellation.
	p.send(map[string]any{"op": "request", "id": 2, "method": "GET", "path": "runs/a0b264c0-f46b-4a95-848b-9819460d723a/log"})
	select {
	case <-waiting:
	case <-ctx.Done():
		t.Fatal("request never arrived")
	}
	p.send(map[string]any{"op": "abort", "id": 2})
	select {
	case <-stopped:
	case <-ctx.Done():
		t.Fatal("request not cancelled")
	}
	p.socket.CloseNow()
	next := call()
	if next.key != first.key || next.path != first.path {
		t.Fatal("reconnect lost the session")
	}
	p.socket = next.conn
	defer p.socket.CloseNow()
	p.send(map[string]any{"op": "request", "id": 3, "method": "GET", "path": "runs/a0b264c0-f46b-4a95-848b-9819460d723a?from=42"})
	p.control("headers", 3)
	var result bytes.Buffer
	for result.Len() < len(payload) {
		kind, data := p.read()
		if kind != websocket.MessageBinary || frameID(data) != 3 {
			t.Fatal("missing data frame")
		}
		result.Write(data[4:])
		p.send(map[string]any{"op": "credit", "id": 3})
	}
	p.control("end", 3)
	if !bytes.Equal(result.Bytes(), payload) {
		t.Fatal("wrong results")
	}
	keys.Close()
	last := call()
	if last.conn != nil || last.path != first.path || last.key != first.key {
		t.Fatal("session not revoked")
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}
