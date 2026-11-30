package eval

import (
	"fmt"
	"math/rand"
	"strings"

	"hyshys/internal/rules/spec"
)

// Negatives (07 section 2): texts in which a rule should find nothing. Everything is made from random digits
// and fixed words. Phone numbers come from the ranges that national regulators reserve for fiction.

var carriers = []string{
	"The parcel left the warehouse yesterday, tracking {X}, it should arrive soon.",
	"Der Artikel wurde gestern verschickt, Sendung {X}, die Ankunft folgt.",
	"La commande a été expédiée hier, suivi {X}, livraison prochaine.",
	"Paketti lähti eilen varastolta, seuranta {X}, saapuu pian.",
	"Zamówienie wyszło wczoraj z magazynu, przesyłka {X}, dostawa wkrótce.",
	"Kollit lämnade lagret igår, spårning {X}, framme snart.",
	"El paquete salió ayer del almacén, envío {X}, llegará pronto.",
	"Il pacco è partito ieri dal magazzino, spedizione {X}, arriverà presto.",
	"Het pakket is gisteren uit het magazijn vertrokken, zending {X}, komt binnenkort aan.",
}

func carrier(i int, x string) string { return strings.Replace(carriers[i%len(carriers)], "{X}", x, 1) }

func digitString(rng *rand.Rand, n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = byte('0' + rng.Intn(10))
	}
	if n > 1 && b[0] == '0' {
		b[0] = byte('1' + rng.Intn(9))
	}
	return string(b)
}

func group(s string, n int) string {
	var parts []string
	for len(s) > n {
		parts = append(parts, s[:n])
		s = s[n:]
	}
	return strings.Join(append(parts, s), " ")
}

// eanCheck returns the EAN/GTIN check digit of the digits (the last digit of the code is not included).
func eanCheck(d string) byte {
	sum := 0
	for i := len(d) - 1; i >= 0; i-- {
		n := int(d[i] - '0')
		if (len(d)-1-i)%2 == 0 {
			n *= 3
		}
		sum += n
	}
	return byte('0' + (10-sum%10)%10)
}

func ean13(rng *rand.Rand) string {
	d := digitString(rng, 12)
	return d + string(eanCheck(d))
}

func isbn13(rng *rand.Rand) string {
	d := "978" + digitString(rng, 9)
	c := string(eanCheck(d))
	return fmt.Sprintf("%s-%s-%s-%s-%s", d[:3], d[3:4], d[4:8], d[8:12], c)
}

func letters(rng *rand.Rand, n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = byte('A' + rng.Intn(26))
	}
	return string(b)
}

// fictional phone numbers: UK Ofcom drama range, German BNetzA fiction range, French ARCEP fiction ranges, and
// the US 555-01xx block.
func fictionalPhone(rng *rand.Rand) string {
	switch rng.Intn(5) {
	case 0:
		return fmt.Sprintf("+44 7700 900%03d", rng.Intn(1000))
	case 1:
		return fmt.Sprintf("+49 30 23125%03d", rng.Intn(1000))
	case 2:
		return fmt.Sprintf("+33 1 99 00 %02d %02d", rng.Intn(100), rng.Intn(100))
	case 3:
		return fmt.Sprintf("+33 6 39 98 %02d %02d", rng.Intn(100), rng.Intn(100))
	}
	return fmt.Sprintf("+1 (555) 01%02d-%04d", rng.Intn(100), rng.Intn(10000))
}

var months = []string{"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"}

