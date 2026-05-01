package measure

import (
	"io"
	"net/http"
	"strconv"
	"sync"
)

// DownConfig configures the Down handler.
type DownConfig struct {
	MaxBytes int64 // hard cap for the bytes parameter
}

// downBufPool provides 64 KiB scratch buffers to the Down handler. io.CopyBuffer
// uses the buffer as read-into scratch, so each concurrent request needs its own.
var downBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, 64*1024)
		return &buf
	},
}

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
		// commonHeaders writes to the header map only; WriteHeader is not called
		// until http.Error (on failure) or w.WriteHeader (on success), so the
		// CORS/Cache-Control headers correctly carry through both paths.
		commonHeaders(w)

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

		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
		w.WriteHeader(http.StatusOK)

		// Each request gets its own buffer from the pool so concurrent requests
		// do not race on the same backing array.
		bufPtr := downBufPool.Get().(*[]byte)
		defer downBufPool.Put(bufPtr)
		_, _ = io.CopyBuffer(w, io.LimitReader(zeroReader{}, n), *bufPtr)
	})
}
