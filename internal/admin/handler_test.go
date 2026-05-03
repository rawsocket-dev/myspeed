package admin

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestVerify_CorrectToken(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer secret")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status: got %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if got, want := rec.Header().Get("Content-Type"), "application/json"; got != want {
		t.Errorf("content-type: got %q, want %q", got, want)
	}
}

func TestVerify_WrongToken(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer wrong")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d, want 401", rec.Code)
	}
}

func TestVerify_NoHeader(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d, want 401", rec.Code)
	}
}

func TestVerify_AdminDisabled(t *testing.T) {
	h := New(Config{AdminToken: ""})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer anything")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status: got %d, want 503", rec.Code)
	}
}

func TestVerify_NonBearerScheme(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Basic c2VjcmV0")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d, want 401", rec.Code)
	}
}

func TestIsAdmin_EmptyTokenWithBearer_ReturnsFalse(t *testing.T) {
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer ")
	if isAdmin(req, Config{AdminToken: ""}) {
		t.Fatal("isAdmin returned true with empty AdminToken; this is a latent auth-bypass hazard")
	}
}
