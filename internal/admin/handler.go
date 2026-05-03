// Package admin provides the /api/admin/* HTTP endpoints. Today this is
// just a verify endpoint used by the SPA login form to validate a pasted
// bearer token before storing it. Read paths that expose admin-only fields
// (currently `client_ip`) live in internal/results and check the same
// bearer themselves.
package admin

import (
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strings"
)

// Config is the runtime config the admin handler needs.
type Config struct {
	AdminToken string
}

// New constructs the /api/admin/* HTTP handler.
func New(cfg Config) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /api/admin/verify", verify(cfg))
	return mux
}

func verify(cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if cfg.AdminToken == "" {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "admin disabled"})
			return
		}
		if !isAdmin(r, cfg) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid token"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
}

// isAdmin mirrors the helper in internal/results/handler.go. We duplicate
// six lines instead of factoring a shared package because there are only
// two call sites; we'll factor when there's a third.
func isAdmin(r *http.Request, cfg Config) bool {
	if cfg.AdminToken == "" {
		return false
	}
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return false
	}
	token := strings.TrimPrefix(auth, "Bearer ")
	return subtle.ConstantTimeCompare([]byte(token), []byte(cfg.AdminToken)) == 1
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
