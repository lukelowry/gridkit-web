package server

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"sync/atomic"
	"unsafe"
)

var errExpired = errors.New("this simulation has expired")

// extent is one committed revision. Readers hold it; the writer publishes a new one once its rows are written.
type extent struct {
	rows       int
	start, end float64
}

// timeRange is what the revision covers, once it holds a row.
func (e *extent) timeRange() *[2]float64 {
	if e.rows == 0 {
		return nil
	}
	return &[2]float64{e.start, e.end}
}

// rowStore appends FP64 rows of [t, columns...] to one file, and reads them back as rows.
type rowStore struct {
	columns []string
	file    *os.File
	extent  atomic.Pointer[extent]
}

// newRowStore opens the recording's file in `dir`, before any row arrives.
func newRowStore(dir string, columns []string) (*rowStore, error) {
	file, err := os.OpenFile(filepath.Join(dir, "samples.bin"), os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	store := &rowStore{columns: columns, file: file}
	store.extent.Store(&extent{})
	return store, nil
}

// raw exposes the native float64 bytes. Linux amd64 and arm64 images are little-endian.
func raw(values []float64) []byte {
	return unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(values))), len(values)*8)
}

// append commits whole rows. A reader sees them all, or none.
func (s *rowStore) append(rows []float64) error {
	if len(rows) == 0 {
		return nil
	}
	stride, previous := len(s.columns)+1, s.extent.Load()
	next := extent{rows: previous.rows + len(rows)/stride, start: previous.start, end: previous.end}
	if previous.rows == 0 {
		next.start, next.end = rows[0], rows[0]
	}
	for i := 0; i < len(rows); i += stride {
		t := rows[i]
		if math.IsNaN(t) || math.IsInf(t, 0) {
			return errors.New("the recording has an invalid time")
		}
		if t < next.end {
			return errors.New("the recording's times are not ordered")
		}
		next.end = t
	}
	if _, err := s.file.Write(raw(rows)); err != nil {
		return err
	}
	s.extent.Store(&next)
	return nil
}
