package context

import (
	"strings"
	"testing"
)

func TestFold(t *testing.T) {
	for in, want := range map[string]string{
		"Péslak":         "peslak",
		"PÉSEL":          "pesel",
		"Straße":         "strasse",
		"STRASSE":        "strasse",
		"Führerschein":   "fuhrerschein",
		"henkilötunnus":  "henkilotunnus",
		"Henkilötunnus":  "henkilotunnus",
		"personnummer":   "personnummer",
		"Åkerström":      "akerstrom",
		"Ærø":            "aero",
		"Øresund":        "oresund",
		"Numer PESEL:":   "numer pesel",
		"Łódź":           "lodz",
		"zażółć":         "zazolc",
		"ĄĆĘŁŃÓŚŹŻ":      "acelnoszz",
		"İstanbul":       "istanbul",
		"ISPARTA ılık":   "isparta ilik",
		"Kimlik No":      "kimlik no",
		"ΑΦΜ":            "αφμ",
		"Φορολογικός":    "φορολογικοσ", // final sigma is sigma
		"ΆΈΉΊΌΎΏ":        "αεηιουω",
		"ΟΔΟΣ":           "οδοσ",
		"οδός":           "οδοσ",
		"école":         "ecole", // decomposed é
		"steuer_id":      "steuer id",
		"  Steuer--ID  ": "steuer id",
		"":               "",
	} {
		if got := Fold(in); got != want {
			t.Errorf("Fold(%q) = %q, want %q", in, got, want)
		}
	}
}

// Keyword lists per language: the same keyword is found with and without accents and in any case.
func TestNearLanguages(t *testing.T) {
	const value = "12345678901"
	for _, tc := range []struct {
		lang    string
		keyword string
		texts   []string
	}{
		{"de", "Steuer-ID", []string{"Steuer-ID: ", "steuer-id ", "STEUER-ID ", "Steuer ID ", "steuer_id="}},
		{"de ß", "Straße", []string{"Straße ", "STRASSE ", "strasse ", "STRAẞE "}},
		{"de ü", "Führerschein", []string{"Führerschein ", "FÜHRERSCHEIN ", "fuhrerschein "}},
		{"fr", "numéro de sécurité sociale", []string{"Numéro de sécurité sociale ", "NUMERO DE SECURITE SOCIALE ", "numero de securite sociale :"}},
		{"es", "documento nacional de identidad", []string{"Documento Nacional de Identidad: ", "DOCUMENTO NACIONAL DE IDENTIDAD "}},
		{"es ñ", "año", []string{"AÑO ", "ano "}},
		{"it", "codice fiscale", []string{"Codice Fiscale: ", "CODICE FISCALE "}},
		{"pl", "numer PESEL", []string{"Numer PESEL: ", "NUMER PESEL ", "numer pesel "}},
		{"pl letters", "łódź", []string{"Łódź ", "LODZ ", "lodz "}},
		{"pl accents", "Żółć", []string{"żółć ", "ZOLC "}},
		{"fi", "henkilötunnus", []string{"Henkilötunnus: ", "HENKILÖTUNNUS ", "henkilotunnus "}},
		{"sv", "personnummer", []string{"Personnummer: ", "PERSONNUMMER "}},
		{"sv å ä ö", "födelsedag å", []string{"Födelsedag å ", "FODELSEDAG A "}},
		{"da", "cpr-nummer", []string{"CPR-nummer ", "cpr nummer "}},
		{"no ø", "fødselsnummer", []string{"Fødselsnummer ", "FØDSELSNUMMER ", "fodselsnummer "}},
		{"tr", "kimlik numarası", []string{"Kimlik Numarası: ", "KİMLİK NUMARASI ", "kimlik numarasi "}},
		{"tr dotted", "İşlem", []string{"işlem ", "ISLEM ", "İŞLEM "}},
		{"el", "φορολογικός αριθμός", []string{"Φορολογικός Αριθμός ", "ΦΟΡΟΛΟΓΙΚΟΣ ΑΡΙΘΜΟΣ ", "φορολογικος αριθμος "}},
		{"el sigma", "οδός", []string{"ΟΔΟΣ ", "οδός ", "οδος "}},
		{"nl", "burgerservicenummer", []string{"Burgerservicenummer ", "BURGERSERVICENUMMER "}},
		{"cs", "rodné číslo", []string{"Rodné číslo: ", "RODNE CISLO ", "rodne cislo "}},
	} {
		m := New([]string{"unrelated words"}, []string{tc.keyword})
		for _, kw := range tc.texts {
			text := "x " + kw + value + " y"
			start := strings.Index(text, value)
			ok, got, _ := m.Near(text, start, start+len(value), 0)
			if !ok || got != tc.keyword {
				t.Errorf("%s: Near(%q) = %v %q", tc.lang, text, ok, got)
			}
			// the keyword after the value
			text = "x " + value + " " + kw + "y"
			ok, got, _ = m.Near(text, 2, 2+len(value), 0)
			if !ok || got != tc.keyword {
				t.Errorf("%s: after: Near(%q) = %v %q", tc.lang, text, ok, got)
			}
		}
	}
}

