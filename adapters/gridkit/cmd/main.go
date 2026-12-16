package main

import (
	"gridkit/adapters/gridkit"
	"gridkit/apps/solver"
)

func main() {
	solver.Main(gridkit.GridKit{Directory: "/opt/gridkit/share/gridkit"})
}
