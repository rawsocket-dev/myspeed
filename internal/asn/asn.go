// Package asn looks up the autonomous-system organization (the "ISP" name)
// for a client IP using a MaxMind-format ASN database. The reader is
// nil-safe and degrades to empty results if the DB is missing or fails to
// open, so callers do not need to special-case the no-DB build.
package asn

import (
	"errors"
	"log/slog"
	"net"
	"os"

	"github.com/oschwald/maxminddb-golang"
)

// Reader wraps a *maxminddb.Reader. A zero-valued or nil Reader returns
// empty strings from Lookup so the rest of the pipeline can use the
// result unconditionally.
type Reader struct {
	db *maxminddb.Reader
}

// Open returns a Reader backed by the MMDB at path. A missing file logs
// and returns an empty Reader; other errors do the same. Callers always
// get a usable *Reader and never need a nil check.
func Open(path string) *Reader {
	if path == "" {
		return &Reader{}
	}
	db, err := maxminddb.Open(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			slog.Info("asn db not present; ISP enrichment disabled", "path", path)
		} else {
			slog.Warn("asn db open failed; ISP enrichment disabled", "path", path, "err", err)
		}
		return &Reader{}
	}
	slog.Info("asn db loaded", "path", path)
	return &Reader{db: db}
}

// Lookup returns the AS organization name for ip. Returns "" if the
// reader has no DB, the IP is unparseable, or no record matches.
func (r *Reader) Lookup(ip string) string {
	if r == nil || r.db == nil {
		return ""
	}
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return ""
	}
	var rec struct {
		ASOrg string `maxminddb:"autonomous_system_organization"`
	}
	if err := r.db.Lookup(parsed, &rec); err != nil {
		return ""
	}
	return rec.ASOrg
}

// Close releases the underlying DB. Safe on a no-DB Reader.
func (r *Reader) Close() error {
	if r == nil || r.db == nil {
		return nil
	}
	return r.db.Close()
}
