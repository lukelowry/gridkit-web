package compiler

import (
	"encoding/binary"
	"fmt"
	"maps"
	"slices"
	"strconv"

	"github.com/tinylib/msgp/msgp"
)

func (c *Case) CompileState(src []byte) (Artifact, error) {
	root, err := source(src)
	if err != nil {
		return Artifact{}, err
	}
	if obj(root["header"]) == nil {
		return Artifact{}, fmt.Errorf("expected a state header")
	}
	index := object{"caseDigest": c.digest}
	data := msgp.AppendMapHeader(make([]byte, 0, len(src)/2), uint32(len(root)))
	var offline, issues, groups []any
	type span struct{ start, end int }
	for _, key := range slices.Sorted(maps.Keys(root)) {
		data = msgp.AppendString(data, key)
		if key != "buses" && key != "devices" {
			data = pack(data, root[key])
			continue
		}
		values := obj(root[key])
		if values == nil {
			return Artifact{}, fmt.Errorf("expected %s state values", key)
		}
		spans := map[string]span{}
		data = msgp.AppendMapHeader(data, uint32(len(values)))
		ids := slices.Sorted(maps.Keys(values))
		for _, id := range ids {
			fields := obj(values[id])
			if fields == nil {
				return Artifact{}, fmt.Errorf("invalid state for %s %s", key, id)
			}
			if key == "devices" && fields["in_service"] == false {
				offline = append(offline, id)
			}
			data = msgp.AppendString(data, id)
			start := len(data)
			data = pack(data, fields)
			spans[id] = span{start, len(data)}
		}
		positions := make([]byte, 0, len(c.rows[key])*8)
		fields := map[string]counts{}
		var missing int
		for _, r := range c.rows[key] {
			row := obj(r)
			kind := class(row)
			id := fmt.Sprint(identifier(key, row))
			if key == "buses" {
				id = strconv.FormatFloat(row["number"].(float64), 'f', -1, 64)
			}
			loc := spans[id]
			positions = binary.LittleEndian.AppendUint32(positions, uint32(loc.start))
			positions = binary.LittleEndian.AppendUint32(positions, uint32(loc.end))
			if loc.end == 0 {
				missing++
				continue
			}
			delete(spans, id)
			if fields[kind] == nil {
				fields[kind] = counts{}
			}
			v := obj(values[id])
			for name, value := range v {
				fields[kind].add(name, value)
			}
			if key == "buses" {
				_, vr := v["Vr"].(float64)
				_, vi := v["Vi"].(float64)
				if (!vr || !vi) && len(issues) == 0 {
					issues = append(issues, "Invalid voltage at bus "+id+".")
				}
			}
			if kind == "Branch" {
				if tap, ok := v["tap"]; ok {
					if n, ok := tap.(float64); !ok || n <= 0 {
						return Artifact{}, fmt.Errorf("invalid tap for %s", id)
					}
				}
				if flag, ok := v["in_service"]; ok {
					if _, ok := flag.(bool); !ok {
						return Artifact{}, fmt.Errorf("invalid in_service for %s", id)
					}
				}
			}
		}
		if key == "buses" && missing > 0 {
			if missing == 1 {
				issues = append(issues, "1 bus has no state.")
			} else {
				issues = append(issues, fmt.Sprintf("%d buses have no state.", missing))
			}
		}
		if len(spans) > 0 {
			for _, id := range ids {
				if _, unknown := spans[id]; unknown {
					label := "device"
					if key == "buses" {
						label = "bus"
					}
					issues = append(issues, fmt.Sprintf("State contains unknown %s, such as %s %s.", key, label, id))
					break
				}
			}
		}
		for _, kind := range slices.Sorted(maps.Keys(fields)) {
			groups = append(groups, object{"collection": key, "name": kind, "fields": fields[kind].fields()})
		}
		index[key] = positions
	}
	if _, ok := root["buses"]; !ok && len(c.rows["buses"]) > 0 {
		issues = append(issues, "No buses have state.")
	}
	index["offline"] = offline
	index["issues"] = issues
	index["groups"] = groups
	return finish("state", data, index), nil
}

func (c *Case) CompilePartition(src []byte) (Artifact, error) {
	root, err := source(src)
	if err != nil {
		return Artifact{}, err
	}
	groups := make([]int, len(c.rows["buses"]))
	for i := range groups {
		groups[i] = -1
	}
	externals := map[int][]any{}
	var leaves []any
	var walk func(object, string, bool) error
	walk = func(node object, parent string, root bool) error {
		name, _ := node["name"].(string)
		if name == "" {
			return fmt.Errorf("each partition needs a name")
		}
		for key, value := range node {
			switch key {
			case "name":
				continue
			case "internal", "external", "partitions":
				if _, ok := value.([]any); !ok {
					return fmt.Errorf("expected lists in %s", name)
				}
			default:
				return fmt.Errorf("unknown field %s in %s", key, name)
			}
		}
		label := parent + name
		children, _ := node["partitions"].([]any)
		own, _ := node["internal"].([]any)
		shared, _ := node["external"].([]any)
		if len(children) > 0 {
			if len(own)+len(shared) > 0 {
				return fmt.Errorf("mixed parent and leaf %s", name)
			}
			prefix := label + " / "
			if root {
				prefix = ""
			}
			for _, child := range children {
				if err := walk(obj(child), prefix, false); err != nil {
					return err
				}
			}
			return nil
		}
		leaf := len(leaves)
		leaves = append(leaves, object{"label": label, "internal": len(own), "external": len(shared)})
		for k, numbers := range [][]any{own, shared} {
			for _, v := range numbers {
				n, ok := v.(float64)
				i, found := c.buses[n]
				if !ok || !found || i < 0 {
					return fmt.Errorf("unknown or ambiguous bus %v", v)
				}
				members := externals[i]
				if groups[i] != -1 || len(members) > 0 && (k == 0 || members[len(members)-1] == leaf) {
					return fmt.Errorf("conflicting membership for bus %v", n)
				}
				if k == 0 {
					groups[i] = leaf
				} else {
					externals[i] = append(members, leaf)
				}
			}
		}
		return nil
	}
	if err := walk(root, "", true); err != nil {
		return Artifact{}, err
	}
	labels := map[string]bool{"External": true}
	for _, l := range leaves {
		label := obj(l)["label"].(string)
		if labels[label] {
			for i, l := range leaves {
				obj(l)["label"] = fmt.Sprintf("%d %s", i+1, obj(l)["label"])
			}
			break
		}
		labels[label] = true
	}
	var membership []byte
	var external []any
	for i, k := range groups {
		if members := externals[i]; len(members) > 0 {
			k = len(leaves)
			external = append(external, []any{i, members})
		}
		if k < 0 {
			return Artifact{}, fmt.Errorf("bus %v is missing from the partition", obj(c.rows["buses"][i])["number"])
		}
		membership = binary.LittleEndian.AppendUint32(membership, uint32(k))
	}
	return finish("partition", pack(nil, root), object{"caseDigest": c.digest, "leaves": leaves, "group": membership, "external": external}), nil
}
