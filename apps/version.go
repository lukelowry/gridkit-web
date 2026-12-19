// Package apps shares the release version between GridKit Web and gconnect.
package apps

import (
	_ "embed"
	"runtime/debug"
	"strings"
)

//go:embed VERSION
var version string

func Version() string {
	v := strings.TrimSpace(version)
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, setting := range info.Settings {
			if setting.Key == "vcs.revision" && len(setting.Value) >= 12 {
				return v + "+" + setting.Value[:12]
			}
		}
	}
	return v
}
