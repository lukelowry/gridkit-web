package server

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"net/http"
)

// A query field can be omitted, or supplied with a value of its declared type.
type queryField[T any] struct {
	value T
	set   bool
}

func (f *queryField[T]) UnmarshalJSON(data []byte) error {
	if string(data) == "null" {
		return invalid("A query field cannot be null.")
	}
	f.set = true
	return json.Unmarshal(data, &f.value)
}

type rowsQuery struct {
	Columns  []string            `json:"columns"`
	From     queryField[int]     `json:"from"`
	At       queryField[float64] `json:"at"`
	Count    queryField[int]     `json:"count"`
	Wait     queryField[bool]    `json:"wait"`
	MaxBytes int                 `json:"maxBytes"`
}

// sampleWindow describes `count` rows from `first`, whose times then time-major values follow it.
type sampleWindow struct {
	Rows  int         `json:"rows"`
	State string      `json:"state"`
	Range *[2]float64 `json:"range"`
	First int         `json:"first"`
	Count int         `json:"count"`
}

// writeRows answers a read as one transaction: a length-prefixed JSON header, then the FP64 times and values it describes.
func writeRows(w http.ResponseWriter, header sampleWindow, values []float64) error {
	meta, err := json.Marshal(header)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/octet-stream")
	if _, err := w.Write(append(binary.LittleEndian.AppendUint32(make([]byte, 0, 4+len(meta)), uint32(len(meta))), meta...)); err != nil {
		return err
	}
	_, err = w.Write(raw(values))
	return err
}

func (s *service) rows(w http.ResponseWriter, r *http.Request) error {
	run, store, err := s.recording(r)
	if err != nil {
		return err
	}
	var query rowsQuery
	if err := readQuery(w, r, &query); err != nil {
		return err
	}
	if query.At.set && (query.From.set || query.Wait.set) {
		return invalid("A time read cannot also specify a row or wait.")
	}
	from, count := query.From.value, query.Count.value
	columns, err := store.selection(query.Columns)
	if err != nil {
		return err
	}
	if len(columns) == 0 || from < 0 || count < 0 || query.MaxBytes <= 0 || query.MaxBytes > maxReadBytes {
		return invalid("Invalid read.")
	}
	capacity := query.MaxBytes / (8 * (1 + len(columns)))
	if count > 0 {
		capacity = min(capacity, count)
	}
	if capacity == 0 {
		return invalid("The budget cannot fit a complete row.")
	}
	if query.Wait.value {
		ctx, cancel := context.WithTimeout(r.Context(), hold)
		defer cancel()
		run.waitUntil(ctx, func() bool { return store.extent.Load().rows > from })
	}
	state, err := run.current()
	if err != nil {
		return err
	}
	view := store.extent.Load()
	header := sampleWindow{Rows: view.rows, State: state, Range: view.timeRange(), First: from}
	if query.At.set {
		if header.First, err = store.rowAt(view, query.At.value); err != nil {
			return err
		}
	}
	header.Count = max(0, min(capacity, view.rows-header.First))
	values, err := store.read(header.First, header.Count, columns)
	if err != nil {
		return err
	}
	return writeRows(w, header, values)
}
