package measure

import "net/http"

// commonHeaders sets the headers @cloudflare/speedtest expects on measurement
// endpoints, plus permissive CORS.
func commonHeaders(w http.ResponseWriter) {
	w.Header().Set("Server-Timing", "cfRequestDuration;dur=0")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "*")
	w.Header().Set("Access-Control-Expose-Headers", "Server-Timing")
}

// Ping returns a handler that responds 204 No Content with the headers
// @cloudflare/speedtest expects, used for idle latency measurement.
func Ping() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)
		w.WriteHeader(http.StatusNoContent)
	})
}
