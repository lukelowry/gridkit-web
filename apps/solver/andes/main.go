package main

import (
	"context"
	"log"

	"workspace/packages/solver/server"
)

var version string

func main() {
	app := server.Server{Engine: map[string]string{"ANDES": version}, Prepare: prepare}
	for _, device := range devices {
		app.Models = append(app.Models, device.Model)
	}
	if err := app.ListenAndServe(":8080"); err != nil {
		log.Fatal(err)
	}
}

func prepare(ctx context.Context, study server.Study) (server.Run, error) {
	var reader AndesCaseReader
	job, err := reader.Read(ctx, study.Settings)
	if err != nil {
		return nil, err
	}
	path, err := study.Write("study.json", job)
	if err != nil {
		return nil, err
	}
	return server.Process(study.Directory, "python", "/opt/andes/run.py", path), nil
}
