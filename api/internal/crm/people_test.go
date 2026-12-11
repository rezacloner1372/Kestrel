package crm

import "testing"

func TestBlankName(t *testing.T) {
	for _, value := range []string{".", "-", "—", "", "  ", ".."} {
		if !blankName(value) {
			t.Errorf("%q should be blank", value)
		}
	}
	for _, value := range []string{"Sara", "سارا", "ali 1"} {
		if blankName(value) {
			t.Errorf("%q should be a name", value)
		}
	}
}
