package measure

import (
	"io"
	"net/http"
	"strconv"
)

// DownConfig configures the Down handler.
type DownConfig struct {
	MaxBytes int64 // hard cap for the bytes parameter
}

// downBuf is a process-wide pre-allocated zero buffer the Down handler reads
// from. 64 KiB matches typical socket buffer sizes — large enough that
// per-write overhead is negligible, small enough to share across handlers.
var downBuf = make([]byte, 64*1024)

// zeroReader streams zeros indefinitely. io.CopyN bounds the total bytes
// written, so this never blocks on EOF.
type zeroReader struct{}

func (zeroReader) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 0
	}
	return len(p), nil
}

// Down returns a handler that streams `bytes` zero bytes for download
// throughput measurement.
func Down(cfg DownConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := r.URL.Query().Get("bytes")
		if raw == "" {
			http.Error(w, "missing bytes parameter", http.StatusBadRequest)
			return
		}
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			http.Error(w, "bytes must be an integer", http.StatusBadRequest)
			return
		}
		if n < 0 {
			http.Error(w, "bytes must be >= 0", http.StatusBadRequest)
			return
		}
		if n > cfg.MaxBytes {
			http.Error(w, "bytes exceeds limit", http.StatusBadRequest)
			return
		}

		commonHeaders(w)
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
		w.WriteHeader(http.StatusOK)

		// Stream from a single shared zero source. CopyBuffer reuses downBuf
		// to avoid per-request allocation.
		_, _ = io.CopyBuffer(w, io.LimitReader(zeroReader{}, n), downBuf)
	})
}
