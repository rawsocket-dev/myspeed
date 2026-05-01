// Package clientip resolves a request's originating IP address, honoring
// X-Forwarded-For per the leftmost-wins convention unless the operator has
// disabled it.
package clientip

import (
	"net"
	"net/http"
	"strings"
)

// Resolve returns the client IP for r. If ignoreXFF is true or no
// X-Forwarded-For is present, falls back to RemoteAddr (host portion).
// Returns the raw RemoteAddr if it cannot be split.
func Resolve(r *http.Request, ignoreXFF bool) string {
	if !ignoreXFF {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			// Leftmost is the original client; proxies append.
			if idx := strings.IndexByte(xff, ','); idx >= 0 {
				return strings.TrimSpace(xff[:idx])
			}
			return strings.TrimSpace(xff)
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
