// Package apps shares the release version between GridKit Web and gconnect.
package apps

import (
	_ "embed"
	"encoding/json"
	"runtime/debug"
)

//go:embed web/package.json
var metadata []byte

func Version() string {
	var pkg struct{ Version string }
	if err := json.Unmarshal(metadata, &pkg); err != nil || pkg.Version == "" {
		panic("invalid GridKit Web version")
	}
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, setting := range info.Settings {
			if setting.Key == "vcs.revision" && len(setting.Value) >= 12 {
				return pkg.Version + "+" + setting.Value[:12]
			}
		}
	}
	return pkg.Version
}
