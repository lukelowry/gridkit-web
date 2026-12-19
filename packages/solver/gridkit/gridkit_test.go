package gridkit

import (
	"bytes"
	"errors"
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

func TestEngineLog(t *testing.T) {
	exit := errors.New("exit status 1")
	for _, test := range []struct{ name, printed, logged, reason string }{
		{"the first error, without its tags or colours",
			"[\x1b[33;1mWARNING\x1b[0m] Hygov: Tr raised\n" +
				"[ERROR][rank 0][/tmp/sundials/src/idas/idas.c:5778][IDAHandleFailure] At t = 1.94, the corrector convergence failed.\n" +
				"[\x1b[1;31mERROR\x1b[0m] DynamicSimulation failed: Method in Ida class failed!\n",
			"[WARNING] Hygov: Tr raised\n" +
				"[ERROR][rank 0][/tmp/sundials/src/idas/idas.c:5778][IDAHandleFailure] At t = 1.94, the corrector convergence failed.\n" +
				"[ERROR] DynamicSimulation failed: Method in Ida class failed!\n",
			"At t = 1.94, the corrector convergence failed."},
		{"a solver file GridKit could not read, on a line it never ended",
			"[\x1b[1;31mERROR\x1b[0m] DynamicSimulation failed: [json.exception.out_of_range.403] key 'tmax' not found",
			"[ERROR] DynamicSimulation failed: [json.exception.out_of_range.403] key 'tmax' not found",
			"key 'tmax' not found"},
		{"no error logged", "[SUMMARY] Complete in 0.021 seconds\n", "[SUMMARY] Complete in 0.021 seconds\n", "exit status 1"},
	} {
		var out bytes.Buffer
		log := &engineLog{out: &out}
		// GridKit's output arrives in pieces that end anywhere, even inside a colour code.
		for at := 0; at < len(test.printed); at += 7 {
			if _, err := log.Write([]byte(test.printed[at:min(at+7, len(test.printed))])); err != nil {
				t.Fatal(err)
			}
		}
		if err := log.end(exit); err.Error() != test.reason || out.String() != test.logged {
			t.Errorf("%s: %q, logged %q", test.name, err, out.String())
		}
		if err := (&engineLog{out: &out}).end(nil); err != nil {
			t.Errorf("%s: a run that succeeded failed: %v", test.name, err)
		}
	}
}
