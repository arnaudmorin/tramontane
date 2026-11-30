package main

import (
	"strings"
	"testing"
)

const sample = `---
version: '2.0'

create_vm:
  description: Simple workflow example
  type: direct
  input:
    - vm_name
    - image_ref
  tasks:
    create_server:
      action: nova.servers_create name=<% $.vm_name %>
      publish:
        vm_id: <% task().result.id %>
      on-success:
        - wait_for_instance
      on-error:
        - fail msg="boom"
    wait_for_instance:
      action: nova.servers_find id=<% $.vm_id %> status='ACTIVE'
      retry:
        delay: 5
        count: 15
      on-complete:
        - zz_last: <% $.vm_id != null %>
    zz_last:
      action: std.echo output="on"
      input:
        script: |
          echo 1
          echo 2
`

func TestRoundTrip(t *testing.T) {
	js, err := YAMLToJSON([]byte(sample))
	if err != nil {
		t.Fatal(err)
	}
	s := string(js)
	if !strings.HasPrefix(s, `{"version":"2.0","create_vm":{"description"`) {
		t.Fatalf("order not kept: %s", s)
	}
	if strings.Index(s, "create_server") > strings.Index(s, "zz_last") {
		t.Fatalf("task order not kept: %s", s)
	}
	y, err := JSONToYAML(js)
	if err != nil {
		t.Fatal(err)
	}
	out := string(y)
	for _, want := range []string{
		`version: "2.0"`,
		"retry:\n        delay: 5\n        count: 15",
		"script: |\n",
		"- zz_last: <% $.vm_id != null %>",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
	js2, err := YAMLToJSON(y)
	if err != nil {
		t.Fatal(err)
	}
	if string(js2) != s {
		t.Fatalf("round trip mismatch:\n%s\n%s", s, js2)
	}
}

func TestInvalidYAML(t *testing.T) {
	if _, err := YAMLToJSON([]byte("a: [b")); err == nil {
		t.Fatal("expected error")
	}
}

func TestYAMLToJSONAliasBomb(t *testing.T) {
	bomb := "a: &a [x, x, x, x, x, x, x, x, x, x]\n"
	prev := "a"
	for _, n := range []string{"b", "c", "d", "e", "f", "g", "h", "i"} {
		bomb += n + ": &" + n + " [*" + prev + ", *" + prev + ", *" + prev + ", *" + prev + ", *" + prev + ", *" + prev + ", *" + prev + ", *" + prev + ", *" + prev + ", *" + prev + "]\n"
		prev = n
	}
	if _, err := YAMLToJSON([]byte(bomb)); err == nil || !strings.Contains(err.Error(), "too large") {
		t.Fatalf("expected a size error, got %v", err)
	}
}
