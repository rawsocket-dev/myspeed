package measure

import (
	"errors"
	"io"
	"net/http"
)

// UpConfig configures the Up handler.
type UpConfig struct {
	MaxBytes int64
}

// Up returns a handler that reads and discards the request body up to
// MaxBytes, returning 204. Bodies that exceed MaxBytes return 413.
func Up(cfg UpConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// commonHeaders writes to the header map only; WriteHeader is not called
		// until http.Error (on failure) or w.WriteHeader (on success), so the
		// CORS/Cache-Control headers correctly carry through both paths.
		commonHeaders(w)

		body := http.MaxBytesReader(w, r.Body, cfg.MaxBytes)
		_, err := io.Copy(io.Discard, body)
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				http.Error(w, "body too large", http.StatusRequestEntityTooLarge)
				return
			}
			// Any other read error is logged at debug elsewhere; treat as 400.
			http.Error(w, "read body: "+err.Error(), http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
