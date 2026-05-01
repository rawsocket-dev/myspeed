package server

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestStaticServesIndex(t *testing.T) {
	h := Static()

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "speedtest") {
		t.Errorf("body missing app marker: %q", rec.Body.String())
	}
}

func TestStaticSPAFallback(t *testing.T) {
	h := Static()

	// SPA route — file doesn't exist on disk but should fall back to index.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/r/some-public-id", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d, want 200 (SPA fallback)", rec.Code)
	}
}