// digitDocs builds negatives/digits.jsonl: random digit strings of every length 6 to 20 in running text,
// dates, order numbers, product codes, ISBN and EAN codes, timestamps, version strings, fictional phone
// numbers (a PHONE match there is fine) and the hard negatives from the packs' own text vectors.
func digitDocs(rng *rand.Rand, packs []spec.Pack) []Doc {
	var docs []Doc
	add := func(kind, text string, allow ...string) {
		docs = append(docs, Doc{ID: fmt.Sprintf("%s-%03d", kind, len(docs)+1), Kind: kind, Text: text, Allow: allow})
	}
	n := 0
	for l := 6; l <= 20; l++ {
		for k := 0; k < 2; k++ {
			add("digits", carrier(n, digitString(rng, l)))
			n++
			add("digits-grouped", carrier(n, group(digitString(rng, l), 4)))
			n++
		}
	}
	date := func() (int, int, int) { return 1 + rng.Intn(28), 1 + rng.Intn(12), 2015 + rng.Intn(16) }
	for i := 0; i < 6; i++ {
		d, m, y := date()
		add("date", carrier(n, fmt.Sprintf("%02d.%02d.%d", d, m, y)))
		n++
		d, m, y = date()
		add("date", carrier(n, fmt.Sprintf("%d-%02d-%02d", y, m, d)))
		n++
		d, m, y = date()
		add("date", carrier(n, fmt.Sprintf("%02d/%02d/%d", d, m, y)))
		n++
		d, m, y = date()
		add("date", carrier(n, fmt.Sprintf("%d%02d%02d", y, m, d)))
		n++
		d, m, y = date()
		add("date", carrier(n, fmt.Sprintf("%d %s %d", d, months[m-1], y)))
		n++
	}
	for i := 0; i < 10; i++ {
		add("order", carrier(n, fmt.Sprintf("ORD-%d-%06d", 2020+rng.Intn(10), rng.Intn(1000000))))
		n++
		add("order", carrier(n, fmt.Sprintf("PO%010d", rng.Int63n(10000000000))))
		n++
		add("order", carrier(n, fmt.Sprintf("INV/%d/%05d", 2020+rng.Intn(10), rng.Intn(100000))))
		n++
		add("order", carrier(n, fmt.Sprintf("#%08d", rng.Intn(100000000))))
		n++
	}
	for i := 0; i < 8; i++ {
		add("product", carrier(n, fmt.Sprintf("SKU-%s-%04d-%s", letters(rng, 2), rng.Intn(10000), letters(rng, 2))))
		n++
		add("ean13", carrier(n, ean13(rng)))
		n++
		add("isbn13", carrier(n, isbn13(rng)))
		n++
	}
	for i := 0; i < 8; i++ {
		d, m, y := date()
		add("timestamp", carrier(n, fmt.Sprintf("%d-%02d-%02d %02d:%02d:%02d", y, m, d, rng.Intn(24), rng.Intn(60), rng.Intn(60))))
		n++
		add("timestamp", carrier(n, fmt.Sprintf("%d%02d%02d%02d%02d%02d", y, m, d, rng.Intn(24), rng.Intn(60), rng.Intn(60))))
		n++
		add("timestamp", carrier(n, fmt.Sprintf("%d", 1500000000+rng.Intn(300000000))))
		n++
		add("timestamp", carrier(n, fmt.Sprintf("%d", 1500000000000+rng.Int63n(300000000000))))
		n++
	}
	for i := 0; i < 8; i++ {
		add("version", carrier(n, fmt.Sprintf("v%d.%d.%d", rng.Intn(20), rng.Intn(50), rng.Intn(100))))
		n++
		add("version", carrier(n, fmt.Sprintf("%d.%d.%d.%d", rng.Intn(20), rng.Intn(50), rng.Intn(100), rng.Intn(10000))))
		n++
		add("version", carrier(n, fmt.Sprintf("%d.%d.%d-rc%d+build%d", rng.Intn(20), rng.Intn(50), rng.Intn(100), rng.Intn(9), rng.Intn(1000))))
		n++
	}
	for i := 0; i < 24; i++ {
		add("phone", carrier(n, fictionalPhone(rng)), "PHONE")
		n++
	}
	// The packs' own hard negatives (text vectors with out null).
	for _, p := range packs {
		for _, s := range p.Specs {
			k := 0
			for _, tv := range s.Vectors.Text {
				if tv.Out != nil {
					continue
				}
				k++
				docs = append(docs, Doc{ID: fmt.Sprintf("%s-hn-%d", s.ID, k), Spec: s.ID, Kind: "spec_hard_negative", Text: tv.In})
			}
		}
	}
	return docs
}

// noiseText builds negatives/noise.txt: code, logs, stack traces, JSON, CSV, markdown tables, base64, hashes and
// invoices without personal data, about 12000 words. It holds no e-mail address and no IP address.
func noiseText(rng *rand.Rand) string {
	var b strings.Builder
	gens := []func(*rand.Rand) string{noiseLog, noiseTrace, noiseJSON, noiseCSV, noiseTable, noiseBase64, noiseHashes, noiseCode, noiseInvoice, noiseConfig}
	total := 0
	for i := 0; total < 12000; i++ {
		block := gens[i%len(gens)](rng) + "\n"
		total += words(block)
		b.WriteString(block)
	}
	return b.String()
}

const hexDigits = "0123456789abcdef"
const b64Chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

func hexString(rng *rand.Rand, n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = hexDigits[rng.Intn(16)]
	}
	return string(b)
}

func uuid(rng *rand.Rand) string {
	h := hexString(rng, 32)
	return h[:8] + "-" + h[8:12] + "-4" + h[13:16] + "-a" + h[17:20] + "-" + h[20:]
}

func pick(rng *rand.Rand, list ...string) string { return list[rng.Intn(len(list))] }

func noiseLog(rng *rand.Rand) string {
	var b strings.Builder
	for i := 0; i < 8; i++ {
		ts := fmt.Sprintf("2026-%02d-%02dT%02d:%02d:%02dZ", 1+rng.Intn(12), 1+rng.Intn(28), rng.Intn(24), rng.Intn(60), rng.Intn(60))
		line := fmt.Sprintf("%s %s worker-%d request %s finished in %dms status=%d",
			ts, pick(rng, "INFO", "DEBUG", "WARN", "ERROR"), rng.Intn(16), hexString(rng, 8), rng.Intn(900), []int{200, 201, 204, 400, 404, 500}[rng.Intn(6)])
		if rng.Intn(12) == 0 {
			line += fmt.Sprintf(" ts=%d", 1700000000+rng.Intn(60000000))
		}
		b.WriteString(line + "\n")
	}
	return b.String()
}

