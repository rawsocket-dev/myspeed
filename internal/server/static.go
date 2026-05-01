package server

import (
	"embed"
	"io/fs"
	"net/http"
	"strings"
)

//go:embed all:dist
var embedded embed.FS

// Static returns a handler that serves the embedded SPA. Requests for
// missing files fall back to index.html so client-side routing works.
func Static() http.Handler {
	sub, err := fs.Sub(embedded, "dist")
	if err != nil {
		// Compile-time embed makes this unreachable.
		panic(err)
	}
	fileServer := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Asset-like paths go through the file server. Everything else gets
		// index.html (SPA fallback).
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path == "" || isAsset(path) {
			fileServer.ServeHTTP(w, r)
			return
		}
		// Try the file; if it doesn't exist, fall back to index.
		if _, err := fs.Stat(sub, path); err == nil {
			fileServer.ServeHTTP(w, r)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = "/"
		fileServer.ServeHTTP(w, r2)
	})
}

func isAsset(path string) bool {
	for _, ext := range []string{".js", ".css", ".map", ".ico", ".png", ".svg", ".jpg", ".woff", ".woff2", ".ttf"} {
		if strings.HasSuffix(path, ext) {
			return true
		}
	}
	return strings.HasPrefix(path, "assets/")
}
