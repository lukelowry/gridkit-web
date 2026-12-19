// Package all gconnect binaries, or one OS-architecture target for a CI job.
package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

const output = "deploy/release/dist/gconnect"

//go:embed targets.json
var targets []byte

func main() {
	if err := build(); err != nil {
		log.Fatal(err)
	}
}

func build() error {
	if len(os.Args) > 2 {
		return fmt.Errorf("usage: go run ./deploy/release [os-arch]")
	}
	tmp, err := os.MkdirTemp("", "gconnect-build-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	if err := os.MkdirAll(output, 0755); err != nil {
		return err
	}
	var sums bytes.Buffer
	var platforms []string
	if err := json.Unmarshal(targets, &platforms); err != nil {
		return err
	}
	for _, target := range platforms {
		system, arch, _ := strings.Cut(target, "-")
		if len(os.Args) == 2 && os.Args[1] != target {
			continue
		}
		binary := filepath.Join(tmp, "gconnect")
		cmd := exec.Command("go", "build", "-trimpath", "-buildvcs=true", "-ldflags=-s -w", "-o", binary, "./apps/gconnect")
		cmd.Env = append(os.Environ(), "CGO_ENABLED=0", "GOOS="+system, "GOARCH="+arch)
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		if err := cmd.Run(); err != nil {
			return err
		}
		data, err := os.ReadFile(binary)
		if err != nil {
			return err
		}
		var archive bytes.Buffer
		name := "gconnect-" + target
		if system == "windows" {
			name += ".zip"
			err = windowsZip(&archive, data)
		} else {
			name += ".tar.gz"
			err = unixTar(&archive, data)
		}
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(output, name), archive.Bytes(), 0644); err != nil {
			return err
		}
		fmt.Fprintf(&sums, "%x  %s\n", sha256.Sum256(archive.Bytes()), name)
		fmt.Println(name)
	}
	if sums.Len() == 0 {
		return fmt.Errorf("unknown gconnect target %q", os.Args[1])
	}
	return os.WriteFile(filepath.Join(output, "SHA256SUMS"), sums.Bytes(), 0644)
}

func windowsZip(out io.Writer, data []byte) error {
	w := zip.NewWriter(out)
	file, err := w.Create("gconnect.exe")
	if err != nil {
		return err
	}
	if _, err := file.Write(data); err != nil {
		return err
	}
	return w.Close()
}

func unixTar(out io.Writer, data []byte) error {
	gz := gzip.NewWriter(out)
	w := tar.NewWriter(gz)
	if err := w.WriteHeader(&tar.Header{Name: "gconnect", Mode: 0755, Size: int64(len(data))}); err != nil {
		return err
	}
	if _, err := w.Write(data); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return gz.Close()
}
