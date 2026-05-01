package db

import (
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite"
)

// Open opens (or creates) a SQLite database at path with WAL mode and a
// 5-second busy timeout. The returned *sql.DB is safe for concurrent use.
func Open(path string) (*sql.DB, error) {
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)", path)
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("sql.Open: %w", err)
	}
	if err := conn.Ping(); err != nil {
		conn.Close()
		return nil, fmt.Errorf("ping: %w", err)
	}
	// SQLite is best driven through a single connection: WAL allows concurrent
	// readers but writers serialize. Capping the pool at 1 turns BUSY errors
	// into in-process queueing and keeps file handle count to one.
	conn.SetMaxOpenConns(1)
	return conn, nil
}

const schema = `
CREATE TABLE IF NOT EXISTS results (
	id                 INTEGER PRIMARY KEY AUTOINCREMENT,
	public_id          TEXT     NOT NULL UNIQUE,
	started_at         DATETIME NOT NULL,
	duration_ms        INTEGER  NOT NULL,
	download_mbps      REAL     NOT NULL,
	upload_mbps        REAL     NOT NULL,
	latency_ms         REAL     NOT NULL,
	jitter_ms          REAL     NOT NULL,
	loaded_latency_ms  REAL,
	client_ip          TEXT     NOT NULL,
	user_agent         TEXT     NOT NULL,
	created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_results_started_at ON results(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_results_public_id  ON results(public_id);
`

// Migrate applies the schema. Safe to call multiple times.
func Migrate(conn *sql.DB) error {
	if _, err := conn.Exec(schema); err != nil {
		return fmt.Errorf("apply schema: %w", err)
	}
	return nil
}
