package results

import (
	"encoding/csv"
	"fmt"
	"io"
	"strconv"
	"time"

	"github.com/seitzbg/speedtest/internal/db"
)

var csvHeader = []string{
	"public_id", "started_at", "duration_ms",
	"download_mbps", "upload_mbps",
	"latency_ms", "jitter_ms", "loaded_latency_ms",
	"user_agent", "isp", "created_at",
}

// writeCSV streams rows as CSV. client_ip is omitted (always — CSV export
// is not gated by admin token; if you need IPs in your export, query the DB
// directly).
func writeCSV(w io.Writer, rows []*db.Result) error {
	cw := csv.NewWriter(w)
	if err := cw.Write(csvHeader); err != nil {
		return err
	}
	for _, r := range rows {
		loaded := ""
		if r.LoadedLatencyMs != nil {
			loaded = strconv.FormatFloat(*r.LoadedLatencyMs, 'f', -1, 64)
		}
		rec := []string{
			r.PublicID,
			r.StartedAt.UTC().Format(time.RFC3339),
			strconv.FormatInt(r.DurationMs, 10),
			strconv.FormatFloat(r.DownloadMbps, 'f', -1, 64),
			strconv.FormatFloat(r.UploadMbps, 'f', -1, 64),
			strconv.FormatFloat(r.LatencyMs, 'f', -1, 64),
			strconv.FormatFloat(r.JitterMs, 'f', -1, 64),
			loaded,
			r.UserAgent,
			r.ISP,
			r.CreatedAt.UTC().Format(time.RFC3339),
		}
		if err := cw.Write(rec); err != nil {
			return fmt.Errorf("write row: %w", err)
		}
	}
	cw.Flush()
	return cw.Error()
}
