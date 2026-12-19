package main

import (
	"context"
	"encoding/binary"
	"io"
	"net/http"
	"time"

	"workspace/packages/solver/protocol"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// Each request has its own bounded window in both directions. A blocked read
// never occupies the socket reader, so cancellation can overtake result data.
const (
	chunk  = 64 << 10
	window = 8
	// The relay allows 12 transfers. A few finished handlers can still be draining.
	limit = 16
)

func frameID(data []byte) uint32 { return binary.BigEndian.Uint32(data) }

type exchange struct {
	link    context.Context
	ctx     context.Context
	stop    context.CancelFunc
	conn    *websocket.Conn
	id      uint32
	headers http.Header
	sent    bool
	upload  chan []byte
	ended   bool
	part    []byte
	eof     bool
	credits chan struct{}
}

func newExchange(ctx context.Context, c *websocket.Conn, id uint32) *exchange {
	request, cancel := context.WithTimeout(ctx, 5*time.Minute)
	e := &exchange{link: ctx, ctx: request, stop: cancel, conn: c, id: id, headers: make(http.Header), upload: make(chan []byte, window+1), credits: make(chan struct{}, window)}
	for range window {
		e.credits <- struct{}{}
	}
	return e
}

func (e *exchange) accept(data []byte) bool {
	if e.ended {
		return false
	}
	select {
	case e.upload <- data:
		return true
	default:
		return false
	}
}

func (e *exchange) control(op string) bool {
	switch op {
	case "end":
		if !e.accept(nil) {
			return false
		}
		e.ended = true
	case "credit":
		select {
		case e.credits <- struct{}{}:
		default:
			return false
		}
	case "abort":
		e.stop()
	}
	return true
}

func (e *exchange) Read(p []byte) (int, error) {
	if e.eof {
		return 0, io.EOF
	}
	if len(e.part) == 0 {
		select {
		case <-e.ctx.Done():
			return 0, e.ctx.Err()
		case e.part = <-e.upload:
		}
		if e.part == nil {
			e.eof = true
			return 0, io.EOF
		}
		if err := e.signal("credit"); err != nil {
			return 0, err
		}
	}
	n := copy(p, e.part)
	e.part = e.part[n:]
	return n, nil
}

func (e *exchange) signal(op string) error {
	if err := e.ctx.Err(); err != nil {
		return err
	}
	return wsjson.Write(e.link, e.conn, map[string]any{"op": op, "id": e.id})
}

func (e *exchange) Header() http.Header { return e.headers }
func (e *exchange) WriteHeader(status int) {
	if e.sent || e.ctx.Err() != nil {
		return
	}
	e.sent = true
	err := wsjson.Write(e.link, e.conn, map[string]any{"op": "headers", "id": e.id, "status": status, "manifest": e.headers.Get(protocol.ManifestHeader)})
	if err != nil {
		e.stop()
	}
}

func (e *exchange) Write(p []byte) (int, error) {
	e.WriteHeader(200)
	written := 0
	for len(p) > 0 {
		select {
		case <-e.ctx.Done():
			return written, e.ctx.Err()
		case <-e.credits:
		}
		n := min(chunk, len(p))
		data := make([]byte, 4+n)
		binary.BigEndian.PutUint32(data, e.id)
		copy(data[4:], p[:n])
		if err := e.conn.Write(e.link, websocket.MessageBinary, data); err != nil {
			return written, err
		}
		written += n
		p = p[n:]
	}
	return written, nil
}

func (e *exchange) serve(handler http.Handler, m message) {
	defer e.stop()
	defer func() {
		if cause := recover(); cause != nil {
			if cause != http.ErrAbortHandler {
				panic(cause)
			}
			e.signal("abort")
		}
	}()
	// Dispatch only to the solver's own mux. No proxy, filesystem or outbound HTTP client.
	req, err := http.NewRequestWithContext(e.ctx, m.Method, "http://solver/"+m.Path, e)
	if err != nil {
		e.signal("abort")
		return
	}
	req.Header.Set(protocol.ManifestHeader, m.Manifest)
	handler.ServeHTTP(e, req)
	e.WriteHeader(http.StatusOK)
	e.signal("end")
}
