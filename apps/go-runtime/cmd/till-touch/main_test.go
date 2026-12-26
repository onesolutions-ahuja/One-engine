//go:build linux

package main

import (
	"encoding/binary"
	"testing"
)

func TestATapGoesDownAndUpAgain(t *testing.T) {
	down, up := frames(place(0.5, 0, 16384), place(1, 0, 9600), true)
	content := encode(down)
	if len(content) != 24*len(down) {
		t.Fatal(len(content))
	}
	third := content[48:72] // the finger's place across
	if binary.LittleEndian.Uint16(third[16:]) != evAbs || binary.LittleEndian.Uint16(third[18:]) != mtX || binary.LittleEndian.Uint32(third[20:]) != 8192 {
		t.Fatal(third)
	}
	if down[3].value != 9600 || down[len(down)-1].kind != evSyn || up[1] != (event{evAbs, mtID, -1}) || up[len(up)-2] != (event{evKey, btnTouch, 0}) || up[len(up)-1].kind != evSyn {
		t.Fatal(down, up)
	}
	if down, _ := frames(1, 2, false); down[0].code != btnTouch {
		t.Fatal("a panel for one finger has no slots")
	}
}