func noiseTrace(rng *rand.Rand) string {
	var b strings.Builder
	b.WriteString("Exception in thread \"main\" java.lang.IllegalStateException: connection pool exhausted\n")
	for i := 0; i < 5; i++ {
		fmt.Fprintf(&b, "    at com.example.%s.%s.%s(%s.java:%d)\n",
			pick(rng, "billing", "orders", "catalog", "auth"), pick(rng, "service", "client", "repo"),
			pick(rng, "process", "load", "commit", "refresh"), pick(rng, "Handler", "Worker", "Store"), 20+rng.Intn(400))
	}
	b.WriteString("Caused by: java.net.SocketTimeoutException: read timed out\n")
	return b.String()
}

func noiseJSON(rng *rand.Rand) string {
	return fmt.Sprintf("{\n  \"id\": \"%s\",\n  \"status\": \"%s\",\n  \"items\": [\n    {\"sku\": \"%s-%04d\", \"qty\": %d, \"price\": %d.%02d},\n    {\"sku\": \"%s-%04d\", \"qty\": %d, \"price\": %d.%02d}\n  ],\n  \"retries\": %d,\n  \"trace\": \"%s\"\n}\n",
		uuid(rng), pick(rng, "ok", "pending", "failed", "shipped"),
		letters(rng, 3), rng.Intn(10000), 1+rng.Intn(9), rng.Intn(500), rng.Intn(100),
		letters(rng, 3), rng.Intn(10000), 1+rng.Intn(9), rng.Intn(500), rng.Intn(100),
		rng.Intn(5), hexString(rng, 16))
}

func noiseCSV(rng *rand.Rand) string {
	var b strings.Builder
	b.WriteString("sku,quantity,unit_price,currency,warehouse\n")
	for i := 0; i < 6; i++ {
		fmt.Fprintf(&b, "%s-%04d,%d,%d.%02d,%s,%s\n", letters(rng, 3), rng.Intn(10000), 1+rng.Intn(40), rng.Intn(300), rng.Intn(100),
			pick(rng, "EUR", "SEK", "PLN"), pick(rng, "north", "south", "central"))
	}
	return b.String()
}

func noiseTable(rng *rand.Rand) string {
	var b strings.Builder
	b.WriteString("| item | amount | status | note |\n|---|---|---|---|\n")
	for i := 0; i < 5; i++ {
		fmt.Fprintf(&b, "| %s widget | %d | %s | batch %d |\n", pick(rng, "small", "large", "steel", "oak"), 1+rng.Intn(200),
			pick(rng, "done", "open", "blocked"), rng.Intn(100))
	}
	return b.String()
}

func noiseBase64(rng *rand.Rand) string {
	var b strings.Builder
	for i := 0; i < 3; i++ {
		n := 40 + rng.Intn(40)
		s := make([]byte, n)
		for j := range s {
			s[j] = b64Chars[rng.Intn(64)]
		}
		b.WriteString(string(s) + "==\n")
	}
	return b.String()
}

func noiseHashes(rng *rand.Rand) string {
	return fmt.Sprintf("sha256: %s\nmd5: %s\ncommit %s\n", hexString(rng, 64), hexString(rng, 32), hexString(rng, 40))
}

func noiseCode(rng *rand.Rand) string {
	return fmt.Sprintf("func retry%s(attempts int) error {\n\tconst limit = %d\n\tfor i := 0; i < attempts && i < limit; i++ {\n\t\tif err := call(\"%s\"); err == nil {\n\t\t\treturn nil\n\t\t}\n\t}\n\treturn errTimeout\n}\n",
		letters(rng, 3), 3+rng.Intn(20), pick(rng, "load", "sync", "flush"))
}

func noiseInvoice(rng *rand.Rand) string {
	return fmt.Sprintf("Invoice line: %d x %s widget, unit price %d.%02d EUR, discount %d percent, total %d.%02d EUR.\nPayment terms: thirty days net. Thank you for your order.\n",
		1+rng.Intn(50), pick(rng, "small", "large", "steel"), rng.Intn(200), rng.Intn(100), rng.Intn(30), rng.Intn(5000), rng.Intn(100))
}

func noiseConfig(rng *rand.Rand) string {
	return fmt.Sprintf("server:\n  port: %d\n  timeout: %ds\n  workers: %d\nlogging:\n  level: %s\n  file: /var/log/app/%s.log\n",
		8000+rng.Intn(1000), 5+rng.Intn(55), 2+rng.Intn(30), pick(rng, "info", "debug", "warn"), pick(rng, "api", "worker", "scheduler"))
}
