package server

import (
	"compress/gzip"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"workspace/packages/solver/protocol"
)

// Stream each page directly from disk. Bound memory independently of the page size.
var compressors = sync.Pool{New: func() any {
	writer, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return writer
}}

// Rows and Range describe the committed snapshot. Only [First, First+Count) follows the header.
type runPage struct {
	Stats
	State   string      `json:"state"`
	Rows    int         `json:"rows"`
	Range   *[2]float64 `json:"range"`
	Error   *apiError   `json:"error,omitempty"`
	First   int         `json:"first"`
	Count   int         `json:"count"`
	Columns []string    `json:"columns,omitempty"`
}

// Wait for the requested row, termination, or a heartbeat. The file is pinned by acquire.
func (r *simulation) page(ctx context.Context, first int) (runPage, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for {
		if r.expired {
			return runPage{}, errExpired
		}
		var view extent
		if r.store != nil {
			view = *r.store.extent.Load()
		}
		if first < 0 || first > view.rows {
			return runPage{}, invalid("Invalid first row.")
		}
		if first < view.rows || terminal(r.state) || ctx.Err() != nil {
			page := runPage{First: first, Rows: view.rows, Range: view.timeRange(), State: r.state, Error: r.failure}
			if r.state == "completed" {
				page.Stats = r.stats
			}
			if first < view.rows {
				stride := 8 * (1 + len(r.store.columns))
				page.Count = min(view.rows-first, max(1, protocol.Recording.PageBytes/stride))
				if first == 0 {
					page.Columns = r.store.columns
				}
			}
			return page, nil
		}
		changed := r.changed
		r.mu.Unlock()
		select {
		case <-changed:
		case <-ctx.Done():
		}
		r.mu.Lock()
	}
}

func (s *Server) read(w http.ResponseWriter, r *http.Request) error {
	first, err := strconv.Atoi(r.PathValue("from"))
	if err != nil {
		return invalid("Invalid first row.")
	}
	run, err := s.runtime.acquire(r.PathValue("id"))
	if err != nil {
		return err
	}
	defer run.release()
	ctx, cancel := context.WithTimeout(r.Context(), hold)
	defer cancel()
	page, err := run.page(ctx, first)
	if err != nil || r.Context().Err() != nil {
		return err
	}
	header, err := json.Marshal(page)
	if err != nil {
		return err
	}
	if len(header) > protocol.Recording.MaxHeaderBytes {
		return failure("output", "The recording header is too large.", http.StatusUnprocessableEntity)
	}
	var stride int64
	if page.Count > 0 {
		stride = int64(len(run.store.columns)+1) * 8
	}
	length := int64(page.Count) * stride

	controller := http.NewResponseController(w)
	if controller.SetWriteDeadline(time.Now().Add(time.Minute)) == nil {
		defer controller.SetWriteDeadline(time.Time{})
	}
	// A partial response must end as a transport failure, never append JSON after the prefix.
	pageWriter := compressors.Get().(*gzip.Writer)
	pageWriter.Reset(w)
	defer func() {
		pageWriter.Reset(io.Discard)
		compressors.Put(pageWriter)
	}()
	if _, err := pageWriter.Write(binary.LittleEndian.AppendUint32(nil, uint32(len(header)))); err != nil {
		panic(http.ErrAbortHandler)
	}
	if _, err := pageWriter.Write(header); err != nil {
		panic(http.ErrAbortHandler)
	}
	if length > 0 {
		src := io.NewSectionReader(run.store.file, int64(first)*stride, length)
		if _, err := io.CopyN(pageWriter, src, length); err != nil {
			panic(http.ErrAbortHandler)
		}
	}
	if err := pageWriter.Close(); err != nil {
		panic(http.ErrAbortHandler)
	}
	return nil
}
