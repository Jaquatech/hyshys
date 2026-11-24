package modeltest

import (
	"regexp"
	"strings"
)

// Status is the outcome of one expected value in one answer.
type Status string

const (
	StatusOK         Status = "ok"         // the restored answer contains the value
	StatusMangled    Status = "mangled"    // value missing, a placeholder-like variant is left
	StatusUnrestored Status = "unrestored" // value missing, an exact <LABEL_N> is left
	StatusDropped    Status = "dropped"    // value and any placeholder-like text are missing
	StatusError      Status = "error"      // no usable answer (HTTP error, timeout, bad JSON)
)

// leftoverRe matches anything that looks like a placeholder, in any case and with any brackets.
var leftoverRe = regexp.MustCompile(`(?i)[<\[{(]?\s*[A-Z][A-Z0-9]*_\d+\s*[>\]})]?`)

// exactPlaceholderRe matches the exact <LABEL_N> form that restore handles.
var exactPlaceholderRe = regexp.MustCompile(`^<[A-Z][A-Z0-9]*_\d+>$`)

// Classify reports whether the restored answer kept the expected original value.
func Classify(expected, answer string) Status {
	if strings.Contains(answer, expected) {
		return StatusOK
	}
	leftovers := leftoverRe.FindAllString(answer, -1)
	if len(leftovers) == 0 {
		return StatusDropped
	}
	for _, l := range leftovers {
		if exactPlaceholderRe.MatchString(l) {
			return StatusUnrestored
		}
	}
	return StatusMangled
}
