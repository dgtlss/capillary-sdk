package main

import (
	"strings"
	"testing"
)

func TestTarget(t *testing.T) {
	ticket := strings.Repeat("B", 43)
	valid := `{"host":"` + host + `","ticket":"` + ticket + `"}`
	if target(strings.NewReader(valid)) != "https://"+host+"/desktop/open/"+ticket {
		t.Fatal("valid ticket rejected")
	}
	for _, input := range []string{
		"null", valid + "{}", strings.Replace(valid, host, host+".invalid", 1),
		strings.Replace(valid, ticket, "../"+ticket[3:], 1),
		strings.Replace(valid, ticket, ticket+"?url=https://other.invalid", 1),
		strings.Replace(valid, "}", `,"url":"https://other.invalid"}`, 1),
	} {
		if target(strings.NewReader(input)) != "" {
			t.Fatal("accepted unexpected input")
		}
	}
}
