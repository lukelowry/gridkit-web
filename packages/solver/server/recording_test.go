package server

import (
	"math"
	"testing"
)

func newTestStore(t *testing.T, columns []string) *rowStore {
	t.Helper()
	store, err := newRowStore(t.TempDir(), columns)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.file.Close() })
	return store
}

func TestRefusesUnorderedOrInvalidTimes(t *testing.T) {
	store := newTestStore(t, []string{"a"})
	if err := store.append([]float64{1, 0, 2, 0}); err != nil {
		t.Fatal(err)
	}
	for _, rows := range [][]float64{{1.5, 0}, {math.NaN(), 0}, {math.Inf(1), 0}} {
		if err := store.append(rows); err == nil {
			t.Errorf("%v was accepted", rows)
		}
	}
	if rows := store.extent.Load().rows; rows != 2 {
		t.Errorf("%d", rows)
	}
}
