// Package config loads runtime configuration from environment variables.
package config

import (
	"fmt"
	"strconv"
)

// Config holds resolved runtime config.
type Config struct {
	Listen       string
	DBPath       string
	MaxDownBytes int64
	MaxUpBytes   int64
	IgnoreXFF    bool
	AdminToken   string
	LogLevel     string
}

// Load reads config from the provided getenv function. Pass os.Getenv at
// runtime; pass a map-backed lookup in tests to keep them hermetic.
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		Listen:       def(getenv("SPEEDTEST_LISTEN"), ":8080"),
		DBPath:       def(getenv("SPEEDTEST_DB_PATH"), "/data/speedtest.db"),
		MaxDownBytes: 1 << 30,
		MaxUpBytes:   1 << 30,
		IgnoreXFF:    parseBool(getenv("SPEEDTEST_IGNORE_FORWARDED")),
		AdminToken:   getenv("SPEEDTEST_ADMIN_TOKEN"),
		LogLevel:     def(getenv("SPEEDTEST_LOG_LEVEL"), "info"),
	}
	if v := getenv("SPEEDTEST_MAX_DOWN_BYTES"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return c, fmt.Errorf("SPEEDTEST_MAX_DOWN_BYTES: %w", err)
		}
		c.MaxDownBytes = n
	}
	if v := getenv("SPEEDTEST_MAX_UP_BYTES"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return c, fmt.Errorf("SPEEDTEST_MAX_UP_BYTES: %w", err)
		}
		c.MaxUpBytes = n
	}
	return c, nil
}

func def(v, fallback string) string {
	if v == "" {
		return fallback
	}
	return v
}

func parseBool(v string) bool {
	switch v {
	case "1", "true", "TRUE", "True", "yes", "YES":
		return true
	}
	return false
}
