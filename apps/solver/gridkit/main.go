package main

import (
	"context"
	"encoding/json"
	"log"
	"os"

	"workspace/packages/solver/server"
)

func main() {
	app := server.Server{Prepare: prepare}
	readJSON("versions.json", &app.Engine)
	readJSON("component-manifest.json", &app.Models)
	if err := app.ListenAndServe(":8080"); err != nil {
		log.Fatal(err)
	}
}

func readJSON(name string, target any) {
	data, err := os.ReadFile("/opt/gridkit/share/gridkit/" + name)
	if err != nil {
		log.Fatal(err)
	}
	if err := json.Unmarshal(data, target); err != nil {
		log.Fatalf("%s: %v", name, err)
	}
}

func prepare(_ context.Context, study server.Study) (server.Run, error) {
	study.Settings["output_format"] = "binary"
	study.Settings["output_file"] = "/proc/self/fd/3"
	path, err := study.Write("solver.json", study.Settings)
	if err != nil {
		return nil, err
	}
	return server.Process(study.Directory, "DynamicSimulation", path), nil
}
