package clientip

import (
	"net/http/httptest"
	"testing"
)

func TestResolve(t *testing.T) {
	cases := []struct {
		name        string
		remoteAddr  string
		xff         string
		ignoreXFF   bool
		want        string
	}{
		{"remote_addr only", "192.0.2.1:5555", "", false, "192.0.2.1"},
		{"xff single", "10.0.0.1:5555", "203.0.113.5", false, "203.0.113.5"},
		{"xff multi takes leftmost", "10.0.0.1:5555", "203.0.113.5, 10.0.0.1, 10.0.0.2", false, "203.0.113.5"},
		{"xff with whitespace", "10.0.0.1:5555", "  203.0.113.5  , 10.0.0.1", false, "203.0.113.5"},
		{"ignore_xff falls back to remote_addr", "10.0.0.1:5555", "203.0.113.5", true, "10.0.0.1"},
		{"empty xff falls back", "10.0.0.1:5555", "", true, "10.0.0.1"},
		{"ipv6 remote_addr", "[2001:db8::1]:5555", "", false, "2001:db8::1"},
		{"malformed remote_addr returns raw", "garbage", "", false, "garbage"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/", nil)
			r.RemoteAddr = tc.remoteAddr
			if tc.xff != "" {
				r.Header.Set("X-Forwarded-For", tc.xff)
			}
			got := Resolve(r, tc.ignoreXFF)
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}
