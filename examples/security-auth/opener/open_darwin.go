package main

import "os/exec"

func openBrowser(url string) bool {
	return exec.Command("/usr/bin/open", url).Run() == nil
}
