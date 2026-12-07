package testlab

import (
	"fmt"
	"strconv"
	"strings"
)

// A field is addressed by a JSON path: `a.b`, `items[0].name`, `items[*].email` (every element). A leading `$.`
// is allowed. Keys with dots or brackets are not supported.
type seg struct {
	key      string
	idx      int
	index    bool
	wildcard bool
}

func parsePath(p string) ([]seg, error) {
	p = strings.TrimSpace(p)
	p = strings.TrimPrefix(p, "$")
	p = strings.TrimPrefix(p, ".")
	if p == "" {
		return nil, fmt.Errorf("empty path")
	}
	var out []seg
	for _, part := range strings.Split(p, ".") {
		name, rest, _ := strings.Cut(part, "[")
		if name != "" {
			out = append(out, seg{key: name})
		} else if rest == "" {
			return nil, fmt.Errorf("path %q has an empty key", p)
		}
		for rest != "" {
			inner, after, ok := strings.Cut(rest, "]")
			if !ok {
				return nil, fmt.Errorf("path %q: missing ]", p)
			}
			if inner == "*" {
				out = append(out, seg{wildcard: true})
			} else {
				n, err := strconv.Atoi(inner)
				if err != nil || n < 0 {
					return nil, fmt.Errorf("path %q: bad index %q", p, inner)
				}
				out = append(out, seg{index: true, idx: n})
			}
			if after == "" {
				break
			}
			if !strings.HasPrefix(after, "[") {
				return nil, fmt.Errorf("path %q: unexpected text after ]", p)
			}
			rest = after[1:]
		}
	}
	return out, nil
}

// walk visits every value the path addresses, calls fn with its concrete path and replaces the value with the
// result. With create, a missing last object key is added (fn gets nil). It returns the new node and how many
// values were visited.
func walk(node any, segs []seg, path string, create bool, fn func(path string, old any) any) (any, int, error) {
	if len(segs) == 0 {
		return fn(path, node), 1, nil
	}
	s := segs[0]
	last := len(segs) == 1
	switch {
	case s.wildcard:
		arr, ok := node.([]any)
		if !ok {
			return nil, 0, fmt.Errorf("%s is not an array", orRoot(path))
		}
		total := 0
		for i := range arr {
			child, n, err := walk(arr[i], segs[1:], fmt.Sprintf("%s[%d]", path, i), create, fn)
			if err != nil {
				return nil, 0, err
			}
			arr[i] = child
			total += n
		}
		return arr, total, nil
	case s.index:
		arr, ok := node.([]any)
		if !ok {
			return nil, 0, fmt.Errorf("%s is not an array", orRoot(path))
		}
		if s.idx >= len(arr) {
			return nil, 0, fmt.Errorf("%s[%d] does not exist", path, s.idx)
		}
		child, n, err := walk(arr[s.idx], segs[1:], fmt.Sprintf("%s[%d]", path, s.idx), create, fn)
		if err != nil {
			return nil, 0, err
		}
		arr[s.idx] = child
		return arr, n, nil
	default:
		obj, ok := node.(map[string]any)
		if !ok {
			return nil, 0, fmt.Errorf("%s is not an object", orRoot(path))
		}
		child, exists := obj[s.key]
		if !exists && !(create && last) {
			return nil, 0, fmt.Errorf("%s does not exist", join(path, s.key))
		}
		child, n, err := walk(child, segs[1:], join(path, s.key), create, fn)
		if err != nil {
			return nil, 0, err
		}
		obj[s.key] = child
		return obj, n, nil
	}
}

func join(path, key string) string {
	if path == "" {
		return key
	}
	return path + "." + key
}

func orRoot(path string) string {
	if path == "" {
		return "the message"
	}
	return path
}
