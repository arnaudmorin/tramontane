package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func newTestServer(t *testing.T, mode string, mistral http.HandlerFunc) (*Auth, http.Handler) {
	t.Helper()
	up := httptest.NewServer(mistral)
	t.Cleanup(up.Close)
	cfg := Config{AuthMode: mode, MistralURL: up.URL, KeystoneURL: "http://127.0.0.1:1"}
	a := NewAuth(cfg)
	mux := http.NewServeMux()
	mux.Handle("POST /ui/yaml2json", a.require(http.HandlerFunc(handleYAML2JSON)))
	mux.Handle("/api/", a.proxy())
	return a, secureHeaders(csrfProtect(mux))
}

func do(h http.Handler, method, path, body string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestCSRFAndHeaders(t *testing.T) {
	var got http.Header
	_, h := newTestServer(t, "none", func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Clone()
		http.SetCookie(w, &http.Cookie{Name: "x", Value: "y"})
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Write([]byte(`{}`))
	})
	if w := do(h, "POST", "/api/workflows", "x", nil); w.Code != http.StatusForbidden {
		t.Fatalf("write without header: %d", w.Code)
	}
	if w := do(h, "POST", "/api/workflows", "x", map[string]string{csrfHeader: "mistral-ui", "Origin": "http://evil.example"}); w.Code != http.StatusForbidden {
		t.Fatalf("cross origin write: %d", w.Code)
	}
	w := do(h, "POST", "/api/workflows", "x", map[string]string{csrfHeader: "mistral-ui", "Origin": "http://example.com", "Cookie": "a=b", "Authorization": "Basic x"})
	if w.Code != http.StatusOK {
		t.Fatalf("same origin write: %d", w.Code)
	}
	for _, k := range []string{"Cookie", "Authorization", "Origin", csrfHeader} {
		if got.Get(k) != "" {
			t.Errorf("%s forwarded to mistral", k)
		}
	}
	if w.Header().Get("Set-Cookie") != "" || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Error("upstream cookie or CORS header passed through")
	}
	if !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") || w.Header().Get("X-Frame-Options") != "DENY" {
		t.Error("missing security headers")
	}
	if w := do(h, "GET", "/api/workflows", "", nil); w.Code != http.StatusOK {
		t.Fatalf("read: %d", w.Code)
	}
	if w := do(h, "TRACE", "/api/workflows", "", nil); w.Code != http.StatusForbidden && w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("trace: %d", w.Code)
	}
}

func TestKeystoneSessionRequired(t *testing.T) {
	a, h := newTestServer(t, "keystone", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	})
	csrf := map[string]string{csrfHeader: "mistral-ui"}
	if w := do(h, "POST", "/ui/yaml2json", "a: 1", csrf); w.Code != http.StatusUnauthorized {
		t.Fatalf("yaml2json without session: %d", w.Code)
	}
	a.sessions["sid"] = &Session{Token: "tok", Expires: time.Now().Add(time.Hour), MistralURL: a.cfg.MistralURL}
	withCookie := map[string]string{csrfHeader: "mistral-ui", "Cookie": sessionCookie + "=sid"}
	if w := do(h, "POST", "/ui/yaml2json", "a: 1", withCookie); w.Code != http.StatusOK {
		t.Fatalf("yaml2json with session: %d", w.Code)
	}
	if w := do(h, "GET", "/api/workflows", "", withCookie); w.Code != http.StatusUnauthorized {
		t.Fatalf("proxied 401: %d", w.Code)
	}
	if a.sessions["sid"] != nil {
		t.Fatal("session kept after a 401 from mistral")
	}
}
