package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	jitter "math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"workspace/packages/solver/protocol"

	"github.com/coder/websocket"
)

func originOf(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
		return nil, errors.New("expected a GridKit Web origin")
	}
	local := u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback()
	if u.Scheme != "https" && !(local && u.Scheme == "http") {
		return nil, errors.New("GridKit Web requires HTTPS outside loopback")
	}
	u.Path = ""
	return u, nil
}

var client = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var errClosed = errors.New("terminal closed")

type session struct {
	solver   http.Handler
	input    <-chan string
	out      io.Writer
	approved bool
}

// connect never listens on a port. A new CLI invocation always gets a private solver URL and a separate host credential.
func connect(ctx context.Context, origin *url.URL, solver http.Handler, in io.Reader, out io.Writer) error {
	input := make(chan string)
	go func() {
		scanner := bufio.NewScanner(in)
		for scanner.Scan() {
			select {
			case input <- strings.TrimSpace(scanner.Text()):
			case <-ctx.Done():
				return
			}
		}
		close(input)
	}()
	var secret [32]byte
	rand.Read(secret[:])
	key := hex.EncodeToString(secret[:])
	var id [16]byte
	rand.Read(id[:])
	path := "/api/connect/" + hex.EncodeToString(id[:]) + "/"
	endpoint := origin.JoinPath(path, "host")
	session := session{solver: solver, input: input, out: out}
	const window = 30 * time.Second
	const initial = 250 * time.Millisecond
	until, backoff := time.Now().Add(window), initial
	connected := false
	for {
		dial, cancel := context.WithTimeout(ctx, min(time.Until(until), 10*time.Second))
		socket, res, err := websocket.Dial(dial, endpoint.String(), &websocket.DialOptions{
			HTTPHeader: http.Header{"Authorization": {"Bearer " + key}},
			HTTPClient: client,
		})
		cancel()
		if err == nil {
			if !connected {
				defer revoke(endpoint.String(), key)
				fmt.Fprintf(out, "%s%s\n\n"+
					"In GridKit Web, open a case and choose Case > Solvers > Add solver.\n"+
					"Paste this private URL into Solver URL and click Add solver.\n"+
					"Return here to approve your browser. Press Ctrl+C to disconnect.\n", origin, path)
			} else {
				fmt.Fprintln(out, "Reconnected.")
			}
			connected = true
			err = session.serve(ctx, socket)
			until, backoff = time.Now().Add(window), initial
			if ctx.Err() != nil || errors.Is(err, errClosed) {
				return nil
			}
			if websocket.CloseStatus(err) == 4001 {
				return errors.New("session expired, start gconnect again")
			}
			fmt.Fprintln(out, "Connection interrupted. Reconnecting...")
		} else if ctx.Err() != nil {
			return nil
		} else if res != nil && res.StatusCode < 500 && res.StatusCode != http.StatusTooManyRequests {
			return fmt.Errorf("connecting to %s: %w", origin, err)
		}
		delay := backoff/2 + jitter.N(backoff/2)
		if delay >= time.Until(until) {
			return fmt.Errorf("connecting to %s: %w", origin, err)
		}
		backoff = min(2*backoff, 4*time.Second)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(delay):
		}
	}
}

func revoke(endpoint, key string) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodDelete, endpoint, nil)
	if err != nil {
		return
	}
	request.Header.Set("Authorization", "Bearer "+key)
	if res, err := client.Do(request); err == nil {
		res.Body.Close()
	}
}

type message struct {
	Op, Method, Path, Manifest string
	Approval                   bool
	ID                         uint32
}

