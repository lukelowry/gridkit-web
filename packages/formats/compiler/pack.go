// Package compiler builds the same indexed GridKit inputs for local use and HTTP libraries.
package compiler

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"

	"github.com/tinylib/msgp/msgp"
)

type object = map[string]any

// Sort object keys. GridKit's WASM build uses 32-bit indices and double precision reals.
func pack(b []byte, value any) []byte {
	switch v := value.(type) {
	case nil:
		return msgp.AppendNil(b)
	case bool:
		return msgp.AppendBool(b, v)
	case string:
		return msgp.AppendString(b, v)
	case int:
		return msgp.AppendInt(b, v)
	case float64:
		if v == 0 && math.Signbit(v) {
			return msgp.AppendFloat64(b, v)
		}
		if v >= 0 && v <= math.MaxUint32 && math.Trunc(v) == v {
			return msgp.AppendUint32(b, uint32(v))
		}
		if v < 0 && v >= math.MinInt32 && math.Trunc(v) == v {
			return msgp.AppendInt32(b, int32(v))
		}
		return msgp.AppendFloat64(b, v)
	case []byte:
		return msgp.AppendBytes(b, v)
	case []any:
		b = msgp.AppendArrayHeader(b, uint32(len(v)))
		for _, item := range v {
			b = pack(b, item)
		}
	case object:
		b = msgp.AppendMapHeader(b, uint32(len(v)))
		for _, key := range slices.Sorted(maps.Keys(v)) {
			b = pack(msgp.AppendString(b, key), v[key])
		}
	default:
		panic(fmt.Sprintf("unexpected compiler value %T", value))
	}
	return b
}

func source(data []byte) (object, error) {
	var root object
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, err
	}
	if root == nil {
		return nil, fmt.Errorf("expected an object")
	}
	return root, nil
}

// Ordered positions use the first position followed by differences. All columns are little endian.
type positions struct {
	last int
	data []byte
}

func (p *positions) add(at int) {
	p.data = binary.LittleEndian.AppendUint32(p.data, uint32(at-p.last))
	p.last = at
}

// A portable file is a MessagePack pair of binary values. No payload re-encoding.
type Artifact struct{ Index, Data []byte }

func (a Artifact) Bytes() []byte {
	b := make([]byte, 0, len(a.Index)+len(a.Data)+11)
	b = append(b, 0x92, 0xc6)
	b = binary.BigEndian.AppendUint32(b, uint32(len(a.Index)))
	b = append(b, a.Index...)
	b = append(b, 0xc6)
	b = binary.BigEndian.AppendUint32(b, uint32(len(a.Data)))
	return append(b, a.Data...)
}
