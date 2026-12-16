package main

import (
	"bytes"
	"context"
	"encoding/json"
	"maps"
	"os"
	"slices"

	"workspace/packages/solver/server"
)

// Only explicitly translated parameters reach ANDES. Never pass an uploaded
// file to its loader, which can also read engine configuration from a case.
type AndesCaseReader struct {
	buses     map[int]float64
	reference int
	job       job
}

type job struct {
	Models                         []model
	Columns                        map[string][]int
	Duration, Step, RelTol, AbsTol float64
}

type model struct {
	Name   string
	Params map[string]any
}

type event struct {
	Type       string
	Bus        int
	Time, R, X float64
}

type settings struct {
	Duration float64 `json:"tmax"`
	Step     float64 `json:"dt_monitor"`
	RelTol   float64 `json:"rel_tol"`
	AbsTol   float64 `json:"abs_tol"`
	Fixed    float64 `json:"dt_fixed"`
	MaxSteps int     `json:"max_steps"`
	Order    int     `json:"max_order"`
	Init     string  `json:"consistent_ic_type"`
	Events   []event
}

type network struct {
	Header json.RawMessage
	Params struct {
		Frequency float64 `json:"freq_base"`
		VA        float64 `json:"va_base"`
	}
	Buses []struct {
		Number      int
		Name, Class string
		Params      struct{ KV float64 }
		Mon         []string
		Extension   json.RawMessage
	}
	Devices []device
	Signals []json.RawMessage
}

type device struct {
	Class, ID string
	Params    map[string]float64
	Ports     map[string]int
	Mon       []string
	Extension json.RawMessage
}

// Read accepts the common solver file defaults, voltage monitors and paired
// bus faults. State files, partition inputs and other study options need
// explicit translations before they can be simulated.
func (r *AndesCaseReader) Read(ctx context.Context, input map[string]any) (*job, error) {
	path, _ := input["system_model_file"].(string)
	options := maps.Clone(input)
	delete(options, "system_model_file")
	data, err := json.Marshal(options)
	if err != nil {
		return nil, err
	}
	s := settings{Step: 0.01, RelTol: 1e-3, AbsTol: 1e-5, MaxSteps: -1, Order: 5, Init: "ya_ydp"}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&s) != nil || path == "" || s.Duration <= 0 || s.Duration > 20 ||
		s.Step <= 0 || s.Duration/s.Step > 100000 || s.RelTol <= 0 || s.AbsTol <= 0 ||
		s.Fixed != 0 || s.MaxSteps != -1 || s.Order != 5 || s.Init != "ya_ydp" {
		return nil, server.ErrUnsupportedCase
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var c network
	decoder = json.NewDecoder(f)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&c) != nil || len(c.Signals) != 0 || c.Params.Frequency != 60 || c.Params.VA != 1e8 {
		return nil, server.ErrUnsupportedCase
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.job = job{Duration: s.Duration, Step: s.Step, RelTol: s.RelTol, AbsTol: s.AbsTol, Columns: map[string][]int{}}
	r.buses = make(map[int]float64, len(c.Buses))
	r.reference = 0
	for _, b := range c.Buses {
		if b.Number <= 0 || r.buses[b.Number] != 0 || b.Params.KV <= 0 {
			return nil, server.ErrUnsupportedCase
		}
		r.buses[b.Number] = b.Params.KV
		r.add("Bus", map[string]any{"idx": b.Number, "Vn": b.Params.KV})
		switch b.Class {
		case "BusInfinite":
			if r.reference != 0 {
				return nil, server.ErrUnsupportedCase
			}
			r.reference = b.Number
		case "Bus":
		default:
			return nil, server.ErrUnsupportedCase
		}
		for i, name := range b.Mon {
			if slices.Contains(b.Mon[:i], name) {
				return nil, server.ErrUnsupportedCase
			}
			switch name {
			case "Vm", "Va", "Vr", "Vi":
				r.job.Columns[name] = append(r.job.Columns[name], b.Number)
			default:
				return nil, server.ErrUnsupportedCase
			}
		}
	}
	if r.reference == 0 || len(r.job.Columns) == 0 {
		return nil, server.ErrUnsupportedCase
	}
	r.add("Slack", map[string]any{"bus": r.reference, "Vn": r.buses[r.reference], "Sn": 100, "v0": 1, "a0": 0})
	for _, d := range c.Devices {
		if !r.device(d) {
			return nil, server.ErrUnsupportedCase
		}
	}
	if len(s.Events)%2 != 0 {
		return nil, server.ErrUnsupportedCase
	}
	for i := 0; i < len(s.Events); i += 2 {
		on, off := s.Events[i], s.Events[i+1]
		if on.Type != "fault_on" || off.Type != "fault_off" || on.Bus != off.Bus || on.Bus == r.reference ||
			r.buses[on.Bus] == 0 || on.Time <= 0 || off.Time <= on.Time || off.Time > s.Duration ||
			(i > 0 && s.Events[i-1].Time >= on.Time) || (on.R == 0 && on.X == 0) {
			return nil, server.ErrUnsupportedCase
		}
		r.add("Fault", map[string]any{"bus": on.Bus, "tf": on.Time, "tc": off.Time, "rf": on.R, "xf": on.X})
	}
	return &r.job, nil
}

func (r *AndesCaseReader) add(name string, params map[string]any) {
	r.job.Models = append(r.job.Models, model{name, params})
}
