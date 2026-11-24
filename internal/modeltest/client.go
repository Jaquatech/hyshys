package modeltest

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

const (
	// ChatPath is the OpenAI-compatible endpoint on the live listener.
	ChatPath = "/v1/chat/completions"
	// ClientHeader identifies the tool's traffic in the proxy's event log.
	ClientHeader = "X-HysHys-Client"
	ClientName   = "modeltest"
	// HintHeader sets the proxy's placeholder hint for one request: "on" or "off".
	HintHeader = "X-HysHys-Hint"
)

// Message is one chat message in the OpenAI request format.
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// Header is one extra request header from the -header flag, for example anthropic-workspace-id.
type Header struct {
	Name  string
	Value string
}

// ParseHeader parses "Name: value". The error never contains the value, so it is safe to print.
func ParseHeader(s string) (Header, error) {
	name, value, ok := strings.Cut(s, ":")
	name = strings.TrimSpace(name)
	if !ok || name == "" || strings.ContainsFunc(name, func(r rune) bool {
		return !(r == '-' || r == '_' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9'))
	}) {
		return Header{}, errors.New(`-header must look like "Name: value"`)
	}
	return Header{Name: name, Value: strings.TrimSpace(value)}, nil
}

// HeaderNames lists the header names only, for the report.
func HeaderNames(headers []Header) []string {
	names := make([]string, 0, len(headers))
	for _, h := range headers {
		names = append(names, h.Name)
	}
	return names
}

// RequestOptions are the per-request settings that depend on the provider.
type RequestOptions struct {
	Key         string   // bearer token; empty = no Authorization header
	Temperature float64  // negative = the field is not sent
	Headers     []Header // extra headers
	Hint        string   // X-HysHys-Hint value, "on" or "off"; empty = header not sent
}

// HintValue is the X-HysHys-Hint value for one hint setting.
func HintValue(on bool) string {
	if on {
		return "on"
	}
	return "off"
}

// chatRequest is the request body. stream and seed are always sent so runs are repeatable.
// Temperature is a pointer so that it can be left out for models that reject it.
type chatRequest struct {
	Model       string    `json:"model"`
	Messages    []Message `json:"messages"`
	Stream      bool      `json:"stream"`
	Temperature *float64  `json:"temperature,omitempty"`
	Seed        int       `json:"seed"`
}

// Messages builds the chat messages for a prompt: the prompt as one user message. The placeholder
// hint is not added here; the proxy adds it, as set by the HintHeader.
func Messages(prompt string) []Message {
	return []Message{{Role: "user", Content: prompt}}
}

// NewRequest builds the POST to the proxy. The bearer token is sent only when opts.Key is not empty.
func NewRequest(ctx context.Context, proxy, model string, msgs []Message, opts RequestOptions) (*http.Request, error) {
	body := chatRequest{Model: model, Messages: msgs, Stream: false, Seed: 7}
	if opts.Temperature >= 0 {
		t := opts.Temperature
		body.Temperature = &t
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(proxy, "/")+ChatPath, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(ClientHeader, ClientName)
	if opts.Key != "" {
		req.Header.Set("Authorization", "Bearer "+opts.Key)
	}
	if opts.Hint != "" {
		req.Header.Set(HintHeader, opts.Hint)
	}
	for _, h := range opts.Headers {
		req.Header.Set(h.Name, h.Value)
	}
	return req, nil
}

// chatResponse is the subset of the OpenAI response the tool reads.
type chatResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
}

// ParseAnswer returns the first choice's text from an OpenAI-style response body.
func ParseAnswer(r io.Reader) (string, error) {
	var resp chatResponse
	if err := json.NewDecoder(r).Decode(&resp); err != nil {
		return "", errors.New("response is not valid JSON")
	}
	if len(resp.Choices) == 0 {
		return "", errors.New("response has no choices")
	}
	return resp.Choices[0].Message.Content, nil
}

// ParseHints maps the -hint flag to the hint settings to run, in order off then on.
func ParseHints(s string) ([]bool, error) {
	switch s {
	case "off":
		return []bool{false}, nil
	case "on":
		return []bool{true}, nil
	case "both":
		return []bool{false, true}, nil
	}
	return nil, fmt.Errorf("-hint must be off, on or both, got %q", s)
}

// ParseModels splits the comma-separated -models flag and drops empty entries.
func ParseModels(s string) ([]string, error) {
	var models []string
	for _, m := range strings.Split(s, ",") {
		if m = strings.TrimSpace(m); m != "" {
			models = append(models, m)
		}
	}
	if len(models) == 0 {
		return nil, errors.New("-models is required, for example qwen3:4b,ministral-3:3b")
	}
	return models, nil
}

// ValidateProxy checks that the -proxy flag is an http or https URL with a host.
func ValidateProxy(s string) error {
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("-proxy must be an http or https URL, got %q", s)
	}
	return nil
}
