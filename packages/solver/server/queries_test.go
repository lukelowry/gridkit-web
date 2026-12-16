package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

func TestRowsTransferEachRangeOnceInFileOrder(t *testing.T) {
	store := newTestStore(t, []string{"v", "a"})
	run := &simulation{id: "run", state: "running", store: store}
	server := httptest.NewServer((&service{runtime: &simulations{current: run}}).routes())
	defer server.Close()
	address := server.URL + "/runs/run/rows"
	first := []float64{0, 1.000000000000001, 3, 0.5, 4, 5}
	if err := store.append(first); err != nil {
		t.Fatal(err)
	}
	var columns []string
	got := answer(t, address+"?from=0&count=2", &columns)
	if !slices.Equal(columns, store.columns) || !slices.Equal(got, first) {
		t.Fatal(columns, got)
	}
	second := []float64{0.5, 6, 7, 1, 8, 9}
	if err := store.append(second); err != nil {
		t.Fatal(err)
	}
	response, err := http.Get(address + "?from=2&count=2")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || !slices.Equal(body, raw(second)) {
		t.Fatal(err, body)
	}
	for _, query := range []string{"", "from=-1&count=2", "from=2&count=0", "from=4&count=1", "from=1&count=9223372036854775807"} {
		var failure apiError
		getJSON(t, address+"?"+query, http.StatusBadRequest, &failure)
		if failure.Code != "invalid" {
			t.Fatal(query, failure)
		}
	}
}
