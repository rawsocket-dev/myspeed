package config

import (
	"testing"
)

func TestLoad_Defaults(t *testing.T) {
	getenv := func(string) string { return "" } // pure: no real env reads
	c, err := Load(getenv)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if c.Listen != ":8080" {
		t.Errorf("Listen=%q, want :8080", c.Listen)
	}
	if c.DBPath != "/data/speedtest.db" {
		t.Errorf("DBPath=%q", c.DBPath)
	}
	if c.MaxDownBytes != 1<<34 {
		t.Errorf("MaxDownBytes=%d, want 16 GiB", c.MaxDownBytes)
	}
	if c.MaxUpBytes != 1<<34 {
		t.Errorf("MaxUpBytes=%d, want 16 GiB", c.MaxUpBytes)
	}
	if c.IgnoreXFF {
		t.Error("IgnoreXFF should default false")
	}
	if c.AdminToken != "" {
		t.Errorf("AdminToken=%q, want empty", c.AdminToken)
	}
	if c.LogLevel != "info" {
		t.Errorf("LogLevel=%q", c.LogLevel)
	}
}

func TestLoad_Overrides(t *testing.T) {
	env := map[string]string{
		"SPEEDTEST_LISTEN":           ":9090",
		"SPEEDTEST_DB_PATH":          "/tmp/x.db",
		"SPEEDTEST_MAX_DOWN_BYTES":   "1024",
		"SPEEDTEST_MAX_UP_BYTES":     "2048",
		"SPEEDTEST_IGNORE_FORWARDED": "true",
		"SPEEDTEST_ADMIN_TOKEN":      "secret",
		"SPEEDTEST_LOG_LEVEL":        "debug",
	}
	c, err := Load(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if c.Listen != ":9090" || c.DBPath != "/tmp/x.db" || c.MaxDownBytes != 1024 ||
		c.MaxUpBytes != 2048 || !c.IgnoreXFF || c.AdminToken != "secret" || c.LogLevel != "debug" {
		t.Errorf("got %+v", c)
	}
}

func TestLoad_InvalidInt(t *testing.T) {
	env := map[string]string{"SPEEDTEST_MAX_DOWN_BYTES": "notanumber"}
	if _, err := Load(func(k string) string { return env[k] }); err == nil {
		t.Error("expected error for non-numeric MAX_DOWN_BYTES")
	}
}
