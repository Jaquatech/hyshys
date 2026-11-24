package modeltest

import (
	"encoding/json"
	"io"
	"regexp"
	"strings"
)

// maxProviderMessage is the longest provider error text kept in the report.
const maxProviderMessage = 200

// keyLike matches API keys (sk-...) and long token-like strings of 30 or more letters and digits.
var keyLike = regexp.MustCompile(`sk-[A-Za-z0-9_-]+|[A-Za-z0-9]{30,}`)

// Secrets lists the values that must never appear in output: the bearer token and every header value.
func Secrets(key string, headers []Header) []string {
	var out []string
	if key != "" {
		out = append(out, key)
	}
	for _, h := range headers {
		if h.Value != "" {
			out = append(out, h.Value)
		}
	}
	return out
}

// redact replaces every known secret and every key-like string with <redacted>.
func redact(s string, secrets []string) string {
	for _, secret := range secrets {
		s = strings.ReplaceAll(s, secret, "<redacted>")
	}
	return keyLike.ReplaceAllString(s, "<redacted>")
}

// providerMessage returns the error text of a provider's error body: error.message in the OpenAI style,
// or a plain string error as Ollama sends it. Empty when the body has neither.
func providerMessage(r io.Reader) string {
	var body struct {
		Error json.RawMessage `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(r, 64<<10)).Decode(&body); err != nil || len(body.Error) == 0 {
		return ""
	}
	var obj struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(body.Error, &obj) == nil {
		return obj.Message
	}
	var text string
	if json.Unmarshal(body.Error, &text) == nil {
		return text
	}
	return ""
}

// SafeDetail prepares a provider message for the report: secrets and key-like strings are redacted first,
// then the text is cut to 200 characters, so a cut can never leave half a key behind.
func SafeDetail(msg string, secrets []string) string {
	msg = strings.Join(strings.Fields(redact(msg, secrets)), " ")
	r := []rune(msg)
	if len(r) > maxProviderMessage {
		return string(r[:maxProviderMessage]) + "..."
	}
	return msg
}
