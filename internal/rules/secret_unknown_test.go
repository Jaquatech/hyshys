package rules

import (
	"encoding/base64"
	"strings"
	"testing"
)

// All values are invented.

func secretRules(t *testing.T, names ...string) []Rule {
	t.Helper()
	var out []Rule
	for _, n := range names {
		found := false
		for _, r := range Builtin() {
			if r.Name == n {
				out = append(out, r)
				found = true
			}
		}
		if !found {
			t.Fatalf("no built-in %s", n)
		}
	}
	return out
}

// preBuiltin is Builtin() without the post rules.
func preBuiltin() []Rule {
	var out []Rule
	for _, r := range Builtin() {
		if r.Stage != StagePost {
			out = append(out, r)
		}
	}
	return out
}

func TestSecretUnknownFound(t *testing.T) {
	cases := []struct{ text, want string }{
		{"token: 8fK2mQz9XvB4nL7pR1sT", "8fK2mQz9XvB4nL7pR1sT"},
		{"Authorization: Bearer Zq7LmP2xN8vK4tR9wY3cB6hJ", "Zq7LmP2xN8vK4tR9wY3cB6hJ"},
		{"Tässä on avain Q9xW3mT7pL2vK8nR4zB6yHdF1g", "Q9xW3mT7pL2vK8nR4zB6yHdF1g"},
		{"Der Schlüssel lautet w4Kp9Zx2Lm7Qv3Nt8Rb5Yc", "w4Kp9Zx2Lm7Qv3Nt8Rb5Yc"},
		{"export KEY=sk_live_4eC39HqLyjWDarjtT1zdp7dc", "sk_live_4eC39HqLyjWDarjtT1zdp7dc"},
		{"my token glpat-xY7aB3dE9fG2hJ5kL8mN", "glpat-xY7aB3dE9fG2hJ5kL8mN"},
		{"the secret is kP8vXm2QzR7tLw4NbY9cJd3HfG6sAe1U/Zq5Vx0W", "kP8vXm2QzR7tLw4NbY9cJd3HfG6sAe1U/Zq5Vx0W"},
	}
	for _, name := range []string{"secret_unknown", "secret_unknown_any"} {
		for _, c := range cases {
			got := Find(c.text, secretRules(t, name))
			if len(got) != 1 || got[0].Value != c.want || got[0].Label != "SECRET" {
				t.Errorf("%s %q: got %v", name, c.text, values(got))
			}
		}
	}
}

func TestSecretUnknownLooseOnly(t *testing.T) {
	text := "result was Xk9Lm2Pq7Rt4Vw8Zb3Nc5 here"
	if got := Find(text, secretRules(t, "secret_unknown")); len(got) != 0 {
		t.Fatalf("strict found %v", values(got))
	}
	if got := Find(text, secretRules(t, "secret_unknown_any")); len(got) != 1 {
		t.Fatalf("loose found %v", values(got))
	}
}

var secretNegatives = []string{
	"token: 123e4567-e89b-12d3-a456-426614174000",
	"id 123e4567-e89b-12d3-a456-426614174000",
	"commit 3b18e512dba79e4c8300dd08aeb37f8e728b8dad",
	"hash e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
	"call getUserByIdentifierAndTenant now",
	"class HttpRequestHandlerFactory extends",
	"my_variable_name_for_the_total",
	"open /usr/local/share/documentation/index",
	"see www.example.com/documents/annual-report",
	// long words and surnames
	"internationalization responsibilities Zusammenarbeitsvereinbarung Donaudampfschifffahrtsgesellschaft",
	"tietokoneohjelmisto epäjärjestelmällisyys kokonaisvaltaisesti Mäkelä-Lehtonen",
	"anticonstitutionnellement développement Montmorency-Beaufort",
	"electroencefalografista desarrollo responsabilidad Fernández-Villaverde",
	"costituzionalmente rappresentativamente Montecuccoli",
	"vertegenwoordigingsorganen ontwikkelingssamenwerking Vandenbroucke",
	"nieprzeciwdziałającego przedsiębiorczość Przybyszewski-Wiśniewska",
	"institutionalisering sammanfattningsvis Wallenstierna-Bergström",
	"desenvolvimento responsabilidades Albuquerque-Nascimento",
	"nejnezdolnější zodpovědnostmi Novotná-Svobodová",
	"megszentségteleníthetetlenségeitekért Szentmihályi-Kovács",
}

