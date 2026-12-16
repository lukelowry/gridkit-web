package server

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"sync"
	"time"
)

// Reuse the interpreter and generated model code, never the numerical system.
type interpreter struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out *bufio.Reader
}

func (e *engine) launch() (*interpreter, Server, error) {
	var app Server
	cmd := exec.Command("python", "-B", "-u", "-X", "utf8", e.script, e.app)
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, app, err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, app, err
	}
	if err = cmd.Start(); err != nil {
		return nil, app, err
	}
	p := &interpreter{cmd, in, bufio.NewReader(out)}
	line, err := p.out.ReadBytes('\n')
	if err == nil {
		err = json.Unmarshal(line, &app)
	}
	if err != nil {
		p.close()
		return nil, app, err
	}
	return p, app, nil
}

func (p *interpreter) close() {
	p.in.Close()
	kill := time.AfterFunc(5*time.Second, func() { p.cmd.Process.Kill() })
	p.cmd.Wait()
	kill.Stop()
}

type engine struct {
	script, app string
	info        Server
	active      bool
	mu          sync.Mutex
	idle        *interpreter
}

func (e *engine) prepare(ctx context.Context, study Study) (Run, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.active {
		return nil, errBusy
	}
	if e.idle == nil {
		p, info, err := e.launch()
		if err != nil {
			return nil, err
		}
		if !reflect.DeepEqual(info, e.info) {
			p.close()
			return nil, errors.New("solver metadata changed, restart the service")
		}
		e.idle = p
	}
	p := e.idle
	stop := context.AfterFunc(ctx, p.cancel)
	err := json.NewEncoder(p.in).Encode(struct {
		Settings    map[string]any `json:"settings"`
		PrepareOnly bool           `json:"prepareOnly"`
	}{study.Settings, study.PrepareOnly})
	var answer string
	if err == nil {
		answer, err = p.out.ReadString('\n')
	}
	if !stop() || err != nil {
		p.close()
		e.idle = nil
		if err == nil {
			err = ctx.Err()
		}
		return nil, err
	}
	if answer != "ready\n" {
		var message string
		if json.Unmarshal([]byte(answer), &message) == nil && message != "" {
			return nil, failure("unsupported_case", message, http.StatusUnprocessableEntity)
		}
		e.idle = nil
		p.close()
		return nil, errors.New("the solver could not prepare this study")
	}

	if study.PrepareOnly {
		return nil, nil
	}

	// The server serializes preparation and activation. A discarded preparation
	// stays idle and is superseded by the next study without starting a run.
	return func(ctx context.Context, recording *os.File, logs io.Writer, stats *Stats) error {
		e.mu.Lock()
		e.idle = nil
		e.active = true
		e.mu.Unlock()
		stop := context.AfterFunc(ctx, p.cancel)
		err := p.stream(recording, logs, stats)
		e.mu.Lock()
		defer e.mu.Unlock()
		e.active = false
		if _, reported := err.(studyError); stop() && (err == nil || reported) {
			e.idle = p
		} else {
			p.close()
		}
		return err
	}, nil
}

// A complete failure frame ends a study and leaves the interpreter ready for another.
type studyError string

func (e studyError) Error() string { return string(e) }

func (p *interpreter) stream(recording, logs io.Writer, stats *Stats) error {
	if _, err := io.WriteString(p.in, "\n"); err != nil {
		return err
	}
	var frame [4]byte
	buf := make([]byte, 64<<10)
	for {
		if _, err := io.ReadFull(p.out, frame[:]); err != nil {
			return err
		}
		size := int32(binary.LittleEndian.Uint32(frame[:]))
		if size == 0 {
			line, err := p.out.ReadBytes('\n')
			if err != nil {
				return err
			}
			return json.Unmarshal(line, stats)
		}
		if size < 0 {
			if size < -int32(len(buf)) {
				return errors.New("invalid solver error frame")
			}
			message := buf[:-size]
			if _, err := io.ReadFull(p.out, message); err != nil {
				return err
			}
			logs.Write(message)
			return studyError(message)
		}
		for size > 0 {
			part := buf[:min(int(size), len(buf))]
			if _, err := io.ReadFull(p.out, part); err != nil {
				return err
			}
			if _, err := recording.Write(part); err != nil {
				return err
			}
			size -= int32(len(part))
		}
	}
}

// EOF ends the session between requests. A blocked native solve cannot read stdin.
func (p *interpreter) cancel() {
	p.in.Close()
	time.AfterFunc(3*time.Second, func() { p.cmd.Process.Kill() })
}

// ServePython hosts one interpreter and publishes the capabilities it reports.
func ServePython(ctx context.Context, address, data, script, app string) error {
	e := &engine{script: script, app: app}
	p, info, err := e.launch()
	if err != nil {
		return err
	}
	e.idle, e.info = p, info
	defer func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		if e.idle != nil {
			e.idle.close()
		}
	}()
	info.Prepare = e.prepare
	return info.ListenAndServe(ctx, address, data)
}
