package structure

import (
	"strings"
	"unicode"
)

// columnHeader finds the header cell of the column the value is in, when the value's line is a row of a
// markdown or delimiter separated table (delimiter |, tab, ; or ,).
func columnHeader(text string, start int) string {
	ls := lineStart(text, start, maxRowBytes)
	if start-ls >= maxRowBytes || ls == 0 {
		return "" // a very long row, or no line above
	}
	var le int
	if i := strings.IndexByte(text[start:min(len(text), start+maxRowBytes)], '\n'); i >= 0 {
		le = start + i
	} else {
		le = min(len(text), start+maxRowBytes)
	}
	line := strings.TrimRight(text[ls:le], "\r")
	for _, d := range []byte{'|', '\t', ';', ','} {
		n := countDelims(line, d)
		if n == 0 {
			continue
		}
		if _, prev, ok := prevLineAt(text, ls); !ok || countDelims(prev, d) != n {
			continue
		}
		header, found := findHeader(text, ls, d, n)
		if !found {
			return ""
		}
		idx := countDelims(stripBar(text[ls:start], d), d)
		cells := splitCells(header, d)
		if idx >= len(cells) {
			return ""
		}
		return cleanCell(cells[idx])
	}
	return ""
}

// prevLineAt returns the line that ends just before ls (the start of a line): its start offset and its text
// without the line end. ok is false at the start of the text.
func prevLineAt(text string, ls int) (int, string, bool) {
	if ls == 0 {
		return 0, "", false
	}
	end := ls - 1 // the '\n'
	s := lineStart(text, end, maxTableBytes)
	return s, strings.TrimRight(text[s:end], "\r"), true
}

// findHeader walks up from the row that starts at ls over the rows that have n delimiters. The header is the line
// above a markdown separator line, else the first row of the block. It gives up after maxTableRows rows or
// maxTableBytes bytes, and when the value's own row is the first of its block.
func findHeader(text string, ls int, d byte, n int) (string, bool) {
	cur, header := ls, ""
	for rows := 0; rows < maxTableRows && ls-cur <= maxTableBytes; rows++ {
		s, prev, ok := prevLineAt(text, cur)
		if !ok || countDelims(prev, d) != n {
			return header, cur != ls
		}
		if d == '|' && isSeparatorRow(prev) {
			_, above, ok := prevLineAt(text, s)
			if !ok || countDelims(above, d) != n {
				return "", false
			}
			return above, true
		}
		cur, header = s, prev
	}
	return "", false
}

// isSeparatorRow reports whether line is a markdown table separator such as |---|:--:|.
func isSeparatorRow(line string) bool {
	dash := false
	for i := 0; i < len(line); i++ {
		switch line[i] {
		case '-':
			dash = true
		case '|', ':', ' ', '\t':
		default:
			return false
		}
	}
	return dash
}

// stripBar removes the leading spaces and, for a markdown row, the first '|' of a row prefix.
func stripBar(prefix string, d byte) string {
	t := strings.TrimLeft(prefix, " \t")
	if d == '|' && strings.HasPrefix(t, "|") {
		return t[1:]
	}
	return t
}

// countDelims counts d outside double quotes (a '|' table has no quoting).
func countDelims(s string, d byte) int {
	n, quoted := 0, false
	for i := 0; i < len(s); i++ {
		switch {
		case s[i] == '"' && d != '|':
			quoted = !quoted
		case s[i] == d && !quoted:
			n++
		}
	}
	return n
}

// splitCells splits a row at d outside double quotes; a markdown row loses its outer bars.
func splitCells(row string, d byte) []string {
	if d == '|' {
		row = strings.TrimSpace(row)
		row = strings.TrimPrefix(row, "|")
		row = strings.TrimSuffix(row, "|")
	}
	var cells []string
	quoted, from := false, 0
	for i := 0; i < len(row); i++ {
		switch {
		case row[i] == '"' && d != '|':
			quoted = !quoted
		case row[i] == d && !quoted:
			cells = append(cells, row[from:i])
			from = i + 1
		}
	}
	return append(cells, row[from:])
}

// cleanCell trims spaces, quotes and markdown emphasis from a header cell.
func cleanCell(c string) string {
	c = strings.TrimFunc(c, func(r rune) bool { return unicode.IsSpace(r) || r == '"' || r == '\'' || r == '*' || r == '`' })
	if len(c) > maxKeyBytes {
		return ""
	}
	return c
}
