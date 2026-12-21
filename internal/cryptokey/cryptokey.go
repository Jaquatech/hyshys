// Package cryptokey parses HYSHYS_MASTER_KEY and encrypts/decrypts upstream API keys at rest
// using AES-256-GCM bound to the upstream id as additional authenticated data (AAD).
package cryptokey

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	// Version is the ciphertext format prefix: v1:<24-hex-nonce>:<hex-ciphertext-and-16-byte-tag>.
	Version   = "v1"
	keyBytes  = 32
	nonceSize = 12
	tagSize   = 16
)

// ParseMasterKey parses a 32-byte master key encoded as 64 ASCII hex characters or base64.
// An empty or whitespace-only value returns (nil, nil). Errors never echo the input.
func ParseMasterKey(raw string) ([]byte, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, nil
	}
	if len(s) == keyBytes*2 && isASCIIHex(s) {
		b, err := hex.DecodeString(s)
		if err == nil && len(b) == keyBytes {
			return b, nil
		}
	}
	encodings := []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	}
	for _, enc := range encodings {
		b, err := enc.DecodeString(s)
		if err == nil && len(b) == keyBytes {
			return b, nil
		}
	}
	return nil, errors.New("HYSHYS_MASTER_KEY must be 32 bytes encoded as 64 hex characters or base64")
}

func isASCIIHex(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		isHex := (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
		if !isHex {
			return false
		}
	}
	return true
}

// Encrypt encrypts plaintext with AES-256-GCM bound to aad. Empty plaintext returns ("", nil).
// Errors never echo plaintext or masterKey.
func Encrypt(masterKey []byte, aad, plaintext string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	if len(masterKey) != keyBytes {
		return "", errors.New("HYSHYS_MASTER_KEY is not configured")
	}
	nonce := make([]byte, nonceSize)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("cryptokey: generate nonce: %w", err)
	}
	return encryptWithNonce(masterKey, nonce, aad, plaintext)
}

func encryptWithNonce(masterKey, nonce []byte, aad, plaintext string) (string, error) {
	if len(masterKey) != keyBytes {
		return "", errors.New("HYSHYS_MASTER_KEY is not configured")
	}
	if len(nonce) != nonceSize {
		return "", errors.New("cryptokey: invalid nonce length")
	}
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return "", errors.New("cryptokey: failed to initialize cipher")
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", errors.New("cryptokey: failed to initialize GCM")
	}
	sealed := gcm.Seal(nil, nonce, []byte(plaintext), []byte(aad))
	return fmt.Sprintf("%s:%x:%x", Version, nonce, sealed), nil
}

// Decrypt decrypts a v1:<nonceHex>:<sealedHex> value created with AES-256-GCM and aad.
// Empty encoded input returns ("", nil). Errors never echo encoded or masterKey.
func Decrypt(masterKey []byte, aad, encoded string) (string, error) {
	if encoded == "" {
		return "", nil
	}
	if len(masterKey) != keyBytes {
		return "", errors.New("HYSHYS_MASTER_KEY is not configured")
	}
	parts := strings.Split(encoded, ":")
	if len(parts) != 3 || parts[0] != Version {
		return "", errors.New("cryptokey: unsupported encrypted key format")
	}
	nonce, err := hex.DecodeString(parts[1])
	if err != nil || len(nonce) != nonceSize {
		return "", errors.New("cryptokey: invalid encrypted key nonce")
	}
	sealed, err := hex.DecodeString(parts[2])
	if err != nil || len(sealed) < tagSize {
		return "", errors.New("cryptokey: invalid encrypted key payload")
	}
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return "", errors.New("cryptokey: failed to initialize cipher")
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", errors.New("cryptokey: failed to initialize GCM")
	}
	plain, err := gcm.Open(nil, nonce, sealed, []byte(aad))
	if err != nil {
		return "", errors.New("cryptokey: failed to decrypt upstream api key")
	}
	return string(plain), nil
}
