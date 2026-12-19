package gridkit

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestInstallationPath(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	cmd := "DynamicSimulation"
	if _, err := installationPath(""); err == nil || !strings.Contains(err.Error(), cmd) {
		t.Fatalf("missing %s: %v", cmd, err)
	}
	if runtime.GOOS == "windows" {
		cmd += ".exe"
	}
	want := filepath.Join(bin, cmd)
	if err := os.WriteFile(want, nil, 0755); err != nil {
		t.Fatal(err)
	}
	got, err := installationPath("")
	canonical, _ := filepath.EvalSymlinks(want)
	if err != nil || got != canonical {
		t.Fatalf("%s: %q, %v", cmd, got, err)
	}
	if explicit, err := installationPath(bin); err != nil || explicit != bin {
		t.Fatalf("explicit %s: %q, %v", cmd, explicit, err)
	}
}
