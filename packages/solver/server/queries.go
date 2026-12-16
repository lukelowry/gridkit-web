package server

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
)

// Transfer committed rows in file order. Only the first range needs the column names.
// Readers select columns, seek by time and export CSV from their local recording.
func (s *service) rows(w http.ResponseWriter, r *http.Request) error {
	run, err := s.runtime.run(r.PathValue("id"))
	if err != nil {
		return err
	}
	run.mu.Lock()
	store := run.store
	run.mu.Unlock()
	if store == nil {
		return failure("unavailable", "Nothing is recorded yet.", http.StatusConflict)
	}
	query := r.URL.Query()
	from, err := strconv.Atoi(query.Get("from"))
	if err != nil || from < 0 {
		return invalid("Invalid first row.")
	}
	count, err := strconv.Atoi(query.Get("count"))
	if err != nil || count <= 0 || count > store.extent.Load().rows-from {
		return invalid("Invalid row count.")
	}

	var header []byte
	if from == 0 {
		names, err := json.Marshal(store.columns)
		if err != nil {
			return err
		}
		header = append(binary.LittleEndian.AppendUint32(nil, uint32(len(names))), names...)
	}
	stride := int64(len(store.columns)+1) * 8
	length := int64(count) * stride
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.FormatInt(int64(len(header))+length, 10))
	if len(header) > 0 {
		if _, err := w.Write(header); err != nil {
			return err
		}
	}
	_, err = io.Copy(w, io.NewSectionReader(store.file, int64(from)*stride, length))
	return err
}
