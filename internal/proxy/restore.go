package proxy

import (
	"encoding/json"
	"errors"

	"hyshys/internal/session"
)

// restoreReply replaces the placeholders in every choices[i].message: the content (a string, or the text parts of
// an array), the arguments of tool calls and of the legacy function call, and the refusal.
// It fails when body is not a JSON object, so the caller passes the body through.
func restoreReply(body []byte, sess *session.Session) (json.RawMessage, error) {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(body, &obj); err != nil {
		return nil, err
	}
	if obj == nil {
		return nil, errors.New("reply is not a JSON object")
	}
	var choices []map[string]json.RawMessage
	if json.Unmarshal(obj["choices"], &choices) == nil && choices != nil {
		for _, choice := range choices {
			if err := restoreChoice(choice, sess); err != nil {
				return nil, err
			}
		}
		enc, err := encodeJSON(choices)
		if err != nil {
			return nil, err
		}
		obj["choices"] = enc
	}
	return encodeJSON(obj)
}

func restoreChoice(choice map[string]json.RawMessage, sess *session.Session) error {
	var msg map[string]json.RawMessage
	if json.Unmarshal(choice["message"], &msg) != nil || msg == nil {
		return nil
	}
	if err := restoreContent(msg, sess); err != nil {
		return err
	}
	if err := restoreStringField(msg, "refusal", sess.Restore); err != nil {
		return err
	}
	if err := restoreArguments(msg["function_call"], sess, func(v json.RawMessage) { msg["function_call"] = v }); err != nil {
		return err
	}
	if raw, ok := msg["tool_calls"]; ok {
		var calls []map[string]json.RawMessage
		if json.Unmarshal(raw, &calls) == nil && calls != nil {
			for _, call := range calls {
				if err := restoreArguments(call["function"], sess, func(v json.RawMessage) { call["function"] = v }); err != nil {
					return err
				}
			}
			enc, err := encodeJSON(calls)
			if err != nil {
				return err
			}
			msg["tool_calls"] = enc
		}
	}
	enc, err := encodeJSON(msg)
	if err != nil {
		return err
	}
	choice["message"] = enc
	return nil
}

// restoreStringField restores obj[key] when it is a JSON string; anything else (missing, null, other types) stays.
func restoreStringField(obj map[string]json.RawMessage, key string, restore func(string) string) error {
	var s *string
	if json.Unmarshal(obj[key], &s) != nil || s == nil {
		return nil
	}
	enc, err := encodeJSON(restore(*s))
	if err != nil {
		return err
	}
	obj[key] = enc
	return nil
}

// restoreContent restores a string content, or every text part of an array content.
func restoreContent(msg map[string]json.RawMessage, sess *session.Session) error {
	var parts []json.RawMessage
	if json.Unmarshal(msg["content"], &parts) != nil || parts == nil {
		return restoreStringField(msg, "content", sess.Restore)
	}
	for i, raw := range parts {
		var part map[string]json.RawMessage
		if json.Unmarshal(raw, &part) != nil || part == nil {
			continue
		}
		var typ string
		if json.Unmarshal(part["type"], &typ) != nil || typ != "text" {
			continue
		}
		var text *string
		if json.Unmarshal(part["text"], &text) != nil || text == nil {
			continue
		}
		if err := restoreStringField(part, "text", sess.Restore); err != nil {
			return err
		}
		enc, err := encodeJSON(part)
		if err != nil {
			return err
		}
		parts[i] = enc
	}
	enc, err := encodeJSON(parts)
	if err != nil {
		return err
	}
	msg["content"] = enc
	return nil
}

// restoreArguments restores the "arguments" string of a function object ({"name":..., "arguments":"..."}) and
// hands the rewritten object to set. Arguments that are valid JSON are restored with every value escaped for the
// inner JSON, so they stay valid; any other text is restored as plain text.
func restoreArguments(fn json.RawMessage, sess *session.Session, set func(json.RawMessage)) error {
	var obj map[string]json.RawMessage
	if json.Unmarshal(fn, &obj) != nil || obj == nil {
		return nil
	}
	var args *string
	if json.Unmarshal(obj["arguments"], &args) != nil || args == nil {
		return nil
	}
	restore := sess.Restore
	if json.Valid([]byte(*args)) {
		restore = sess.RestoreJSON
	}
	if err := restoreStringField(obj, "arguments", restore); err != nil {
		return err
	}
	enc, err := encodeJSON(obj)
	if err != nil {
		return err
	}
	set(enc)
	return nil
}
