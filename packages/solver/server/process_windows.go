package server

import "syscall"

// running reports whether process `pid` exists. One that has ended still opens while anything holds it,
// so ask whether it has ended. One this user may not open exists.
func running(pid int) bool {
	process, err := syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return err == syscall.ERROR_ACCESS_DENIED
	}
	defer syscall.CloseHandle(process)
	ended, _ := syscall.WaitForSingleObject(process, 0)
	return ended != syscall.WAIT_OBJECT_0
}
