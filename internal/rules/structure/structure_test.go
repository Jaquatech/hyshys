package structure

import (
	"reflect"
	"strings"
	"testing"
)

const v = "36574261809"

// names returns FieldNames for the first occurrence of the value in text.
func names(text string) []string {
	return FieldNames(text, strings.Index(text, v))
}

func TestFieldNames(t *testing.T) {
	for _, tc := range []struct {
		name, text string
		want       []string
	}{
		{"json", `{"steuer_id": "` + v + `"}`, []string{"steuer_id"}},
		{"json no space", `{"steuer_id":"` + v + `"}`, []string{"steuer_id"}},
		{"json number", `{"steuer_id": ` + v + `}`, []string{"steuer_id"}},
		{"json second member", `{"a": "x", "tax id": "` + v + `"}`, []string{"tax id"}},
		{"json escaped", `{\"steuer_id\": \"` + v + `\"}`, []string{"steuer_id"}},
		{"json inside a string", `{"body": "{\"steuer_id\": \"` + v + `\"}"}`, []string{"steuer_id"}},
		{"json multi-line", "{\n  \"steuer_id\": \"" + v + "\"\n}", []string{"steuer_id"}},
		{"key equals", "steuer_id=" + v, []string{"steuer_id"}},
		{"key equals spaces", "employee.id = " + v, []string{"employee.id"}},
		{"key colon", "Steuer-ID: " + v, []string{"Steuer-ID"}},
		{"key colon quoted value", "tax_id: '" + v + "'", []string{"tax_id"}},
		{"env style", "export EMPLOYEE_ID=" + v, []string{"EMPLOYEE_ID"}},
		{"unicode key", "Näyttö: " + v, []string{"Näyttö"}},
		{"xml", "<Steuer-ID>" + v + "</Steuer-ID>", []string{"Steuer-ID"}},
		{"xml spaces", "<id> " + v + " </id>", []string{"id"}},
		{"xml attributes", `<field name="x" type="y">` + v + `</field>`, []string{"field"}},
		{"xml namespace", "<ns:TaxId>" + v + "</ns:TaxId>", []string{"TaxId"}},
		{"xml closing tag is no key", "</id>" + v, nil},
		{"xml self closing", "<id/>" + v, nil},
		{"html", "<td>" + v + "</td>", []string{"td"}},
		{"plain text", "Meine Nummer lautet " + v, nil},
		{"sentence with colon far away", "Hinweis: " + strings.Repeat("wort ", 10) + v, nil},
		{"at start", v, nil},
		{"key on another line", "steuer_id=\n" + v, nil},
		{"key too far", `"k": ` + strings.Repeat(" ", 250) + `"` + v, nil},
		{"csv", "Name,Steuer-ID\nMax," + v + "\n", []string{"Steuer-ID"}},
		{"csv last column", "Name,Ort,Steuer-ID\nMax,Wien," + v, []string{"Steuer-ID"}},
		{"csv first column", "Steuer-ID,Name\n" + v + ",Max\n", []string{"Steuer-ID"}},
		{"csv semicolon", "Name;Steuer-ID\nMax;" + v, []string{"Steuer-ID"}},
		{"csv tab", "Name\tSteuer-ID\nMax\t" + v, []string{"Steuer-ID"}},
		{"csv quoted header", "\"Name\",\"Tax, ID\"\n\"Max\"," + v, []string{"Tax, ID"}},
		{"csv quoted comma in row", "Name,Steuer-ID\n\"Max, Jr\"," + v, []string{"Steuer-ID"}},
		{"csv crlf", "Name,Steuer-ID\r\nMax," + v + "\r\n", []string{"Steuer-ID"}},
		{"csv header row itself", "Name,Steuer-ID," + v, nil},
		{"csv rows far down", "Name,Steuer-ID\n" + strings.Repeat("Eva,1\n", 20) + "Max," + v, []string{"Steuer-ID"}},
		{"csv header too far", "Name,Steuer-ID\n" + strings.Repeat("Eva,1\n", 100) + "Max," + v, nil},
		{"markdown", "| Name | Steuer-ID |\n|---|---|\n| Max | " + v + " |", []string{"Steuer-ID"}},
		{"markdown aligned", "| Name | **Steuer-ID** |\n| :--- | ---: |\n| Max | " + v + " |", []string{"Steuer-ID"}},
		{"markdown first column", "| Steuer-ID | Name |\n|---|---|\n| " + v + " | Max |", []string{"Steuer-ID"}},
		{"markdown second row", "| Name | Steuer-ID |\n|---|---|\n| Eva | 1 |\n| Max | " + v + " |", []string{"Steuer-ID"}},
		{"markdown no outer bars", "Name | Steuer-ID\n--- | ---\nMax | " + v, []string{"Steuer-ID"}},
		{"key and header", "Name,Steuer-ID\nMax,id=" + v, []string{"id", "Steuer-ID"}},
	} {
		got := names(tc.text)
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: FieldNames = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestFieldNamesEdges(t *testing.T) {
	for _, start := range []int{-5, 0, 3, 1000} {
		if got := FieldNames("abc", start); got != nil && start != 3 {
			t.Errorf("start %d: %q", start, got)
		}
	}
	// a cut inside a multi-byte character does not break the name
	text := strings.Repeat("ä", 150) + ": " + v
	FieldNames(text, strings.Index(text, v))
}
