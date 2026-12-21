package cryptokey

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"strings"
	"testing"
)

const (
	vectorKeyHex   = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
	vectorNonceHex = "a0a1a2a3a4a5a6a7a8a9aaab"
	vectorAAD      = "ollama-cloud"
	vectorPlain    = "fictional-upstream-key-42"
)

func TestParseMasterKey(t *testing.T) {
	k, err := ParseMasterKey("")
	if err != nil || k != nil {
		t.Fatalf("empty: got (%v, %v), want (nil, nil)", k, err)
	}
	k, err = ParseMasterKey("   ")
	if err != nil || k != nil {
		t.Fatalf("spaces: got (%v, %v), want (nil, nil)", k, err)
	}

	want, err := hex.DecodeString(vectorKeyHex)
	if err != nil {
		t.Fatal(err)
	}
	gotHex, err := ParseMasterKey(" " + strings.ToUpper(vectorKeyHex) + " ")
	if err != nil || !bytes.Equal(gotHex, want) {
		t.Fatalf("hex: got err=%v equal=%v", err, bytes.Equal(gotHex, want))
	}

	for _, enc := range []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	} {
		raw := enc.EncodeToString(want)
		got, err := ParseMasterKey(raw)
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("base64: got err=%v equal=%v", err, bytes.Equal(got, want))
		}
	}

	bad := "super-secret-bad-key"
	_, err = ParseMasterKey(bad)
	if err == nil {
		t.Fatal("expected error for invalid key")
	}
	if strings.Contains(err.Error(), bad) {
		t.Fatalf("error echoed secret value: %v", err)
	}
}

func TestSharedVectorAndRoundTrip(t *testing.T) {
	key, err := ParseMasterKey(vectorKeyHex)
	if err != nil {
		t.Fatal(err)
	}
	nonce, err := hex.DecodeString(vectorNonceHex)
	if err != nil {
		t.Fatal(err)
	}

	enc, err := encryptWithNonce(key, nonce, vectorAAD, vectorPlain)
	if err != nil {
		t.Fatalf("encryptWithNonce: %v", err)
	}
	t.Logf("shared vector: %s", enc)
	if !strings.HasPrefix(enc, "v1:"+vectorNonceHex+":") {
		t.Fatalf("unexpected prefix: %s", enc)
	}

	got, err := Decrypt(key, vectorAAD, enc)
	if err != nil || got != vectorPlain {
		t.Fatalf("Decrypt: got (%q, %v), want (%q, nil)", got, err, vectorPlain)
	}

	// Empty plaintext/ciphertext pass through.
	if e, err := Encrypt(nil, "a", ""); err != nil || e != "" {
		t.Fatalf("empty Encrypt: (%q, %v)", e, err)
	}
	if p, err := Decrypt(nil, "a", ""); err != nil || p != "" {
		t.Fatalf("empty Decrypt: (%q, %v)", p, err)
	}

	// Random nonce round trip.
	randEnc, err := Encrypt(key, "openai", "fictional-openai-key-99")
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if p, err := Decrypt(key, "openai", randEnc); err != nil || p != "fictional-openai-key-99" {
		t.Fatalf("round trip: (%q, %v)", p, err)
	}

	// Wrong AAD fails.
	if _, err := Decrypt(key, "other-upstream", enc); err == nil {
		t.Fatal("expected error for wrong AAD")
	}

	// Wrong key fails without echoing ciphertext.
	wrongKey := bytes.Repeat([]byte{0x42}, 32)
	_, err = Decrypt(wrongKey, vectorAAD, enc)
	if err == nil {
		t.Fatal("expected error for wrong key")
	}
	if strings.Contains(err.Error(), enc) {
		t.Fatalf("error echoed ciphertext: %v", err)
	}

	// Missing key fails.
	if _, err := Decrypt(nil, vectorAAD, enc); err == nil {
		t.Fatal("expected error for missing key")
	}

	// Tampered ciphertext fails.
	b := []byte(enc)
	if b[len(b)-1] == '0' {
		b[len(b)-1] = '1'
	} else {
		b[len(b)-1] = '0'
	}
	if _, err := Decrypt(key, vectorAAD, string(b)); err == nil {
		t.Fatal("expected error for tampered ciphertext")
	}
}
