package proxy

import (
	"encoding/json"
	"io"
	"net/http"

	"hyshys/internal/session"
	"hyshys/internal/store"
)

// ollamaRelay implements streamRelay for Ollama's NDJSON /api/chat stream.
// Each line is one JSON object. Content deltas are restored with a StreamRestorer; tool_calls arguments are restored
// directly; thinking deltas pass through untouched. Held prefix text is flushed on the done:true object, before an
// error object, or when the stream ends.
type ollamaRelay struct {
	w    http.ResponseWriter
	sess *session.Session
	text *session.StreamRestorer

	errClass, errDetail string
}

func newOllamaRelay(w http.ResponseWriter, sess *session.Session) streamRelay {
	return &ollamaRelay{w: w, sess: sess}
}

func (o *ollamaRelay) outcome() (string, string) { return o.errClass, o.errDetail }

func (o *ollamaRelay) handle(line string) error {
	if line == "" {
		return o.writeLine(line)
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal([]byte(line), &obj) != nil || obj == nil {
		return o.writeLine(line)
	}
	var errMsg string
	if json.Unmarshal(obj["error"], &errMsg) == nil && errMsg != "" {
		if err := o.flushHeld(); err != nil {
			return err
		}
		o.errClass = statusError(http.StatusInternalServerError)
		o.errDetail = store.TruncateDetail(errMsg)
		return o.writeLine(line)
	}
	var done bool
	_ = json.Unmarshal(obj["done"], &done)
	var msg map[string]json.RawMessage
	if json.Unmarshal(obj["message"], &msg) == nil && msg != nil {
		changed := false
		var s *string
		if json.Unmarshal(msg["content"], &s) == nil && s != nil {
			if o.text == nil {
				o.text = o.sess.NewStreamRestorer()
			}
			out := o.text.Write(*s)
			if done {
				out += o.text.Flush()
			}
			if out != *s {
				msg["content"] = mustEncodeString(out)
				changed = true
			}
		} else if done && o.text != nil {
			if held := o.text.Flush(); held != "" {
				msg["content"] = mustEncodeString(held)
				changed = true
			}
		}
		tcChanged, err := restoreOllamaToolCalls(msg, o.sess)
		if err != nil {
			return err
		}
		if tcChanged {
			changed = true
		}
		if changed {
			encMsg, err := encodeJSON(msg)
			if err != nil {
				return err
			}
			obj["message"] = encMsg
			encObj, err := encodeJSON(obj)
			if err != nil {
				return err
			}
			return o.writeLine(string(encObj))
		}
		return o.writeLine(line)
	}
	if done {
		if err := o.flushHeld(); err != nil {
			return err
		}
	}
	return o.writeLine(line)
}

func (o *ollamaRelay) end(bool) error { return o.flushHeld() }

func (o *ollamaRelay) flushHeld() error {
	if o.text == nil {
		return nil
	}
	held := o.text.Flush()
	if held == "" {
		return nil
	}
	chunk, err := encodeJSON(map[string]any{
		"message": map[string]string{"role": "assistant", "content": held},
		"done":    false,
	})
	if err != nil {
		return err
	}
	return o.writeLine(string(chunk))
}

func (o *ollamaRelay) writeLine(line string) error {
	if _, err := io.WriteString(o.w, line+"\n"); err != nil {
		return err
	}
	if f, ok := o.w.(http.Flusher); ok {
		f.Flush()
	}
	return nil
}
