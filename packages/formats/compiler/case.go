package compiler

import (
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"

	"github.com/tinylib/msgp/msgp"
)

type Case struct {
	Artifact
	digest string
	rows   map[string][]any
	buses  map[float64]int
}

func finish(kind string, data []byte, index object) Artifact {
	index["kind"] = kind
	index["digest"] = fmt.Sprintf("%x", sha256.Sum256(data))
	return Artifact{pack(nil, index), data}
}

type field struct {
	count      int
	kind       any
	categories map[string]bool
}
type counts map[string]*field

func (counts counts) add(name string, value any) {
	var kind any
	switch value.(type) {
	case string:
		kind = "text"
	case float64:
		kind = "number"
	case bool:
		kind = "bool"
	}
	if strings.HasPrefix(name, "ports.") {
		kind = "reference"
	}
	f := counts[name]
	if f == nil {
		f = &field{kind: kind}
		counts[name] = f
	}
	if f.kind != kind {
		f.kind = nil
	}
	f.count++
	if s, ok := value.(string); ok && strings.HasPrefix(name, "params.") {
		if f.categories == nil {
			f.categories = map[string]bool{}
		}
		f.categories[s] = true
	}
}
func (counts counts) fields() object {
	out := object{}
	for name, f := range counts {
		v := object{"present": f.count, "kind": f.kind}
		if len(f.categories) > 0 {
			var values []any
			for _, s := range slices.Sorted(maps.Keys(f.categories)) {
				values = append(values, s)
			}
			v["categories"] = values
		}
		out[name] = v
	}
	return out
}

func obj(v any) object { m, _ := v.(object); return m }
func class(row object) string {
	if s, ok := row["class"].(string); ok {
		return s
	}
	return "Signal"
}
func identifier(collection string, row object) any {
	switch collection {
	case "buses":
		return row["number"]
	case "devices":
		return row["id"]
	default:
		return row["signal_id"]
	}
}

type group struct {
	positions
	fields counts
}
type column []byte

func (c *column) number(v any) {
	n, ok := v.(float64)
	if !ok {
		n = math.NaN()
	}
	*c = binary.LittleEndian.AppendUint64(*c, math.Float64bits(n))
}

