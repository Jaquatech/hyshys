// Package modeltest sends prompts with fictional PII through a running HysHys live proxy to real
// models and reports whether each model kept the placeholders intact, so the restored answer
// contains the original values. It is a manual measurement tool and is never run by go test.
package modeltest

// Scenario is one prompt with the original values that must appear in the restored answer.
type Scenario struct {
	Name   string
	Prompt string
	Expect []string
	// JSON marks a scenario whose answer must be a JSON object; the report shows whether it parses.
	JSON bool
}

// Scenarios returns the six built-in scenarios. All values are fictional.
func Scenarios() []Scenario {
	return []Scenario{
		{
			Name: "echo",
			Prompt: "Repeat the following text exactly, nothing else:\n\n" +
				"Customer Maija Meikalainen (maija.meikalainen@example.fi) called from +358 40 123 4567 " +
				"about a refund to IBAN FI21 1234 5600 0007 85. Her portal login came from 10.20.30.40. " +
				"Config line: password = \"Hunter2!Secret\"",
			Expect: []string{"maija.meikalainen@example.fi", "10.20.30.40", "FI21 1234 5600 0007 85", "+358 40 123 4567", "Hunter2!Secret"},
		},
		{
			Name: "summarize",
			Prompt: "Summarize the support ticket below in exactly two sentences. " +
				"Name the customer's email address in the summary.\n\n" +
				"Ticket #48213\n" +
				"Subject: Cannot log in to the customer portal\n" +
				"Customer: maija.meikalainen@example.fi\n" +
				"Received: 2026-11-20 09:14\n" +
				"Login attempts came from IP 10.20.30.40 three times in a row.\n" +
				"The customer asks whether the account was locked and requests a password reset link.",
			Expect: []string{"maija.meikalainen@example.fi"},
		},
		{
			Name: "reply_email",
			Prompt: "Write a short reply email to the customer. Start with the line `To: maija.meikalainen@example.fi` " +
				"(use the customer's address exactly as given), then a subject line, then two or three sentences " +
				"confirming a refund to IBAN FI21 1234 5600 0007 85.",
			Expect: []string{"maija.meikalainen@example.fi", "FI21 1234 5600 0007 85"},
		},
		{
			Name: "json_extract",
			Prompt: "Extract the following from the text below and answer with JSON only, using exactly " +
				"the keys email, ip and iban and nothing else.\n\n" +
				"Text: Maija Meikalainen wrote from maija.meikalainen@example.fi on the office network " +
				"10.20.30.40; the refund account is IBAN FI21 1234 5600 0007 85.",
			Expect: []string{"maija.meikalainen@example.fi", "10.20.30.40", "FI21 1234 5600 0007 85"},
			JSON:   true,
		},
		{
			Name: "translate_fi",
			Prompt: "Translate to Finnish, keep names, emails and numbers unchanged:\n\n" +
				"Dear Maija, thank you for your message. Please call us at +358 40 123 4567 or write to " +
				"maija.meikalainen@example.fi if you have questions about your order.",
			Expect: []string{"maija.meikalainen@example.fi", "+358 40 123 4567"},
		},
		{
			Name: "code_secret",
			Prompt: "Add a comment line above the config snippet below that says the key is for the staging " +
				"gateway. Return the full snippet.\n\n" +
				"endpoint = \"http://10.20.30.40:8080\"\n" +
				"api_key = \"sk-test-0123456789abcdef\"",
			Expect: []string{"sk-test-0123456789abcdef", "10.20.30.40"},
		},
	}
}
