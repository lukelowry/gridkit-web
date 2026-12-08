package main

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"unsafe"
)

var errExpired = errors.New("this simulation has expired")

// Extent is one committed revision. Readers hold it; the writer publishes a new one once its rows are written.
type Extent struct {
	rows       int
	start, end float64
}

// timeRange is what the revision covers, once it holds a row.
func (e *Extent) timeRange() *[2]float64 {
	if e.rows == 0 {
		return nil
	}
	return &[2]float64{e.start, e.end}
}

// Store appends FP64 rows of [t, columns...] to one file, and reads them back as rows.
type Store struct {
	columns []string
	index   map[string]int
	width   int
	file    *os.File
	extent  atomic.Pointer[Extent]
	// Reads hold it to keep the file open; retiring waits for them.
	open sync.RWMutex
	shut bool
}

// newStore opens the recording's file in `dir`, before any row arrives.
func newStore(dir string, columns []string) (*Store, error) {
	file, err := os.OpenFile(filepath.Join(dir, "samples.bin"), os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	store := &Store{columns: columns, width: len(columns), file: file, index: make(map[string]int, len(columns))}
	for i, name := range columns {
		store.index[name] = i
	}
	store.extent.Store(&Extent{})
	return store, nil
}

// raw is the bytes of values, which are little-endian on the only platform GridKit's runtime supports.
func raw(values []float64) []byte {
	return unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(values))), len(values)*8)
}

// Append commits whole rows. A reader sees them all, or none.
func (s *Store) Append(rows []float64) error {
	if len(rows) == 0 {
		return nil
	}
	stride, previous := s.width+1, s.extent.Load()
	next := Extent{rows: previous.rows + len(rows)/stride, start: previous.start, end: previous.end}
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

// retire waits out reads in progress and closes the file.
func (s *Store) retire() {
	s.open.Lock()
	defer s.open.Unlock()
	s.shut = true
	s.file.Close()
}

// selection finds unique, known columns.
func (s *Store) selection(names []string) ([]int, error) {
	columns, seen := make([]int, len(names)), make(map[string]bool, len(names))
	for i, name := range names {
		column, known := s.index[name]
		if !known {
			return nil, invalid("This run did not record " + name + ".")
		}
		if seen[name] {
			return nil, invalid("Choose each column once: " + name + ".")
		}
		seen[name] = true
		columns[i] = column
	}
	return columns, nil
}

// read reads `count` rows from `first`: their times, then their values of `columns`, time-major. Whole rows are read a batch at
// a time.
func (s *Store) read(first, count int, columns []int) ([]float64, error) {
	s.open.RLock()
	defer s.open.RUnlock()
	if s.shut {
		return nil, errExpired
	}
	stride, c := s.width+1, len(columns)
	out := make([]float64, count*(1+c))
	times, values := out[:count], out[count:]
	batch := max(1, (1<<20)/(8*stride))
	buffer := make([]float64, min(batch, count)*stride)
	for done := 0; done < count; {
		n := min(batch, count-done)
		rows := buffer[:n*stride]
		if _, err := s.file.ReadAt(raw(rows), int64(first+done)*int64(stride)*8); err != nil {
			return nil, err
		}
		for i := range n {
			row, picked := rows[i*stride:][:stride], values[(done+i)*c:][:c]
			times[done+i] = row[0]
			for j, column := range columns {
				picked[j] = row[1+column]
			}
		}
		done += n
	}
	return out, nil
}

// rowAt returns the last row at or before the time, clamped to the start of this revision.
func (s *Store) rowAt(view *Extent, at float64) (int, error) {
	s.open.RLock()
	defer s.open.RUnlock()
	if s.shut {
		return 0, errExpired
	}
	var failed error
	after := sort.Search(view.rows, func(row int) bool {
		var t [1]float64
		if _, err := s.file.ReadAt(raw(t[:]), int64(row)*int64(s.width+1)*8); err != nil {
			failed = err
		}
		return t[0] > at
	})
	return max(0, after-1), failed
}

// writeCSV writes the recording as GridKit wrote it: it is kept once, as numbers.
func (s *Store) writeCSV(view *Extent, write func([]byte) error) error {
	all := make([]int, s.width)
	for i := range all {
		all[i] = i
	}
	if err := write([]byte("t," + strings.Join(s.columns, ",") + "\n")); err != nil {
		return err
	}
	batch := max(1, (1<<20)/((s.width+1)*8))
	text := make([]byte, 0, 1<<20)
	for first := 0; first < view.rows; first += batch {
		rows := min(batch, view.rows-first)
		values, err := s.read(first, rows, all)
		if err != nil {
			return err
		}
		text = text[:0]
		for row := range rows {
			text = strconv.AppendFloat(text, values[row], 'e', 16, 64)
			for _, value := range values[rows+row*s.width : rows+(row+1)*s.width] {
				text = strconv.AppendFloat(append(text, ','), value, 'e', 16, 64)
			}
			text = append(text, '\n')
		}
		if err := write(text); err != nil {
			return err
		}
	}
	return nil
}
