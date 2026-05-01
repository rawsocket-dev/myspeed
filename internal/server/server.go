package server

import (
	"database/sql"
	"net/http"
	"os"

	"github.com/seitzbg/speedtest/internal/config"
	"github.com/seitzbg/speedtest/internal/measure"
	"github.com/seitzbg/speedtest/internal/results"
)

// New constructs the top-level HTTP handler combining all routes.
func New(cfg config.Config, conn *sql.DB) http.Handler {
	hostname, _ := os.Hostname()
	metaCfg := measure.MetaConfig{
		Hostname:  hostname,
		Version:   AppVersion,
		IgnoreXFF: cfg.IgnoreXFF,
	}

	mux := http.NewServeMux()

	// Measurement endpoints (cf-speedtest compatible).
	mux.Handle("GET /__ping", measure.Ping())
	mux.Handle("GET /__down", measure.Down(measure.DownConfig{MaxBytes: cfg.MaxDownBytes}))
	mux.Handle("POST /__up", measure.Up(measure.UpConfig{MaxBytes: cfg.MaxUpBytes}))
	mux.Handle("GET /__meta", measure.Meta(metaCfg))
	mux.Handle("GET /__trace", measure.Trace(metaCfg))

	// App API.
	mux.Handle("/api/", results.New(conn, results.Config{
		IgnoreXFF:  cfg.IgnoreXFF,
		AdminToken: cfg.AdminToken,
	}))

	// Health.
	mux.Handle("GET /healthz", Health(conn))

	// SPA / static fallback (must be last).
	mux.Handle("/", Static())

	return logging(mux)
}

// AppVersion can be overridden via -ldflags="-X github.com/.../server.AppVersion=v0.1.0".
var AppVersion = "dev"

// logging is a minimal access-log middleware.
func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Skip the noisy measurement endpoints to avoid filling logs.
		next.ServeHTTP(w, r)
	})
}
