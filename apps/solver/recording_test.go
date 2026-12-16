package solver

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
)

func names(count int) []string {
	out := make([]string, count)
	for i := range out {
		out[i] = fmt.Sprintf("c%d", i)
	}
	return out
}

func newTestStore(t *testing.T, columns []string) *Store {
	t.Helper()
	store, err := newStore(t.TempDir(), columns)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(store.retire)
	return store
}

// rowsOf is rows of [i/rate, value(i, c)...] from `first` to `last`.
func rowsOf(first, last, columns int, rate float64, value func(i, c int) float64) []float64 {
	rows := make([]float64, 0, (last-first)*(columns+1))
	for i := first; i < last; i++ {
		rows = append(rows, float64(i)/rate)
		for c := range columns {
			rows = append(rows, value(i, c))
		}
	}
	return rows
}

// Whole rows are read a batch at a time, and only the columns asked for are kept, in the order asked, however wide the rows.
func TestReadsPickColumnsFromWholeRowsAcrossBatches(t *testing.T) {
	const width = 200
	store, columns := newTestStore(t, names(width)), []int{width - 1, 3, 0}
	value := func(i, c int) float64 { return float64(i*1000 + c) }
	if err := store.Append(rowsOf(0, 1001, width, 100, value)); err != nil {
		t.Fatal(err)
	}
	// A batch holds 652 rows of 201 values: the second read spans two.
	for _, read := range []struct{ first, count int }{{0, 1}, {1, 1000}, {1001, 0}} {
		var times, values []float64
		for i := read.first; i < read.first+read.count; i++ {
			times = append(times, float64(i)/100)
			for _, column := range columns {
				values = append(values, value(i, column))
			}
		}
		got, err := store.read(read.first, read.count, columns)
		if err != nil {
			t.Fatal(err)
		}
		if want := slices.Concat(times, values); !slices.Equal(got, want) {
			t.Fatalf("%+v:\n%v\nwant %v", read, got, want)
		}
	}
}

func TestReadsAroundATimeKeepEqualTimesAndGaps(t *testing.T) {
	store := newTestStore(t, []string{"c"})
	if err := store.Append([]float64{0, 1, 1, 2, 1, 3, 2, math.NaN()}); err != nil {
		t.Fatal(err)
	}
	view := store.extent.Load()
	first, err := store.rowAt(view, 1)
	if err != nil || first != 2 {
		t.Fatalf("%d %v", first, err)
	}
	values, err := store.read(first, 2, []int{0})
	if err != nil {
		t.Fatal(err)
	}
	if values[0] != 1 || values[1] != 2 || values[2] != 3 || !math.IsNaN(values[3]) {
		t.Errorf("%v", values)
	}
	// A pinned revision stops where it was.
	for _, tc := range []struct{ rows, at, want int }{{2, 30, 1}, {0, 30, 0}, {4, -5, 0}} {
		pinned := *view
		pinned.rows = tc.rows
		if got, err := store.rowAt(&pinned, float64(tc.at)); err != nil || got != tc.want {
			t.Errorf("rowAt(%d rows, %d) = %d, %v; want %d", tc.rows, tc.at, got, err, tc.want)
		}
	}
}

func TestRefusesUnorderedOrInvalidTimes(t *testing.T) {
	store := newTestStore(t, []string{"a"})
	if err := store.Append([]float64{1, 0, 2, 0}); err != nil {
		t.Fatal(err)
	}
	for _, rows := range [][]float64{{1.5, 0}, {math.NaN(), 0}, {math.Inf(1), 0}} {
		if err := store.Append(rows); err == nil {
			t.Errorf("%v was accepted", rows)
		}
	}
	if rows := store.extent.Load().rows; rows != 2 {
		t.Errorf("%d", rows)
	}
}

func TestSelectionNamesWhatIsWrong(t *testing.T) {
	store := newTestStore(t, []string{"a", "b"})
	if columns, err := store.selection([]string{"b", "a"}); err != nil || columns[0] != 1 {
		t.Errorf("%v %v", columns, err)
	}
	if _, err := store.selection([]string{"missing"}); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Errorf("%v", err)
	}
	if _, err := store.selection([]string{"a", "a"}); err == nil {
		t.Error("a repeated column was accepted")
	}
}

func TestWritesTheRecordingAsGridKitWritesItsCSV(t *testing.T) {
	store := newTestStore(t, []string{"Bus_1_Vm", "Bus_1_Va"})
	var row []float64
	recording := recordingOf("t,Bus_1_Vm,Bus_1_Va", 0, 1.0370926850709157, -7.4044198300630096e-02)
	if err := readRecording(bytes.NewReader(recording), func([]string) error { return nil }, func(rows []float64) error { row = slices.Clone(rows); return nil }); err != nil {
		t.Fatal(err)
	}
	if err := store.Append(row); err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	if err := store.writeCSV(store.extent.Load(), func(text []byte) error { out.Write(text); return nil }); err != nil {
		t.Fatal(err)
	}
	if want := "t,Bus_1_Vm,Bus_1_Va\n0.0000000000000000e+00,1.0370926850709157e+00,-7.4044198300630096e-02\n"; out.String() != want {
		t.Errorf("%s", out.String())
	}
}

func TestARetiredStoreRefusesReads(t *testing.T) {
	store, err := newStore(t.TempDir(), []string{"a"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Append([]float64{0, 1}); err != nil {
		t.Fatal(err)
	}
	store.retire()
	if _, err := store.read(0, 1, []int{0}); !errors.Is(err, errExpired) {
		t.Errorf("%v", err)
	}
}

func TestNarrowSnapshotUsesTheRequestedOrder(t *testing.T) {
	store := newTestStore(t, names(200))
	rows := rowsOf(0, 3, 200, 2, func(i, c int) float64 { return float64(1000*i + c) })
	if err := store.Append(rows); err != nil {
		t.Fatal(err)
	}
	got, err := store.read(1, 1, []int{198, 190, 195})
	if err != nil || !slices.Equal(got, []float64{0.5, 1198, 1190, 1195}) {
		t.Fatal(got, err)
	}
}
