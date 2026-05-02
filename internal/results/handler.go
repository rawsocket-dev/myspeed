package results

import (
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/seitzbg/speedtest/internal/asn"
	"github.com/seitzbg/speedtest/internal/clientip"
	"github.com/seitzbg/speedtest/internal/db"
)

// Config is the runtime config the handler needs.
type Config struct {
	IgnoreXFF  bool
	AdminToken string      // if empty, client_ip is never exposed
	ASN        *asn.Reader // nil-safe; nil/empty Reader skips ISP enrichment
}

// Handler returns the HTTP handler for /api/results*.
func New(conn *sql.DB, cfg Config) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("POST /api/results", post(conn, cfg))
	mux.Handle("GET /api/results", list(conn, cfg))
	mux.Handle("GET /api/results.csv", csvExport(conn, cfg))
	mux.Handle("GET /api/results/{public_id}", getOne(conn, cfg))
	mux.Handle("DELETE /api/results/{public_id}", deleteOne(conn))
	return mux
}

type postBody struct {
	StartedAt       time.Time `json:"started_at"`
	DurationMs      int64     `json:"duration_ms"`
	DownloadMbps    float64   `json:"download_mbps"`
	UploadMbps      float64   `json:"upload_mbps"`
	LatencyMs       float64   `json:"latency_ms"`
	JitterMs        float64   `json:"jitter_ms"`
	LoadedLatencyMs *float64  `json:"loaded_latency_ms"`
}

func post(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b postBody
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&b); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid body: " + err.Error()})
			return
		}
		if b.DurationMs <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "duration_ms must be > 0"})
			return
		}
		pid, err := uuid.NewV7()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "uuid: " + err.Error()})
			return
		}
		ip := clientip.Resolve(r, cfg.IgnoreXFF)
		row := &db.Result{
			PublicID:        pid.String(),
			StartedAt:       b.StartedAt,
			DurationMs:      b.DurationMs,
			DownloadMbps:    b.DownloadMbps,
			UploadMbps:      b.UploadMbps,
			LatencyMs:       b.LatencyMs,
			JitterMs:        b.JitterMs,
			LoadedLatencyMs: b.LoadedLatencyMs,
			ClientIP:        ip,
			UserAgent:       r.UserAgent(),
			ISP:             cfg.ASN.Lookup(ip),
		}
		if err := db.Insert(conn, row); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "save failed: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusCreated, toAPI(row, isAdmin(r, cfg)))
	})
}

// isAdmin returns true if the request bears the configured admin bearer token.
func isAdmin(r *http.Request, cfg Config) bool {
	if cfg.AdminToken == "" {
		return false
	}
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return false
	}
	token := strings.TrimPrefix(auth, "Bearer ")
	return subtle.ConstantTimeCompare([]byte(token), []byte(cfg.AdminToken)) == 1
}

// toAPI maps a db.Result to its JSON shape, redacting client_ip unless admin.
func toAPI(r *db.Result, admin bool) map[string]any {
	out := map[string]any{
		"public_id":         r.PublicID,
		"started_at":        r.StartedAt.UTC().Format(time.RFC3339),
		"duration_ms":       r.DurationMs,
		"download_mbps":     r.DownloadMbps,
		"upload_mbps":       r.UploadMbps,
		"latency_ms":        r.LatencyMs,
		"jitter_ms":         r.JitterMs,
		"loaded_latency_ms": r.LoadedLatencyMs,
		"user_agent":        r.UserAgent,
		"created_at":        r.CreatedAt.UTC().Format(time.RFC3339),
	}
	if r.ISP != "" {
		out["isp"] = r.ISP
	}
	if admin {
		out["client_ip"] = r.ClientIP
	}
	return out
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func list(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		params := db.ListParams{}
		if v := r.URL.Query().Get("limit"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n <= 0 {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid limit"})
				return
			}
			params.Limit = n
		}
		if v := r.URL.Query().Get("since"); v != "" {
			t, err := time.Parse(time.RFC3339, v)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid since (RFC3339 expected)"})
				return
			}
			params.Since = t
		}
		rows, err := db.List(conn, params)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "list failed: " + err.Error()})
			return
		}
		admin := isAdmin(r, cfg)
		out := make([]map[string]any, 0, len(rows))
		for _, row := range rows {
			out = append(out, toAPI(row, admin))
		}
		writeJSON(w, http.StatusOK, map[string]any{"results": out})
	})
}
func getOne(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("public_id")
		row, err := db.GetByPublicID(conn, pid)
		if errors.Is(err, db.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "get failed: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, toAPI(row, isAdmin(r, cfg)))
	})
}
func deleteOne(conn *sql.DB) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("public_id")
		err := db.DeleteByPublicID(conn, pid)
		if errors.Is(err, db.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "delete failed: " + err.Error()})
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
func csvExport(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		params := db.ListParams{Limit: 500}
		rows, err := db.List(conn, params)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "list failed: " + err.Error()})
			return
		}
		w.Header().Set("Content-Type", "text/csv")
		w.Header().Set("Content-Disposition", `attachment; filename="speedtest-history.csv"`)
		if err := writeCSV(w, rows); err != nil {
			// Headers are already sent; we can only abort the connection.
			return
		}
	})
}
