package main

import (
	"context"
	"encoding/json"
	"log"
	"os"

	"workspace/packages/solver/server"
)

func main() {
	const address = ":8080"
	server.CheckHealth(address)
	format := server.Format{States: true, Partitions: true, Events: []string{"fault_on", "fault_off", "in_service", "out_of_service"}}
	app := server.Server{Prepare: prepare}
	readJSON("versions.json", &app.Engine)
	readJSON("component-manifest.json", &format.Models)
	app.Formats = map[string]server.Format{"gridkit": format}
	if err := app.ListenAndServe(context.Background(), address, "/data"); err != nil {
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
