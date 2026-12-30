package main

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestPortcheckRejectsProductionSelector(t *testing.T) {
	p := filepath.Join(t.TempDir(), "selector.yaml")
	if err := os.WriteFile(p, []byte("config_center:\n  environment: prod\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := check("source", p); err == nil {
		t.Fatal("production selector accepted")
	}
	if err := os.WriteFile(p, []byte("config_center:\n  environment: dev\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := check("source", p); err != nil {
		t.Fatal(err)
	}
}
func TestPortcheckReadsActualAddressWithoutTouchingOccupant(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	p := filepath.Join(t.TempDir(), "local.yaml")
	if err = os.WriteFile(p, []byte("server:\n  addr: "+l.Addr().String()+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = check("file", p); err == nil {
		t.Fatal("occupied port accepted")
	}
	second, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal("occupant unexpectedly stopped:", err)
	}
	second.Close()
}
