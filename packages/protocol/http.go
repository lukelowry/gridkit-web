// Package protocol defines the public solver HTTP operations shared with the browser and relay.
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

type relayLimits struct {
	FrameBytes, Window, MaxTransfers, TimeoutSeconds, ApprovalSeconds int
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
	Inputs         map[string]string
	ManifestHeader string
	ApprovalHeader string
	Timing         timing
	Routes         routes
	Relay          relayLimits
	Recording      recordingLimits
	parameters     = make(map[string]*regexp.Regexp)
	approval       *regexp.Regexp
)

func init() {
	var spec struct {
		ManifestHeader, ManifestPattern string
		ApprovalHeader, ApprovalPattern string
		Timing                          timing
		Inputs, Parameters              map[string]string
		Operations                      routes
		Relay                           relayLimits
		Recording                       recordingLimits
	}
	decoder := json.NewDecoder(bytes.NewReader(document))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&spec); err != nil {
		panic(err)
	}
	ManifestHeader, Routes, Relay = spec.ManifestHeader, spec.Operations, spec.Relay
	Inputs, Recording = spec.Inputs, spec.Recording
	ApprovalHeader, Timing = spec.ApprovalHeader, spec.Timing
	approval = regexp.MustCompile("^(" + spec.ApprovalPattern + ")$")
	if Timing.HoldSeconds <= 0 || Timing.PatienceSeconds <= 0 || Relay.ApprovalSeconds <= 0 {
		panic("invalid solver timing")
	}
	if Recording.MaxRowBytes <= 0 || Recording.MaxHeaderBytes <= 0 || Recording.PageBytes < Recording.MaxRowBytes {
		panic("invalid recording limits")
	}
	if Relay.FrameBytes <= 0 || Relay.Window <= 0 || Relay.MaxTransfers <= 0 || Relay.TimeoutSeconds <= 0 {
		panic("invalid solver relay limits")
	}
	for key, pattern := range spec.Parameters {
		parameters[key] = regexp.MustCompile("^(" + pattern + ")$")
	}
}

func ValidFileName(name string) bool { return parameters["name"].MatchString(name) }

// ValidApproval reports whether `code` is what a relay may ask an operator to compare.
func ValidApproval(code string) bool { return approval.MatchString(code) }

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