func TestSecretUnknownNotFound(t *testing.T) {
	for _, name := range []string{"secret_unknown", "secret_unknown_any"} {
		for _, text := range secretNegatives {
			// with and without a key word in front (a hash after a key word is flagged: a known limit)
			ins := []string{text, "key " + text}
			if strings.Contains(text, "commit") || strings.Contains(text, "hash") {
				ins = ins[:1]
			}
			for _, in := range ins {
				if got := Find(in, secretRules(t, name)); len(got) != 0 {
					t.Errorf("%s %q: found %v", name, in, values(got))
				}
			}
		}
	}
}

func TestSecretUnknownHexWithCue(t *testing.T) {
	text := "key: 3b18e512dba79e4c8300dd08aeb37f8e728b8dad"
	if got := Find(text, secretRules(t, "secret_unknown")); len(got) != 1 {
		t.Fatalf("hex after a key word: got %v", values(got))
	}
}

func TestSecretUnknownBase64(t *testing.T) {
	enc := base64.StdEncoding.EncodeToString([]byte("the database password is swordfish"))
	enc = strings.TrimRight(enc, "=")
	for _, name := range []string{"secret_unknown", "secret_unknown_any"} {
		got := Find("blob "+enc+" end", secretRules(t, name))
		if len(got) != 1 || got[0].Value != enc {
			t.Errorf("%s: got %v", name, values(got))
		}
	}
	// short readable text is not enough
	short := strings.TrimRight(base64.StdEncoding.EncodeToString([]byte("hello world")), "=")
	if base64Text(short) {
		t.Errorf("short base64 accepted as readable")
	}
	if base64Text("internationalization") || base64Text("Zusammenarbeitsvereinbarung") {
		t.Errorf("a long word accepted as readable base64")
	}
}

func TestSecretUnknownSkipsAccepted(t *testing.T) {
	text := `api_key = "sk-Zq7LmP2xN8vK4tR9wY3cB6hJ"`
	rs := append(secretRules(t, "secret_unknown", "secret_unknown_any"), Builtin()[:7]...)
	got := Find(text, rs)
	for _, m := range got {
		if m.Rule == "secret_unknown" || m.Rule == "secret_unknown_any" {
			t.Fatalf("examined again: %+v", m)
		}
	}
	if len(got) == 0 {
		t.Fatal("pre rules found nothing")
	}
}

func TestSecretUnknownPlaceholder(t *testing.T) {
	text := "token <PRIVATE_KEY_1> and [BUSINESS_ID_12] and BUSINESS_ID_12"
	if got := Find(text, secretRules(t, "secret_unknown_any")); len(got) != 0 {
		t.Fatalf("placeholder found: %v", values(got))
	}
}

func TestSecretUnknownAllowlist(t *testing.T) {
	text := "token: 8fK2mQz9XvB4nL7pR1sT"
	rs := WithAllowlist(secretRules(t, "secret_unknown"), []string{"8fK2mQz9XvB4nL7pR1sT"})
	if got := Find(text, rs); len(got) != 0 {
		t.Fatalf("allowed value found: %v", values(got))
	}
}

func TestSecretUnknownTrimsEdges(t *testing.T) {
	got := Find("token: ..8fK2mQz9XvB4nL7pR1sT.", secretRules(t, "secret_unknown"))
	if len(got) != 1 || got[0].Value != "8fK2mQz9XvB4nL7pR1sT" {
		t.Fatalf("got %v", values(got))
	}
}

