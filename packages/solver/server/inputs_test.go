package server

import (
	"bytes"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func TestModelsPassThroughButCannotNameFiles(t *testing.T) {
	for text, good := range map[string]bool{
		`{"buses":[{"monitors":1}],"new_section":{"x":[1,2]}}`: true,
		`{"a":1}`: true,
		`{"monitors":[{"format":"CSV","file_name":"/x"}]}`: false,
		`{} {}`:      false,
		`[]`:         false,
		`{"buses":[`: false,
		``:           false,
	} {
		if err := checkInput(strings.NewReader(text)); (err == nil) != good {
			t.Errorf("%s: %v", text, err)
		}
	}
}

func TestPackedCase(t *testing.T) {
	valid := []byte("\x81\xa5buses\x91\x81\xa6number\x01")
	if err := checkPacked(bytes.NewReader(valid)); err != nil {
		t.Fatal(err)
	}
	for _, data := range [][]byte{nil, {0x90}, valid[:len(valid)-1], append(valid, 0x80),
		[]byte("\x81\xa8monitors\x90"), []byte("\x81\xa1a\xdb\xff\xff\xff\xff")} {
		if err := checkPacked(bytes.NewReader(data)); err == nil {
			t.Errorf("accepted %x", data)
		}
	}
}

func TestAFileTheSolverCouldNotKeepIsNotCalledInvalid(t *testing.T) {
	full := errors.New("no space left on device")
	for _, check := range []struct {
		written, read error
		code          string
		status        int
	}{
		{nil, nil, "", 0},
		{full, nil, "storage", http.StatusInsufficientStorage},
		// A copy that stopped short reads as a broken model too: the disk is still the reason.
		{full, errors.New("unexpected end"), "storage", http.StatusInsufficientStorage},
		{nil, &http.MaxBytesError{Limit: 1}, "too_large", http.StatusRequestEntityTooLarge},
		{nil, errors.New("unexpected end"), "invalid", http.StatusBadRequest},
	} {
		err := refusal(check.written, check.read)
		var refused *apiError
		if errors.As(err, &refused); (err == nil) != (check.code == "") ||
			err != nil && (refused == nil || refused.Code != check.code || refused.status != check.status) {
			t.Errorf("%v, %v: %v", check.written, check.read, err)
		}
	}
}
