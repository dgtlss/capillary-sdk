package main

import (
	"syscall"
	"unsafe"
)

func openBrowser(url string) bool {
	shell := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	address, err := syscall.UTF16PtrFromString(url)
	if err != nil {
		return false
	}
	result, _, _ := shell.Call(0, 0, uintptr(unsafe.Pointer(address)), 0, 0, 1)
	return int(result) > 32
}
