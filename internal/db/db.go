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
	isp                TEXT,
	created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_results_started_at ON results(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_results_public_id  ON results(public_id);
`

// Migrate applies the schema and any idempotent column additions. Safe to
// call multiple times; ALTER TABLE statements are a no-op when the column
// already exists.
func Migrate(conn *sql.DB) error {
	if _, err := conn.Exec(schema); err != nil {
		return fmt.Errorf("apply schema: %w", err)
	}
	if err := ensureColumn(conn, "results", "isp", "TEXT"); err != nil {
		return fmt.Errorf("ensure isp column: %w", err)
	}
	return nil
}

// ensureColumn adds col to table if it does not already exist. SQLite has
// no `ALTER TABLE … ADD COLUMN IF NOT EXISTS`, so we PRAGMA-introspect.
// table/col/ctype are developer-controlled identifiers, not user input.
func ensureColumn(conn *sql.DB, table, col, ctype string) error {
	rows, err := conn.Query(fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return fmt.Errorf("table_info: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, t string
		var notnull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &t, &notnull, &dflt, &pk); err != nil {
			return fmt.Errorf("scan: %w", err)
		}
		if name == col {
			return rows.Err()
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	_, err = conn.Exec(fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, col, ctype))
	return err
}
