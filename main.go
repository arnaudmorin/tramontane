package main

import (
	"embed"
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

//go:embed web
var webFS embed.FS

type Config struct {
	Listen         string
	MistralURL     string
	AuthMode       string
	KeystoneURL    string
	Region         string
	Interface      string
	Insecure       bool
	ServiceAccount Credentials
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func loadConfig() Config {
	return Config{
		Listen:      env("LISTEN", ":8080"),
		MistralURL:  strings.TrimRight(env("MISTRAL_URL", ""), "/"),
		AuthMode:    env("AUTH_MODE", "none"),
		KeystoneURL: strings.TrimRight(env("KEYSTONE_URL", env("OS_AUTH_URL", "")), "/"),
		Region:      env("OS_REGION_NAME", ""),
		Interface:   env("OS_INTERFACE", "public"),
		Insecure:    env("INSECURE", "false") == "true",
		ServiceAccount: Credentials{
			Username:      env("OS_USERNAME", ""),
			Password:      env("OS_PASSWORD", ""),
			Project:       env("OS_PROJECT_NAME", ""),
			UserDomain:    env("OS_USER_DOMAIN_NAME", "Default"),
			ProjectDomain: env("OS_PROJECT_DOMAIN_NAME", "Default"),
		},
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func healthcheck(listen string) {
	host := listen
	if strings.HasPrefix(host, ":") {
		host = "127.0.0.1" + host
	}
	resp, err := http.Get("http://" + host + "/healthz")
	if err != nil || resp.StatusCode != http.StatusOK {
		os.Exit(1)
	}
	os.Exit(0)
}

func main() {
	cfg := loadConfig()
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		healthcheck(cfg.Listen)
	}
	switch cfg.AuthMode {
	case "none", "keystone", "service":
	default:
		log.Fatalf("invalid AUTH_MODE %q (none, keystone, service)", cfg.AuthMode)
	}
	if cfg.AuthMode == "none" && cfg.MistralURL == "" {
		log.Fatal("MISTRAL_URL is required with AUTH_MODE=none")
	}
	if cfg.AuthMode != "none" && cfg.KeystoneURL == "" {
		log.Fatal("KEYSTONE_URL is required with keystone/service auth")
	}

	auth := NewAuth(cfg)
	static, _ := fs.Sub(webFS, "web")
	fileServer := http.FileServer(http.FS(static))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("GET /ui/config", auth.handleConfig)
	mux.HandleFunc("POST /ui/login", auth.handleLogin)
	mux.HandleFunc("POST /ui/logout", auth.handleLogout)
	mux.Handle("POST /ui/yaml2json", auth.require(http.HandlerFunc(handleYAML2JSON)))
	mux.Handle("POST /ui/json2yaml", auth.require(http.HandlerFunc(handleJSON2YAML)))
	mux.Handle("/api/", auth.proxy())
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			if _, err := fs.Stat(static, strings.TrimPrefix(r.URL.Path, "/")); err == nil {
				w.Header().Set("Cache-Control", "no-cache")
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w, r, static, "index.html")
	})

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           logRequests(secureHeaders(csrfProtect(mux))),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("mistral-ui listening on %s (auth=%s, mistral=%s)", cfg.Listen, cfg.AuthMode, cfg.MistralURL)
	log.Fatal(srv.ListenAndServe())
}

type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.code = code
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Flush() {
	if f, ok := s.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func logRequests(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, code: 200}
		dynamic := strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/ui/")
		if dynamic {
			w.Header().Set("Cache-Control", "no-store")
		}
		h.ServeHTTP(rec, r)
		if dynamic {
			log.Printf("%s %s %d %s", r.Method, r.URL.Path, rec.code, time.Since(start).Round(time.Millisecond))
		}
	})
}