func (s *session) serve(parent context.Context, socket *websocket.Conn) error {
	ctx, cancel := context.WithCancel(parent)
	var tasks sync.WaitGroup
	defer func() { cancel(); socket.CloseNow(); tasks.Wait() }()
	socket.SetReadLimit(int64(protocol.Relay.FrameBytes) + 4)
	pending := make(map[uint32]*exchange)
	var opening *exchange
	var deadline <-chan time.Time
	// The reader is independent of both console input and slow requests.
	type packet struct {
		kind websocket.MessageType
		data []byte
		err  error
	}
	frames := make(chan packet)
	go func() {
		for {
			kind, data, err := socket.Read(ctx)
			select {
			case frames <- packet{kind, data, err}:
			case <-ctx.Done():
				return
			}
			if err != nil {
				return
			}
		}
	}()
	go func() {
		timer := time.NewTicker(15 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
			}
			wait, stop := context.WithTimeout(ctx, 8*time.Second)
			err := socket.Ping(wait)
			stop()
			if err != nil {
				socket.CloseNow()
				return
			}
		}
	}()
	// Allow a few finished handlers to drain after the relay closes their transfers.
	limit := protocol.Relay.MaxTransfers + 4
	finished := make(chan uint32, limit)
	dispatch := func(job *exchange, m message) {
		tasks.Go(func() {
			job.serve(s.solver, m)
			select {
			case finished <- m.ID:
			case <-ctx.Done():
			}
		})
	}
	// Approval belongs to one outstanding GET. No terminal input is saved for
	// the next browser, and an aborted request cannot later open the engine.
	decline := func(reason string) {
		job := opening
		opening, deadline = nil, nil
		delete(pending, job.id)
		job.WriteHeader(http.StatusForbidden)
		json.NewEncoder(job).Encode(map[string]string{"code": "forbidden", "message": reason})
		job.signal("end")
		job.stop()
	}
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case id := <-finished:
			delete(pending, id)
		case line, ok := <-s.input:
			if !ok {
				return errClosed
			}
			if opening == nil || opening.ctx.Err() != nil {
				fmt.Fprintln(s.out, "No browser is waiting for approval.")
				continue
			}
			switch strings.ToLower(line) {
			case "y", "yes":
			case "", "n", "no":
				decline("Access declined at the solver terminal.")
				fmt.Fprintln(s.out, "Access declined.")
				continue
			default:
				fmt.Fprintln(s.out, "Enter y or yes to approve, or press Enter to decline.")
				continue
			}
			job := opening
			opening, deadline = nil, nil
			s.approved = true
			fmt.Fprintln(s.out, "Browser approved.")
			manifest := protocol.Routes.Manifest
			dispatch(job, message{ID: job.id, Method: manifest.Method, Path: manifest.Path})
		case <-deadline:
			decline("Approval timed out. Add the solver again.")
			fmt.Fprintln(s.out, "Approval timed out.")
		case frame := <-frames:
			if frame.err != nil {
				return frame.err
			}
			if frame.kind == websocket.MessageBinary {
				if len(frame.data) < 5 {
					return errors.New("empty upload frame")
				}
				if value, ok := pending[frameID(frame.data)]; ok {
					if !value.accept(frame.data[4:]) {
						return errors.New("upload exceeded its window")
					}
				}
				continue
			}
			var m message
			if err := json.Unmarshal(frame.data, &m); err != nil {
				return err
			}
			switch m.Op {
			case "request":
				if (!s.approved && !m.Approval) || len(pending) >= limit || m.ID == 0 {
					return errors.New("unexpected solver request")
				}
				job := newExchange(ctx, socket, m.ID)
				if pending[m.ID] != nil {
					job.stop()
					return errors.New("duplicate request")
				}
				pending[m.ID] = job
				if m.Approval {
					manifest := protocol.Routes.Manifest
					if m.Method != manifest.Method || m.Path != manifest.Path || opening != nil {
						job.stop()
						return errors.New("invalid manifest request")
					}
					opening = job
					deadline = time.After(90 * time.Second)
					fmt.Fprintln(s.out, "Allow this browser to submit studies and read results? Type y or yes to approve, or press Enter to decline.")
				} else {
					dispatch(job, m)
				}
			case "end", "credit", "abort":
				if value, ok := pending[m.ID]; ok {
					if m.Op == "abort" && value == opening {
						opening, deadline = nil, nil
						delete(pending, m.ID)
						fmt.Fprintln(s.out, "Browser disconnected.")
					}
					if !value.control(m.Op) {
						return errors.New("invalid flow control")
					}
				}
			default:
				return errors.New("invalid relay message")
			}
		}
	}
}