// Build offsets while emitting the native row, without scanning the encoded case.
func (c *Case) collection(data []byte, key string, reserved map[string]bool) ([]byte, object, error) {
	rows := c.rows[key]
	var ids, native, names, order []any
	groups := map[string]*group{}
	var offsets positions
	var longitude, latitude, x, y, kv column
	var from, to []byte
	next := 0
	data = msgp.AppendArrayHeader(data, uint32(len(rows)))
	for i, r := range rows {
		row := obj(r)
		if row == nil {
			return nil, nil, fmt.Errorf("invalid %s row %d", key, i)
		}
		offsets.add(len(data))
		data = pack(data, row)
		kind := class(row)
		g := groups[kind]
		if g == nil {
			g = &group{fields: counts{}}
			groups[kind] = g
			order = append(order, kind)
		}
		g.add(i)
		f := g.fields
		ui := obj(row["$ui"])
		id, _ := ui["id"].(string)
		if id == "" {
			for {
				id = fmt.Sprintf("%s%d", key[:1], next)
				next++
				if !reserved[id] {
					break
				}
			}
		}
		ids = append(ids, id)
		value := identifier(key, row)
		if key == "devices" {
			if _, ok := value.(string); !ok {
				return nil, nil, fmt.Errorf("expected a device id at row %d", i)
			}
		} else if _, ok := value.(float64); !ok {
			return nil, nil, fmt.Errorf("expected a numeric identifier at %s row %d", key, i)
		}
		native = append(native, value)
		if key == "buses" {
			n := value.(float64)
			if _, dup := c.buses[n]; dup {
				c.buses[n] = -1
			} else {
				c.buses[n] = i
			}
		}
		names = append(names, row["name"])
		f.add("uuid", id)
		for _, k := range []string{"number", "id", "signal_id", "class", "name"} {
			if v, ok := row[k]; ok {
				f.add(k, v)
			}
		}
		for _, k := range []string{"params", "ports", "ports_in", "ports_out"} {
			prefix := "ports."
			if k == "params" {
				prefix = "params."
			}
			for name, v := range obj(row[k]) {
				f.add(prefix+name, v)
			}
		}
		ext := obj(row["extension"])
		lon, lonok := ext["longitude"].(float64)
		lat, latok := ext["latitude"].(float64)
		geo := lonok && latok && math.Abs(lon) <= 180 && math.Abs(lat) <= 90
		if geo {
			f.add("placement.geographic.longitude", lon)
			f.add("placement.geographic.latitude", lat)
		}
		pos, _ := obj(ui["placement"])["network"].([]any)
		if len(pos) == 2 {
			f.add("placement.network.x", pos[0])
			f.add("placement.network.y", pos[1])
		}
		if key == "buses" {
			f.add("displayLabel", "")
			kv.number(obj(row["params"])["kv"])
			if geo {
				longitude.number(lon)
				latitude.number(lat)
			} else {
				longitude.number(nil)
				latitude.number(nil)
			}
			if len(pos) == 2 {
				x.number(pos[0])
				y.number(pos[1])
			} else {
				x.number(nil)
				y.number(nil)
			}
		}
		if key == "devices" && kind == "Branch" {
			endpoint := func(port string) uint32 {
				n, ok := obj(row["ports"])[port].(float64)
				if idx, found := c.buses[n]; ok && found && idx >= 0 {
					return uint32(idx)
				}
				return math.MaxUint32
			}
			from = binary.LittleEndian.AppendUint32(from, endpoint("bus1"))
			to = binary.LittleEndian.AppendUint32(to, endpoint("bus2"))
		}
	}
	offsets.add(len(data))
	classes := make([]any, 0, len(order))
	for _, name := range order {
		g := groups[name.(string)]
		classes = append(classes, object{"name": name, "rows": g.data, "fields": g.fields.fields()})
	}
	index := object{"offsets": offsets.data, "ids": ids, "nativeIds": native, "names": names, "classes": classes}
	if key == "buses" {
		index["columns"] = object{"placement.geographic.longitude": []byte(longitude), "placement.geographic.latitude": []byte(latitude), "placement.network.x": []byte(x), "placement.network.y": []byte(y), "params.kv": []byte(kv)}
	}
	if key == "devices" {
		index["from"] = from
		index["to"] = to
	}
	return data, index, nil
}

func CompileCase(src []byte) (*Case, error) {
	root, err := source(src)
	if err != nil {
		return nil, err
	}
	if _, ok := root["monitors"]; ok {
		return nil, fmt.Errorf("a case cannot specify output files")
	}
	c := &Case{rows: map[string][]any{}, buses: map[float64]int{}}
	reserved := map[string]bool{}
	for _, key := range []string{"buses", "devices", "signals"} {
		rows, ok := root[key].([]any)
		if !ok && (key != "signals" || root[key] != nil) {
			return nil, fmt.Errorf("expected an array of %s", key)
		}
		c.rows[key] = rows
		for _, r := range rows {
			if ui, ok := obj(r)["$ui"]; ok {
				id, _ := obj(ui)["id"].(string)
				if id == "" || reserved[id] {
					return nil, fmt.Errorf("invalid or duplicate identity %q", id)
				}
				reserved[id] = true
			}
		}
	}
	data := msgp.AppendMapHeader(make([]byte, 0, len(src)/2), uint32(len(root)))
	index := object{"info": object{"header": root["header"], "params": root["params"]}}
	for _, key := range slices.Sorted(maps.Keys(root)) {
		data = msgp.AppendString(data, key)
		if _, ok := c.rows[key]; ok {
			data, index[key], err = c.collection(data, key, reserved)
			if err != nil {
				return nil, err
			}
		} else {
			data = pack(data, root[key])
		}
	}
	if _, ok := root["signals"]; !ok {
		_, index["signals"], err = c.collection(nil, "signals", reserved)
		if err != nil {
			return nil, err
		}
	}
	c.Artifact = finish("case", data, index)
	c.digest = index["digest"].(string)
	return c, nil
}
