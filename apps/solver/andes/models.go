package main

import (
	"math"
	"slices"

	"workspace/packages/solver/server"
)

// Each advertised case model owns its translation to ANDES.
type deviceModel struct {
	server.Model
	translate func(*AndesCaseReader, device, float64) bool
}

func parameter(name, description string) server.Parameter {
	return server.Parameter{Name: name, Symbol: name, Units: "p.u.", Description: description}
}

var devices = []deviceModel{
	{
		Model: server.Model{
			Class: "Branch", Description: "Equal-voltage transmission line",
			Buses: []server.Port{{Name: "bus1", Description: "From bus"}, {Name: "bus2", Description: "To bus"}},
			Parameters: []server.Parameter{
				parameter("R", "Series resistance"), parameter("X", "Series reactance"),
				parameter("G", "Total shunt conductance"), parameter("B", "Total shunt susceptance"),
				parameter("Gmag", "Magnetizing conductance at bus 1"), parameter("Bmag", "Magnetizing susceptance at bus 1"),
			},
			Inputs: []server.Port{}, Outputs: []server.Port{}, Monitors: []server.Field{}, InitialValues: []server.Field{},
		},
		translate: (*AndesCaseReader).line,
	},
	{
		Model: server.Model{
			Class: "LoadZ", Description: "Constant-impedance load",
			Buses:      []server.Port{{Name: "bus", Description: "Terminal bus"}},
			Parameters: []server.Parameter{parameter("R", "Load resistance"), parameter("X", "Load reactance")},
			Inputs:     []server.Port{}, Outputs: []server.Port{}, Monitors: []server.Field{}, InitialValues: []server.Field{},
		},
		translate: (*AndesCaseReader).shunt,
	},
}

func (r *AndesCaseReader) device(d device) bool {
	i := slices.IndexFunc(devices, func(m deviceModel) bool { return m.Class == d.Class })
	if i < 0 || len(d.Mon) != 0 {
		return false
	}
	m := &devices[i]
	if len(d.Ports) != len(m.Buses) {
		return false
	}
	for _, port := range m.Buses {
		if r.buses[d.Ports[port.Name]] == 0 {
			return false
		}
	}
	for key := range d.Params {
		if !slices.ContainsFunc(m.Parameters, func(p server.Parameter) bool { return p.Name == key }) {
			return false
		}
	}
	resistance, x := d.Params["R"], d.Params["X"]
	z2 := resistance*resistance + x*x
	return z2 > 0 && !math.IsInf(z2, 0) && m.translate(r, d, z2)
}

func (r *AndesCaseReader) line(d device, _ float64) bool {
	a, b := d.Ports["bus1"], d.Ports["bus2"]
	if a == b || r.buses[a] != r.buses[b] {
		return false
	}
	r.add("Line", map[string]any{"bus1": a, "bus2": b, "Sn": 100, "fn": 60, "Vn1": r.buses[a], "Vn2": r.buses[b],
		"r": d.Params["R"], "x": d.Params["X"], "g": d.Params["G"], "b": d.Params["B"], "g1": d.Params["Gmag"], "b1": d.Params["Bmag"]})
	return true
}

func (r *AndesCaseReader) shunt(d device, z2 float64) bool {
	bus := d.Ports["bus"]
	r.add("Shunt", map[string]any{"bus": bus, "Sn": 100, "Vn": r.buses[bus], "g": d.Params["R"] / z2, "b": -d.Params["X"] / z2})
	return true
}
