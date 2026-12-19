package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"testing"

	"github.com/lukelowry/gridkit-web/packages/protocol"
)

func TestPagesTransferEachRangeOnceInFileOrder(t *testing.T) {
	store := newTestStore(t, []string{"v", "a"})
	run := newRun("a0b264c0-f46b-4a95-848b-9819460d723a")
	run.store = store
	server := httptest.NewServer((&Server{runtime: &simulations{current: run}}).routes())
	defer server.Close()
	address := server.URL + "/runs/" + run.id
	first := []float64{0, 1.000000000000001, 3, 0.5, 4, 5}
	if err := store.append(first); err != nil {
		t.Fatal(err)
	}
	page, got := answer(t, address, 0)
	if !slices.Equal(page.Columns, store.columns) || page.Count != 2 || page.Rows != 2 || !slices.Equal(got, first) {
		t.Fatal(page, got)
	}
	second := []float64{0.5, 6, 7, 1, 8, 9}
	if err := store.append(second); err != nil {
		t.Fatal(err)
	}
	run.publish("completed", nil)
	page, got = answer(t, address, 2)
	if len(page.Columns) != 0 || page.First != 2 || page.Count != 2 || page.Rows != 4 || !slices.Equal(got, second) {
		t.Fatal(page, got)
	}
	page, got = answer(t, address, 4)
	if page.Count != 0 || len(got) != 0 || page.State != "completed" {
		t.Fatal(page, got)
	}
	for _, query := range []string{"", "from=-1", "from=5", "from=x", "from=1&from=2", "from=1&count=1", "from=9223372036854775807"} {
		var failure apiError
		getJSON(t, address+"?"+query, http.StatusBadRequest, &failure)
		if failure.Code != "invalid" {
			t.Fatal(query, failure)
		}
	}
}

func TestPageBoundsAndHeartbeat(t *testing.T) {
	run := newRun("a0b264c0-f46b-4a95-848b-9819460d723a")
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	page, err := run.page(ctx, 0)
	if err != nil || page.Count != 0 || page.State != "running" || page.Range != nil {
		t.Fatal(page, err)
	}
	run.store = newTestStore(t, []string{"v"})
	capacity := protocol.Recording.PageBytes / 16
	run.store.extent.Store(&extent{rows: capacity + 1})
	run.publish("completed", nil)
	page, err = run.page(t.Context(), 0)
	if err != nil || page.Count != capacity || page.Rows != capacity+1 || page.State != "completed" {
		t.Fatal(page, err)
	}
	page, err = run.page(t.Context(), capacity)
	if err != nil || page.Count != 1 || len(page.Columns) > 0 {
		t.Fatal(page, err)
	}
}

func TestRetirementWaitsForLastReader(t *testing.T) {
	run := newRun(t.TempDir())
	var err error
	run.store, err = newRowStore(run.dir, []string{"v"})
	if err != nil {
		t.Fatal(err)
	}
	rt := &simulations{current: run}
	for range 2 {
		if _, err := rt.acquire(run.id); err != nil {
			t.Fatal(err)
		}
	}
	rt.current = nil
	run.retire()
	run.release()
	if _, err := run.store.file.Stat(); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.acquire(run.id); err != errExpired {
		t.Fatal(err)
	}
	run.release()
	if _, err := os.Stat(run.dir); !os.IsNotExist(err) {
		t.Fatal("run retained", err)
	}
}