// st04b: a password with symbols is masked whole. Values are invented.
func TestSecretUnknownSymbols(t *testing.T) {
	cases := []struct{ text, want string }{
		{"password for the test box is Xq7#vR2mKp9zLw4T", "Xq7#vR2mKp9zLw4T"},
		{"password: Xq7#vR2mKp9zLw4T!", "Xq7#vR2mKp9zLw4T!"},
		{"password: **Xq7#vR2mKp9zLw4T**", "Xq7#vR2mKp9zLw4T"},
	}
	for _, name := range []string{"secret_unknown", "secret_unknown_any"} {
		for _, c := range cases {
			got := Find(c.text, secretRules(t, name))
			if len(got) != 1 || got[0].Value != c.want {
				t.Errorf("%s %q: got %v", name, c.text, values(got))
			}
		}
	}
}

func TestSecretUnknownSymbolsLooseOnly(t *testing.T) {
	text := "backup value Zt8qLm3VxR6nPw2KjH5d"
	if got := Find(text, secretRules(t, "secret_unknown_any")); len(got) != 1 {
		t.Errorf("loose: got %v", values(got))
	}
	if got := Find(text, secretRules(t, "secret_unknown")); len(got) != 0 {
		t.Errorf("strict: got %v", values(got))
	}
}

func TestSecretUnknownSymbolsNegatives(t *testing.T) {
	texts := []string{
		"This is **important** to know",
		"# Documentation heading",
		"Tämä on tavallinen suomenkielinen lause, jossa ei ole mitään salaista!",
		"Please remember to internationalize everything carefully!",
		"commit 3b18e512dba79e4c8300dd08aeb37f8e728b8dad",
	}
	for _, name := range []string{"secret_unknown", "secret_unknown_any"} {
		for _, text := range texts {
			if got := Find(text, secretRules(t, name)); len(got) != 0 {
				t.Errorf("%s %q: found %v", name, text, values(got))
			}
		}
	}
}

func TestSecretUnknownSymbolsAccepted(t *testing.T) {
	text := "mail jane.doe@example.com#Xq7vR2mKp9zLw4T end"
	rs := append(secretRules(t, "secret_unknown_any"), Builtin()[:1]...)
	for _, m := range Find(text, rs) {
		if m.Rule == "secret_unknown_any" && strings.Contains(m.Value, "example.com") {
			t.Fatalf("accepted email matched again: %+v", m)
		}
	}
}

// secretProse is multilingual prose without secrets, about 1 MB when repeated.
const secretProse = "The responsibilities of the international organization were reviewed. " +
	"Tietokoneohjelmistojen kehittäminen vaatii kokonaisvaltaista suunnittelua. " +
	"Die Zusammenarbeit zwischen den Abteilungen wurde verbessert. " +
	"Le développement économique nécessite une collaboration internationale. " +
	"La responsabilidad administrativa corresponde a los departamentos. " +
	"Lo sviluppo infrastrutturale richiede una pianificazione costituzionale. " +
	"Przedsiębiorczość i odpowiedzialność są podstawą rozwoju. " +
	"Utvecklingssamarbetet mellan myndigheterna förbättrades avsevärt. " +
	"A responsabilidade profissional exige desenvolvimento contínuo. "

func benchSecret(b *testing.B, name string) {
	rs := []Rule{}
	for _, r := range Builtin() {
		if r.Name == name {
			rs = append(rs, r)
		}
	}
	text := repeatTo(secretProse, 1<<20)
	Find("token: 8fK2mQz9XvB4nL7pR1sT", rs) // load the vocabulary outside the timing
	b.SetBytes(int64(len(text)))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		Find(text, rs)
	}
}

func BenchmarkSecretUnknown1MB(b *testing.B)    { benchSecret(b, "secret_unknown") }
func BenchmarkSecretUnknownAny1MB(b *testing.B) { benchSecret(b, "secret_unknown_any") }
