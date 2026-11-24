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
	// PlaceholderHint is the system message added with hint on.
	PlaceholderHint = "Placeholders such as <EMAIL_1> stand for redacted values. Reuse them exactly as written, including the angle brackets."
)

// Message is one chat message in the OpenAI request format.
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// chatRequest is the request body. stream, temperature and seed are always sent so runs are repeatable.
type chatRequest struct {
	Model       string    `json:"model"`
	Messages    []Message `json:"messages"`
	Stream      bool      `json:"stream"`
	Temperature float64   `json:"temperature"`
	Seed        int       `json:"seed"`
}

// Messages builds the chat messages for a prompt. With hint true, the placeholder hint comes first.
func Messages(prompt string, hint bool) []Message {
	var msgs []Message
	if hint {
		msgs = append(msgs, Message{Role: "system", Content: PlaceholderHint})
	}
	return append(msgs, Message{Role: "user", Content: prompt})
}

// NewRequest builds the POST to the proxy. The bearer token is sent only when key is not empty.
func NewRequest(ctx context.Context, proxy, model string, msgs []Message, key string) (*http.Request, error) {
	body, err := json.Marshal(chatRequest{Model: model, Messages: msgs, Stream: false, Temperature: 0, Seed: 7})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(proxy, "/")+ChatPath, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(ClientHeader, ClientName)
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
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
