// Package db holds the shared SQLite schema. The Go proxy applies it at start-up;
// the Node UI reads the same file.
package db

import _ "embed"

//go:embed schema.sql
var Schema string
