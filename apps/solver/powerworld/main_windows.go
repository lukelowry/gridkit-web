package main

import (
	"context"
	"io"
	"log"
	"os"

	"workspace/packages/solver/server"
)

func serve() error {
	data, err := os.MkdirTemp("", "powerworld-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(data)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// When supervised, the launcher holds stdin open for the service lifetime.
	if info, err := os.Stdin.Stat(); err == nil && info.Mode()&os.ModeNamedPipe != 0 {
		go func() {
			io.Copy(io.Discard, os.Stdin)
			cancel()
		}()
	}
	return server.ServePython(ctx, "127.0.0.1:8090", data, "packages/solver/python/worker.py", "apps/solver/powerworld/python")
}

func main() {
	if err := serve(); err != nil {
		log.Fatal(err)
	}
}
