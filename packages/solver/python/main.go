package main

import (
	"context"
	"log"

	"workspace/packages/solver/server"
)

func main() {
	const address = ":8080"
	server.CheckHealth(address)
	if err := server.ServePython(context.Background(), address, "/data", "/opt/solver/worker.py", "/opt/solver/app"); err != nil {
		log.Fatal(err)
	}
}