func TestNearWholeWordAndLine(t *testing.T) {
	m := New([]string{"id", "tax id", "dni"})
	const v = "36574261809"
	for _, tc := range []struct {
		name, text string
		want       bool
		kw         string
		dist       int
	}{
		{"word", "my id is " + v, true, "id", 4},
		{"adjacent separator", "dni:" + v, true, "dni", 1},
		{"substring of a word", "valid is " + v, false, "", 0},
		{"prefix of a word", "identity is " + v, false, "", 0},
		{"touching the value", "dni" + v, false, "", 0},
		{"longest nearest wins", "tax id and id " + v, true, "id", 1},
		{"other line", "id\n" + v, false, "", 0},
		{"crlf", "id\r\n" + v, false, "", 0},
		{"keyword after", v + " dni", true, "dni", 1},
		{"keyword after other line", v + "\ndni", false, "", 0},
		{"inside the value only", "x " + v, false, "", 0},
	} {
		start := strings.Index(tc.text, v)
		ok, kw, dist := m.Near(tc.text, start, start+len(v), 0)
		if ok != tc.want || kw != tc.kw || dist != tc.dist {
			t.Errorf("%s: Near = %v %q %d, want %v %q %d", tc.name, ok, kw, dist, tc.want, tc.kw, tc.dist)
		}
	}
}

func TestNearWindow(t *testing.T) {
	m := New([]string{"dni"})
	const v = "36574261809"
	pad := func(n int) string { return strings.Repeat("a", n-1) + " " }
	// 20 bytes of text between the keyword and the value
	text := "dni " + pad(19) + v
	start := strings.Index(text, v)
	if ok, _, d := m.Near(text, start, start+len(v), 0); !ok || d != 20 {
		t.Errorf("default window: ok = %v, distance = %d", ok, d)
	}
	if ok, _, _ := m.Near(text, start, start+len(v), 10); ok {
		t.Error("window 10 must not reach 20 bytes back")
	}
	if ok, _, _ := m.Near(text, start, start+len(v), 20); !ok {
		t.Error("window 20 reaches the keyword")
	}
	// after the value only half of the window counts
	text = v + " " + pad(30) + "dni"
	if ok, _, _ := m.Near(text, 0, len(v), 40); ok {
		t.Error("keyword 32 bytes after, window 40 gives 20 after")
	}
	if ok, _, _ := m.Near(text, 0, len(v), 80); !ok {
		t.Error("window 80 gives 40 bytes after")
	}
}

func TestNearN(t *testing.T) {
	m := New([]string{"steuer-id", "tax id", "ust"})
	const v = "36574261809"
	text := "Steuer-ID Tax ID " + v
	start := strings.Index(text, v)
	if ok, _, _ := m.NearN(text, start, start+len(v), 0, 2); !ok {
		t.Error("two distinct keywords not counted")
	}
	text = "Steuer-ID Steuer-ID " + v
	start = strings.Index(text, v)
	if ok, _, _ := m.NearN(text, start, start+len(v), 0, 2); ok {
		t.Error("the same keyword twice counts once")
	}
}

func TestMatchName(t *testing.T) {
	m := New([]string{"steuer-id", "tax id", "dni"}, []string{"Numéro de sécu"})
	for name, want := range map[string]bool{
		"steuer_id":        true,
		"Steuer-ID":        true,
		"steuerId":         true,
		"STEUER_ID":        true,
		"steuerid":         true,
		"customer.tax_id":  true,
		"taxId":            true,
		"employee_dni":     true,
		"numero_de_secu":   true,
		"Numéro de sécu":   true,
		"order":            false,
		"valid":            false,
		"dnis":             false,
		"":                 false,
		"id":               false,
		"steuer":           false,
		"taxonomy_id_list": false,
	} {
		if _, ok := m.MatchName(name); ok != want {
			t.Errorf("MatchName(%q) = %v, want %v", name, ok, want)
		}
	}
	if kw, _ := m.MatchName("employee_dni"); kw != "dni" {
		t.Errorf("keyword = %q", kw)
	}
}

func TestEmptyAndEdges(t *testing.T) {
	m := New()
	if ok, _, _ := m.Near("dni 123", 4, 7, 0); ok {
		t.Error("an empty matcher found something")
	}
	m = New([]string{"dni", "a"}) // a one byte keyword is dropped
	if m.Len() != 1 {
		t.Errorf("Len = %d", m.Len())
	}
	for _, c := range [][3]int{{-1, 3, 0}, {2, 1, 0}, {0, 99, 0}, {0, 0, 0}} {
		m.Near("dni 123", c[0], c[1], c[2]) // must not panic
	}
	// multi-byte characters around the window edge
	text := strings.Repeat("é", 40) + " 123456789"
	start := strings.Index(text, "123456789")
	m.Near(text, start, start+9, 0)
}
