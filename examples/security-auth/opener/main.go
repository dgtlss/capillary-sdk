// The app can select a one-use ticket, never a target URL, path or program.
package main

import (
	"encoding/json"
	"io"
	"os"
	"regexp"
)

const host = "login.example.com"

var ticketPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

func target(input io.Reader) string {
	var request struct{ Host, Ticket string }
	decoder := json.NewDecoder(input)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || decoder.Decode(new(any)) != io.EOF ||
		request.Host != host || !ticketPattern.MatchString(request.Ticket) {
		return ""
	}
	return "https://" + host + "/desktop/open/" + request.Ticket
}

func main() {
	url := target(os.Stdin)
	if url == "" || !openBrowser(url) {
		os.Exit(1)
	}
	json.NewEncoder(os.Stdout).Encode(true)
}
