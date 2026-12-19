package main

import (
	"context"
	"encoding/json"
	"flag"
	"io"
	"net/http"
	"net/http/cookiejar"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/lukelowry/gridkit-web/packages/protocol"
)

var live = flag.Bool("live", false, "exercise a deployed Connect relay")
var site = flag.String("site", defaultSite().String(), "relay origin for the live check")

// TestLiveRelay exercises the actual CLI transport without opening an engine or
// passing any files to the relay. Never log the private URL or its credentials.
func TestLiveRelay(t *testing.T) {
	if !*live {
		t.Skip("run pnpm verify:relay to check a live relay")
	}
	origin, err := originOf(*site)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	terminal, keys := io.Pipe()
	defer terminal.Close()
	defer keys.Close()
	output := make(notices, 16)
	done := make(chan error, 1)
	digest := strings.Repeat("a", 64)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Solver-Manifest", digest)
		io.WriteString(w, "{}")
	})
	go func() { done <- connect(ctx, origin, handler, terminal, output) }()

	var solverURL string
	select {
	case line := <-output:
		solverURL, _, _ = strings.Cut(line, "\n")
		if !regexp.MustCompile("^" + regexp.QuoteMeta(origin.String()) + "/api/connect/[a-f0-9]{32}/$").MatchString(solverURL) {
			t.Fatal("expected a direct solver URL")
		}
	case err := <-done:
		t.Fatal("could not register a host:", err)
	case <-ctx.Done():
		t.Fatal("registration timed out")
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	browser := &http.Client{Jar: jar, CheckRedirect: client.CheckRedirect}
	// The code the relay gives this browser, as its page would show it and send it back.
	var code string
	read := func(want int) {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, solverURL, nil)
		if err != nil {
			t.Fatal("invalid solver URL")
		}
		req.Header.Set("Origin", origin.String())
		if code != "" {
			req.Header.Set(protocol.ApprovalHeader, code)
		}
		res, err := browser.Do(req)
		if err != nil {
			t.Fatal("relay did not answer the browser")
		}
		defer res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("expected HTTP %d, got %d", want, res.StatusCode)
		}
		if want == http.StatusAccepted {
			if code = res.Header.Get(protocol.ApprovalHeader); !protocol.ValidApproval(code) {
				t.Fatal("the relay gave the browser no approval code")
			}
		}
		if want == http.StatusNotFound {
			var failure struct{ Code string }
			if json.NewDecoder(res.Body).Decode(&failure) != nil || failure.Code != "session_ended" {
				t.Fatal("the relay did not report an ended solver session")
			}
		}
		if want == http.StatusOK {
			body, err := io.ReadAll(io.LimitReader(res.Body, 3))
			if err != nil || string(body) != "{}" || res.Header.Get("Solver-Manifest") != digest {
				t.Fatal("manifest did not reach the approved browser")
			}
		}
	}
	read(http.StatusAccepted)
	go func() {
		for _, answer := range []string{"\n", "yes\n"} {
		wait:
			for {
				select {
				case line := <-output:
					if strings.TrimSpace(line) == approvalPrompt(code) {
						io.WriteString(keys, answer)
						break wait
					}
				case <-ctx.Done():
					return
				}
			}
		}
	}()
	read(http.StatusForbidden)
	read(http.StatusOK)
	read(http.StatusOK)
	browser.Jar = nil
	read(http.StatusForbidden)
	keys.Close()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("host did not disconnect")
	}
	read(http.StatusNotFound)
}
