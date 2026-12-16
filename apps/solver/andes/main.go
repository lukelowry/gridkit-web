package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"os/exec"
	"sync"

	"workspace/packages/solver/server"
)

// Reuse the interpreter and generated model code, never the numerical system.
type interpreter struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out *bufio.Reader
}

func launch() (*interpreter, server.Server, error) {
	var app server.Server
	cmd := exec.Command("python", "/opt/andes/run.py")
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
	p.cmd.Process.Kill()
	p.cmd.Wait()
}

type engine struct {
	mu   sync.Mutex
	idle *interpreter
}

func (e *engine) prepare(ctx context.Context, study server.Study) (server.Run, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.idle == nil {
		p, _, err := launch()
		if err != nil {
			return nil, err
		}
		e.idle = p
	}
	p := e.idle
	stop := context.AfterFunc(ctx, func() { p.cmd.Process.Kill() })
	err := json.NewEncoder(p.in).Encode(study.Settings)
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
		return nil, server.ErrUnsupportedCase
	}

	// The server serializes preparation and activation. A discarded preparation
	// stays idle and is superseded by the next study without starting a run.
	return func(ctx context.Context, recording *os.File, logs io.Writer) error {
		e.mu.Lock()
		e.idle = nil
		e.mu.Unlock()
		stop := context.AfterFunc(ctx, func() { p.cmd.Process.Kill() })
		err := p.stream(recording, logs)
		e.mu.Lock()
		defer e.mu.Unlock()
		if stop() && err == nil && e.idle == nil {
			e.idle = p
		} else {
			p.close()
		}
		return err
	}, nil
}

func (p *interpreter) stream(recording, logs io.Writer) error {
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
			return nil
		}
		if size < 0 {
			io.CopyN(logs, p.out, -int64(size))
			return errors.New("ANDES could not complete this study")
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

func main() {
	const address = ":8080"
	server.CheckHealth(address)
	p, app, err := launch()
	if err != nil {
		log.Fatal(err)
	}
	engine := &engine{idle: p}
	app.Prepare = engine.prepare
	if err := app.ListenAndServe(address); err != nil {
		log.Fatal(err)
	}
	engine.mu.Lock()
	defer engine.mu.Unlock()
	if engine.idle != nil {
		engine.idle.close()
	}
}
