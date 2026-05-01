package measure

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMeta_JSON(t *testing.T) {
	h := Meta(MetaConfig{Hostname: "speed.example.local", Version: "0.1.0", IgnoreXFF: false})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__meta", nil)
	req.RemoteAddr = "192.0.2.5:5555"
	req.Header.Set("X-Forwarded-For", "203.0.113.7")
	h.ServeHTTP(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status: got %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("content-type: got %q", ct)
	}
	var body struct {
		ClientIP string `json:"clientIp"`
		Hostname string `json:"hostname"`
		Version  string `json:"version"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal: %v; body=%s", err, rec.Body.String())
	}
	if body.ClientIP != "203.0.113.7" {
		t.Errorf("clientIp: got %q, want 203.0.113.7", body.ClientIP)
	}
	if body.Hostname != "speed.example.local" {
		t.Errorf("hostname: got %q", body.Hostname)
	}
	if body.Version != "0.1.0" {
		t.Errorf("version: got %q", body.Version)
	}
}

func TestTrace_CFFormat(t *testing.T) {
	h := Trace(MetaConfig{Hostname: "speed.example.local", Version: "0.1.0", IgnoreXFF: false})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__trace", nil)
	req.RemoteAddr = "192.0.2.5:5555"
	h.ServeHTTP(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status: got %d, want 200", rec.Code)
	}
	ct := rec.Header().Get("Content-Type")
	if !strings.HasPrefix(ct, "text/plain") {
		t.Errorf("content-type: got %q", ct)
	}
	body := rec.Body.String()
	for _, want := range []string{"ip=192.0.2.5", "h=speed.example.local", "ver=0.1.0"} {
		if !strings.Contains(body, want) {
			t.Errorf("body missing %q; body=%s", want, body)
		}
	}
}
