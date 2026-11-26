package session

// StreamRestorer restores placeholders in text that arrives in pieces, such as the content deltas of a streamed
// reply. It holds back only the tail that could still become a placeholder: the longest suffix that is a proper
// prefix of a known placeholder. Everything before that tail is restored and returned at once. One restorer
// serves one text stream (one choice of a reply); it is not safe for concurrent use.
type StreamRestorer struct {
	sess    *Session
	json    bool   // restored values are escaped for a JSON string
	pending string // text held back: a proper prefix of a placeholder, or empty
}

// NewStreamRestorer returns a restorer for a stream of text in this session.
func (x *Session) NewStreamRestorer() *StreamRestorer {
	return &StreamRestorer{sess: x}
}

// NewJSONStreamRestorer is NewStreamRestorer for text that sits inside a JSON string (the argument deltas of a
// streamed tool call): restored values are escaped as JSON string content.
func (x *Session) NewJSONStreamRestorer() *StreamRestorer {
	return &StreamRestorer{sess: x, json: true}
}

// Write adds chunk to the stream and returns the text that can be emitted now, with the placeholders restored.
// A session with no placeholders holds nothing back.
func (s *StreamRestorer) Write(chunk string) string {
	text := s.pending + chunk
	ix := s.sess.restoreIndex()
	if s.json {
		out, hold := ix.scanJSON(text, false)
		s.pending = text[len(text)-hold:]
		return out
	}
	hold := ix.holdLen(text)
	s.pending = text[len(text)-hold:]
	return s.sess.restoreWith(ix, text[:len(text)-hold])
}

// Flush ends the stream and returns the held text, restored. It is only a proper prefix of a placeholder, so
// an unfinished prefix that never completes comes out unchanged.
func (s *StreamRestorer) Flush() string {
	held := s.pending
	s.pending = ""
	ix := s.sess.restoreIndex()
	if s.json {
		out, _ := ix.scanJSON(held, true)
		return out
	}
	return s.sess.restoreWith(ix, held)
}
