package engines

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
	for name, cmd := range map[string]string{"gridkit": "DynamicSimulation", "andes": "andes"} {
		if _, err := installationPath(name, ""); err == nil || !strings.Contains(err.Error(), cmd) {
			t.Fatalf("missing %s: %v", name, err)
		}
		if runtime.GOOS == "windows" {
			cmd += ".exe"
		}
		want := filepath.Join(bin, cmd)
		if err := os.WriteFile(want, nil, 0755); err != nil {
			t.Fatal(err)
		}
		got, err := installationPath(name, "")
		canonical, _ := filepath.EvalSymlinks(want)
		if err != nil || got != canonical {
			t.Fatalf("%s: %q, %v", name, got, err)
		}
		if explicit, err := installationPath(name, bin); err != nil || explicit != bin {
			t.Fatalf("explicit %s: %q, %v", name, explicit, err)
		}
	}
	if path, err := installationPath("powerworld", ""); path != "" || err != nil {
		t.Fatalf("registered PowerWorld: %q, %v", path, err)
	}
}
