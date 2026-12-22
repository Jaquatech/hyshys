package proxy_test

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"hyshys/internal/proxy"
	"hyshys/internal/rules/packs"
	"hyshys/internal/ruleset"
	"hyshys/internal/store"
)

const customPackJSON = `{
  "schema": 1,
  "pack": "custom-test",
  "version": "1.0.0",
  "title": {"en": "Custom test pack"},
  "kind": "custom",
  "countries": ["FI"],
  "languages": ["en", "fi"],
  "reviewed": false,
  "specs": [
    {
      "schema": 1,
      "id": "fi.custom_code",
      "display": "Custom code (FI)",
      "country": "FI",
      "category": "OTHER",
      "title": {"en": "Custom test code"},
      "pattern": "\\bCUST-[0-9]{4}\\b",
      "normalize": "none",
      "confidence": "low",
      "context": {"window": 48, "keywords": {"en": ["code", "custom"], "fi": ["koodi"]}},
      "languages": ["en", "fi"],
      "default_action": "placeholder",
      "vectors": {
        "valid": ["CUST-1234", "CUST-5678"],
        "invalid": ["CUST-12", "ABCD-1234", "cust-1234"],
        "text": [
          {"in": "Code CUST-1234 here", "out": "Code <OTHER_1> here"},
          {"in": "Ref CUST-1234 here", "out": null},
          {"in": "Order CUST-5678 sent", "out": null}
        ],
        "synthetic": true
      }
    }
  ]
}`

const badVectorPackJSON = `{
  "schema": 1,
  "pack": "custom-bad",
  "version": "1.0.0",
  "title": {"en": "Bad vector pack"},
  "kind": "custom",
  "countries": ["FI"],
  "languages": ["en"],
  "reviewed": false,
  "specs": [
    {
      "schema": 1,
      "id": "fi.bad_code",
      "display": "Bad code (FI)",
      "country": "FI",
      "category": "OTHER",
      "title": {"en": "Bad test code"},
      "pattern": "\\bBAD-[0-9]{4}\\b",
      "normalize": "none",
      "confidence": "high",
      "languages": ["en"],
      "default_action": "placeholder",
      "vectors": {
        "valid": ["BAD-1234", "BAD-5678"],
        "invalid": ["BAD-12", "XYZ-1234", "bad-1234"],
        "text": [
          {"in": "Code BAD-1234 here", "out": "Code <WRONG_1> here"}
        ],
        "synthetic": true
      }
    }
  ]
}`

const collidingPackJSON = `{
  "schema": 1,
  "pack": "custom-collide",
  "version": "1.0.0",
  "title": {"en": "Colliding pack"},
  "kind": "custom",
  "countries": ["FI"],
  "languages": ["en"],
  "reviewed": false,
  "specs": [
    {
      "schema": 1,
      "id": "fi.alv",
      "display": "VAT dup (FI)",
      "country": "FI",
      "category": "VAT",
      "title": {"en": "Duplicate FI ALV"},
      "pattern": "\\bFI ?\\d{8}\\b",
      "normalize": "none",
      "confidence": "high",
      "languages": ["en"],
      "default_action": "placeholder",
      "vectors": {
        "valid": ["FI12345671", "FI20774740"],
        "invalid": ["FI123456", "AB12345678", "12345678"],
        "text": [
          {"in": "VAT FI12345671", "out": "VAT <VAT_1>"}
        ],
        "synthetic": true
      }
    }
  ]
}`

func TestPacksImportHandler(t *testing.T) {
	path := filepath.Join(t.TempDir(), "packs-import.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	emb, err := packs.Embedded()
	if err != nil {
		t.Fatalf("packs.Embedded: %v", err)
	}
	if _, err := st.InstallPacks(emb); err != nil {
		t.Fatalf("InstallPacks: %v", err)
	}
	set := ruleset.New(st)
	if err := set.SetPacks(emb); err != nil {
		t.Fatalf("SetPacks: %v", err)
	}
	if _, err := set.Refresh(); err != nil {
		t.Fatalf("Refresh: %v", err)
	}

	h := proxy.NewPacksHandler(proxy.PackOptions{Store: st, Set: set})

	// 1. Valid custom pack imports cleanly and starts disabled.
	rec := do(t, h, http.MethodPost, "/packs/import", customPackJSON, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid import: status=%d body=%s", rec.Code, rec.Body.String())
	}
	var okResp struct {
		Pack    string `json:"pack"`
		Version string `json:"version"`
		Specs   int    `json:"specs"`
		Added   int    `json:"added"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &okResp); err != nil {
		t.Fatal(err)
	}
	if okResp.Pack != "custom-test" || okResp.Specs != 1 || okResp.Added != 1 {
		t.Fatalf("unexpected resp: %+v", okResp)
	}
	if _, ok := set.SpecRule("fi.custom_code"); !ok {
		t.Fatal("expected imported spec fi.custom_code to be available in ruleset")
	}

	// Verify DB row is enabled = 0.
	rows, err := st.ListRules()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, r := range rows {
		if r.SpecID == "fi.custom_code" {
			found = true
			if r.Enabled {
				t.Fatal("imported pack rule must start switched off (enabled=false)")
			}
		}
	}
	if !found {
		t.Fatal("imported pack rule not found in DB")
	}

	// 2. Bad vector pack fails with 400 and failures list, installing nothing.
	rec = do(t, h, http.MethodPost, "/packs/import", badVectorPackJSON, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad vector: status=%d body=%s", rec.Code, rec.Body.String())
	}
	var badResp struct {
		Error    string   `json:"error"`
		Failures []string `json:"failures"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &badResp); err != nil {
		t.Fatal(err)
	}
	if len(badResp.Failures) == 0 || !strings.Contains(strings.Join(badResp.Failures, "\n"), "fi.bad_code") {
		t.Fatalf("expected failure naming fi.bad_code, got %+v", badResp)
	}
	if _, ok := set.SpecRule("fi.bad_code"); ok {
		t.Fatal("bad pack must not be installed")
	}

	// 3. Colliding spec ID fails with 400.
	rec = do(t, h, http.MethodPost, "/packs/import", collidingPackJSON, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("colliding spec: status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "fi.alv") {
		t.Fatalf("expected error naming fi.alv, got %s", rec.Body.String())
	}

	// 4. Live listener does not expose /packs/import.
	live := proxy.NewLive(options(closedURL(t), &fakeLog{}))
	if rec := do(t, live, http.MethodPost, "/packs/import", customPackJSON, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("live /packs/import status=%d, want 404", rec.Code)
	}
}
