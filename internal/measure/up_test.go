package measure

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestUp_DiscardsBody(t *testing.T) {
	h := Up(UpConfig{MaxBytes: 1 << 20})

	body := bytes.Repeat([]byte("A"), 50_000)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/__up", bytes.NewReader(body))
	h.ServeHTTP(rec, req)

	if rec.Code != 204 {
		t.Errorf("status=%d, want 204; body=%s", rec.Code, rec.Body.String())
	}
}

func TestUp_RejectsOversize(t *testing.T) {
	h := Up(UpConfig{MaxBytes: 1024})

	body := strings.Repeat("X", 2048)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/__up", strings.NewReader(body))
	h.ServeHTTP(rec, req)

	// Either 400 or 413 is acceptable.
	if rec.Code != 400 && rec.Code != 413 {
		t.Errorf("status=%d, want 400 or 413", rec.Code)
	}
}

func TestUp_HasCFHeaders(t *testing.T) {
	h := Up(UpConfig{MaxBytes: 1 << 20})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/__up", strings.NewReader("x"))
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Server-Timing"); got != "cfRequestDuration;dur=0" {
		t.Errorf("Server-Timing=%q", got)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Errorf("CORS: got %q, want *", got)
	}
}
