package measure

import (
	"net/http/httptest"
	"strconv"
	"testing"
)

func TestDown_RespectsBytes(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1 << 20})

	for _, n := range []int64{0, 1, 1024, 100_000} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/__down?bytes="+strconv.FormatInt(n, 10), nil)
		h.ServeHTTP(rec, req)

		if rec.Code != 200 {
			t.Fatalf("bytes=%d: status=%d", n, rec.Code)
		}
		if int64(rec.Body.Len()) != n {
			t.Errorf("bytes=%d: body len=%d", n, rec.Body.Len())
		}
		if cl := rec.Header().Get("Content-Length"); cl != strconv.FormatInt(n, 10) {
			t.Errorf("bytes=%d: content-length=%q", n, cl)
		}
	}
}

func TestDown_RejectsBadInput(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1024})

	cases := map[string]string{
		"missing":     "/__down",
		"non-numeric": "/__down?bytes=abc",
		"negative":    "/__down?bytes=-5",
		"too-big":     "/__down?bytes=99999",
	}
	for name, url := range cases {
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest("GET", url, nil)
			h.ServeHTTP(rec, req)
			if rec.Code != 400 {
				t.Errorf("status=%d, want 400; body=%s", rec.Code, rec.Body.String())
			}
		})
	}
}

func TestDown_HasCFHeaders(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1 << 20})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__down?bytes=10", nil)
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Server-Timing"); got != "cfRequestDuration;dur=0" {
		t.Errorf("Server-Timing=%q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control=%q", got)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Errorf("CORS: got %q, want *", got)
	}
}

func TestDown_400_HasCORS(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1 << 20})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__down", nil) // no bytes param
	h.ServeHTTP(rec, req)
	if rec.Code != 400 {
		t.Fatalf("status=%d, want 400", rec.Code)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Errorf("CORS on 400: got %q, want *", got)
	}
}
