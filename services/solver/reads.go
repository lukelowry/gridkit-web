package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"net/http"
)

// RowsQuery asks for rows of some columns: from a row, or the last at or before a time.
type RowsQuery struct {
	Columns []string `json:"columns"`
	From    *int     `json:"from,omitempty"`
	At      *float64 `json:"at,omitempty"`
	// At most this many rows; without it, as many as maxBytes holds.
	Count int `json:"count"`
	// Hold until the recording passes `from`, or the run ends.
	Wait     *bool `json:"wait,omitempty"`
	MaxBytes int   `json:"maxBytes"`
}

// SampleWindow describes `count` rows from `first`, whose times then time-major values follow it.
type SampleWindow struct {
	Rows  int         `json:"rows"`
	State string      `json:"state"`
	Range *[2]float64 `json:"range"`
	First int         `json:"first"`
	Count int         `json:"count"`
}

// writeRows answers a read as one transaction: a length-prefixed JSON header, then the FP64 times and values it describes.
func writeRows(w http.ResponseWriter, header SampleWindow, values []float64) error {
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

func (s *Service) rows(w http.ResponseWriter, r *http.Request) error {
	run, store, err := s.recording(r)
	if err != nil {
		return err
	}
	var query RowsQuery
	if err := readQuery(w, r, &query); err != nil {
		return err
	}
	if query.At != nil && (query.From != nil || query.Wait != nil) {
		return invalid("A time read cannot also specify a row or wait.")
	}
	from := 0
	if query.From != nil {
		from = *query.From
	}
	columns, err := store.selection(query.Columns)
	if err != nil {
		return err
	}
	if len(columns) == 0 || from < 0 || query.Count < 0 || query.MaxBytes <= 0 || query.MaxBytes > maxReadBytes {
		return invalid("Invalid read.")
	}
	capacity := query.MaxBytes / (8 * (1 + len(columns)))
	if query.Count > 0 {
		capacity = min(capacity, query.Count)
	}
	if capacity == 0 {
		return invalid("The budget cannot fit a complete row.")
	}
	if query.Wait != nil && *query.Wait {
		ctx, cancel := context.WithTimeout(r.Context(), hold)
		defer cancel()
		run.waitForRows(ctx, from)
	}
	state, err := run.current()
	if err != nil {
		return err
	}
	view := store.extent.Load()
	header := SampleWindow{Rows: view.rows, State: state, Range: view.timeRange(), First: from}
	if query.At != nil {
		if header.First, err = store.rowAt(view, *query.At); err != nil {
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
