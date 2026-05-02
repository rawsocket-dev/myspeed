package measure

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/seitzbg/speedtest/internal/asn"
	"github.com/seitzbg/speedtest/internal/clientip"
)

// MetaConfig is the static config Meta and Trace handlers need.
type MetaConfig struct {
	Hostname  string      // displayed as the "server" identifier
	Version   string      // app version string
	IgnoreXFF bool        // forwarded to clientip.Resolve
	ASN       *asn.Reader // nil-safe; nil/empty Reader skips ISP enrichment
}

// Meta returns a handler serving JSON metadata for our SPA.
func Meta(cfg MetaConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)
		w.Header().Set("Content-Type", "application/json")
		ip := clientip.Resolve(r, cfg.IgnoreXFF)
		body := map[string]string{
			"clientIp": ip,
			"hostname": cfg.Hostname,
			"version":  cfg.Version,
		}
		if isp := cfg.ASN.Lookup(ip); isp != "" {
			body["isp"] = isp
		}
		_ = json.NewEncoder(w).Encode(body)
	})
}

// Trace returns a handler serving the cf-trace text format
// (`key=value\n`), so an unmodified @cloudflare/speedtest library can use
// us as its serverInfoApiUrl.
func Trace(cfg MetaConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		ip := clientip.Resolve(r, cfg.IgnoreXFF)
		fmt.Fprintf(w, "ip=%s\nh=%s\nver=%s\n", ip, cfg.Hostname, cfg.Version)
	})
}
