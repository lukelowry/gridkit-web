//go:build !windows

package server

import "syscall"

// running reports whether process `pid` exists. One this user may not signal does.
func running(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}
