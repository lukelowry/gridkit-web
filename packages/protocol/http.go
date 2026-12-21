// Package protocol defines the public solver HTTP operations shared with the browser.
package protocol

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
)

//go:embed http.json
var document []byte

type Operation struct {
	Method, Path, Query, Media string
}

// timing is how long each side waits for the other.
type timing struct {
	HoldSeconds, PatienceSeconds int
}

type recordingLimits struct {
	PageBytes, MaxHeaderBytes, MaxRowBytes int
}

type routes struct {
	Manifest, Upload, Start, Page, Cancel, Log Operation
}

var (
	ManifestHeader string
	Timing         timing
	Routes         routes
	Recording      recordingLimits
	parameters     = make(map[string]*regexp.Regexp)
)

func init() {
	var spec struct {
		ManifestHeader, ManifestPattern string
		Timing                          timing
		Parameters                      map[string]string
		Operations                      routes
		Recording                       recordingLimits
	}
	decoder := json.NewDecoder(bytes.NewReader(document))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&spec); err != nil {
		panic(err)
	}
	ManifestHeader, Routes = spec.ManifestHeader, spec.Operations
	Timing = spec.Timing
	Recording = spec.Recording
	if Timing.HoldSeconds <= 0 || Timing.PatienceSeconds <= 0 {
		panic("invalid solver timing")
	}
	if Recording.MaxRowBytes <= 0 || Recording.MaxHeaderBytes <= 0 || Recording.PageBytes < Recording.MaxRowBytes {
		panic("invalid recording limits")
	}
	for key, pattern := range spec.Parameters {
		parameters[key] = regexp.MustCompile("^(" + pattern + ")$")
	}
}

func ValidFileName(name string) bool { return parameters["name"].MatchString(name) }

// Bind registers one exact method and path. Check the raw query and reject escaped
// aliases before allowing a handler to look up a run or consume a request body.
func (op Operation) Bind(mux *http.ServeMux, handle, invalid http.HandlerFunc) {
	if op.Method == "" {
		panic("missing solver HTTP method")
	}
	path := op.Path
	if path == "" {
		path = "{$}"
	}
	var keys []string
	for part := range strings.SplitSeq(op.Path, "/") {
		if strings.HasPrefix(part, "{") {
			keys = append(keys, strings.Trim(part, "{}"))
		}
	}
	mux.HandleFunc(op.Method+" /"+path, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != op.Method || r.URL.EscapedPath() != r.URL.Path || r.URL.ForceQuery {
			invalid(w, r)
			return
		}
		for _, key := range keys {
			if !parameters[key].MatchString(r.PathValue(key)) {
				invalid(w, r)
				return
			}
		}
		if op.Query != "" {
			value, ok := strings.CutPrefix(r.URL.RawQuery, op.Query+"=")
			if !ok || !parameters[op.Query].MatchString(value) {
				invalid(w, r)
				return
			}
			r.SetPathValue(op.Query, value)
		} else if r.URL.RawQuery != "" {
			invalid(w, r)
			return
		}
		handle(w, r)
	})
}
