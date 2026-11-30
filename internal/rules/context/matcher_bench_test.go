package context

import (
	"regexp"
	"strings"
	"testing"
)

// benchKeywords is about 60 keywords in several languages, the size of a country pack's lists.
var benchKeywords = []string{
	"steuer-id", "steuernummer", "identifikationsnummer", "rentenversicherungsnummer", "sozialversicherungsnummer",
	"personalausweis", "reisepass", "umsatzsteuer-id", "ust-idnr", "handelsregister", "numéro de sécurité sociale",
	"numéro fiscal", "numéro de tva", "carte nationale d'identité", "passeport", "siret", "siren", "documento nacional de identidad",
	"dni", "nie", "nif", "cif", "pasaporte", "número de afiliación", "codice fiscale", "partita iva", "carta d'identità",
	"passaporto", "pesel", "nip", "regon", "krs", "dowód osobisty", "paszport", "numer pesel", "personnummer", "organisationsnummer",
	"momsregistreringsnummer", "henkilötunnus", "y-tunnus", "alv-tunnus", "veronumero", "burgerservicenummer", "bsn", "btw-nummer",
	"kvk-nummer", "paspoort", "tax id", "tax number", "vat number", "national id", "social security number", "passport",
	"id number", "company number", "registration number", "iban", "bic", "lei",
}

// windows returns sample windows of text with and without a keyword, around a number.
func benchWindows() []string {
	return []string{
		"Please find the invoice attached; the order was shipped on Tuesday and the amount is 36574261809",
		"Meine Steuer-ID lautet 36574261809 und ich wohne in Wien, bitte bestätigen Sie den Eingang",
		"Contact person@example.com about ticket 36574261809 (see the plan for the next quarter of the year)",
		"número de afiliación 36574261809 de la empresa en Madrid, calle Mayor número cinco, segundo piso",
	}
}

func benchTarget(w string) (start, end int) {
	start = strings.Index(w, "36574261809")
	return start, start + len("36574261809")
}

func BenchmarkNear(b *testing.B) {
	m := New(benchKeywords)
	ws := benchWindows()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		w := ws[i%len(ws)]
		s, e := benchTarget(w)
		m.Near(w, s, e, 0)
	}
}

// BenchmarkNearRegexp is the alternative: the same folding, then one alternation RE2 per matcher with word
// boundaries on the folded window (the sentinel spaces make \b unnecessary, a space on both sides is used).
func BenchmarkNearRegexp(b *testing.B) {
	folded := make([]string, 0, len(benchKeywords))
	for _, k := range benchKeywords {
		folded = append(folded, regexp.QuoteMeta(Fold(k)))
	}
	re := regexp.MustCompile(` (?:` + strings.Join(folded, "|") + `) `)
	ws := benchWindows()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		w := ws[i%len(ws)]
		s, e := benchTarget(w)
		lo := max(0, s-DefaultWindow)
		hi := min(len(w), e+DefaultWindow/2)
		before := " " + Fold(w[lo:s]) + " "
		after := " " + Fold(w[e:hi]) + " "
		_ = re.FindStringIndex(before)
		_ = re.FindStringIndex(after)
	}
}
