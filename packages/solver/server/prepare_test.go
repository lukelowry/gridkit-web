package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrepareReservesInputsWithoutReplacingRecording(t *testing.T) {
	app := testApp
	app.Preparation = true
	var selected, state string
	app.Prepare = func(_ context.Context, study Study) (Run, error) {
		if study.PrepareOnly {
			selected = filepath.Base(study.Settings["system_model_file"].(string))
			if path, ok := study.Settings["state_file"].(string); ok {
				state = filepath.Base(path)
			}
			if study.Directory != "" {
				t.Fatal("preparation created a run")
			}
			return nil, nil
		}
		return func(_ context.Context, rows *os.File, _ io.Writer, _ *Stats) error {
			if _, err := io.WriteString(rows, "t,x\n"); err != nil {
				return err
			}
			_, err := rows.Write(raw([]float64{0, 1}))
			return err
		}, nil
	}
	svc, err := newServer(t.TempDir(), app)
	if err != nil {
		t.Fatal(err)
	}
	defer svc.runtime.shutdown()
	api := svc.routes()
	send := func(path, body string, code int) {
		t.Helper()
		r := httptest.NewRequest("PUT", path, strings.NewReader(body))
		r.Header.Set("Solver-Manifest", svc.manifest)
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		if w.Code != code {
			t.Fatal(path, w.Code, w.Body.String())
		}
	}
	const model = `{"system_model_file":"a.case.json"}`
	const point = `{"system_model_file":"a.case.json","state_file":"a.state.json","tmax":1}`
	send("/prepare", "{}", http.StatusBadRequest)
	send("/prepare", model, http.StatusConflict)
	send("/files/a.case.json", aModel, http.StatusNoContent)
	send("/prepare", model, http.StatusNoContent)
	if selected != "a.case.json" || svc.runtime.current != nil {
		t.Fatal("wrong case or premature run")
	}
	send("/prepare", point, http.StatusConflict)
	send("/files/a.state.json", "{}", http.StatusNoContent)
	send("/prepare", point, http.StatusNoContent)
	if state != "a.state.json" || selected != "a.case.json" || svc.runtime.current != nil {
		t.Fatal("preparation lost its model or started a run")
	}
	send("/runs/b6e48257-ec96-4d9b-9628-562c150e0d0a", aSolver, http.StatusCreated)
	previous := svc.runtime.current
	<-previous.done
	send("/files/b.case.json", aModel, http.StatusNoContent)
	send("/prepare", `{"system_model_file":"b.case.json"}`, http.StatusNoContent)
	if _, err := previous.store.file.Stat(); selected != "b.case.json" || svc.runtime.current != previous || err != nil {
		t.Fatal("loading a different case retired the recording")
	}
}
