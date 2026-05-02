package db

import (
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ErrNotFound is returned when no row matches.
var ErrNotFound = errors.New("not found")

// Result mirrors a row in the results table. LoadedLatencyMs is a pointer
// because the column is nullable. ISP is plain string with "" meaning
// "not looked up / unknown" — we never need to distinguish unknown from
// empty in callers.
type Result struct {
	ID              int64
	PublicID        string
	StartedAt       time.Time
	DurationMs      int64
	DownloadMbps    float64
	UploadMbps      float64
	LatencyMs       float64
	JitterMs        float64
	LoadedLatencyMs *float64
	ClientIP        string
	UserAgent       string
	ISP             string
	CreatedAt       time.Time
}

// Insert writes r and populates r.ID and r.CreatedAt from the DB.
func Insert(conn *sql.DB, r *Result) error {
	err := conn.QueryRow(`
		INSERT INTO results (
			public_id, started_at, duration_ms, download_mbps, upload_mbps,
			latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, isp
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		RETURNING id, created_at`,
		r.PublicID, r.StartedAt, r.DurationMs, r.DownloadMbps, r.UploadMbps,
		r.LatencyMs, r.JitterMs, r.LoadedLatencyMs, r.ClientIP, r.UserAgent, nullStr(r.ISP),
	).Scan(&r.ID, &r.CreatedAt)
	if err != nil {
		return fmt.Errorf("insert: %w", err)
	}
	return nil
}

// nullStr maps "" to a NULL parameter so empty ISPs don't pollute the
// column with empty strings — easier to spot historical/missing values.
func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// GetByPublicID returns the row matching publicID or ErrNotFound.
func GetByPublicID(conn *sql.DB, publicID string) (*Result, error) {
	row := conn.QueryRow(`
		SELECT id, public_id, started_at, duration_ms, download_mbps, upload_mbps,
		       latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, isp, created_at
		FROM results WHERE public_id = ?`, publicID)
	r, err := scanResult(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return r, err
}

// ListParams controls List() pagination.
type ListParams struct {
	Limit int
	Since time.Time // zero means no filter
}

// List returns results newest-first, bounded by Limit (defaulting to 50, capped at 500).
func List(conn *sql.DB, p ListParams) ([]*Result, error) {
	if p.Limit <= 0 {
		p.Limit = 50
	}
	if p.Limit > 500 {
		p.Limit = 500
	}
	var rows *sql.Rows
	var err error
	if !p.Since.IsZero() {
		rows, err = conn.Query(`
			SELECT id, public_id, started_at, duration_ms, download_mbps, upload_mbps,
			       latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, isp, created_at
			FROM results WHERE started_at >= ?
			ORDER BY started_at DESC LIMIT ?`, p.Since, p.Limit)
	} else {
		rows, err = conn.Query(`
			SELECT id, public_id, started_at, duration_ms, download_mbps, upload_mbps,
			       latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, isp, created_at
			FROM results ORDER BY started_at DESC LIMIT ?`, p.Limit)
	}
	if err != nil {
		return nil, fmt.Errorf("query: %w", err)
	}
	defer rows.Close()

	out := make([]*Result, 0)
	for rows.Next() {
		r, err := scanResult(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeleteByPublicID removes the row. Returns ErrNotFound if no row matched.
func DeleteByPublicID(conn *sql.DB, publicID string) error {
	res, err := conn.Exec(`DELETE FROM results WHERE public_id = ?`, publicID)
	if err != nil {
		return fmt.Errorf("delete: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// scanResult scans either a *sql.Row or a *sql.Rows into a Result.
type scanner interface {
	Scan(dest ...any) error
}

func scanResult(s scanner) (*Result, error) {
	var r Result
	var isp sql.NullString
	if err := s.Scan(
		&r.ID, &r.PublicID, &r.StartedAt, &r.DurationMs,
		&r.DownloadMbps, &r.UploadMbps, &r.LatencyMs, &r.JitterMs,
		&r.LoadedLatencyMs, &r.ClientIP, &r.UserAgent, &isp, &r.CreatedAt,
	); err != nil {
		return nil, err
	}
	r.ISP = isp.String
	return &r, nil
}
