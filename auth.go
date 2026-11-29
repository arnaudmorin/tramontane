package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"
)

const sessionCookie = "mistral_ui_session"

type Credentials struct {
	Username      string `json:"username"`
	Password      string `json:"password"`
	Project       string `json:"project"`
	UserDomain    string `json:"user_domain"`
	ProjectDomain string `json:"project_domain"`
}

type Session struct {
	Token      string
	Expires    time.Time
	MistralURL string
	User       string
	Project    string
}

type Auth struct {
	cfg      Config
	client   *http.Client
	mu       sync.Mutex
	sessions map[string]*Session
	service  *Session
}

func NewAuth(cfg Config) *Auth {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	if cfg.Insecure {
		tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
	}
	a := &Auth{
		cfg:      cfg,
		client:   &http.Client{Transport: tr, Timeout: 30 * time.Second},
		sessions: map[string]*Session{},
	}
	go a.gc()
	return a
}

func (a *Auth) gc() {
	for range time.Tick(5 * time.Minute) {
		a.mu.Lock()
		for k, s := range a.sessions {
			if time.Now().After(s.Expires) {
				delete(a.sessions, k)
			}
		}
		a.mu.Unlock()
	}
}

type catalogEntry struct {
	Type      string `json:"type"`
	Endpoints []struct {
		Interface string `json:"interface"`
		Region    string `json:"region"`
		URL       string `json:"url"`
	} `json:"endpoints"`
}

func (a *Auth) keystoneLogin(c Credentials) (*Session, error) {
	scope := map[string]any{}
	if c.Project != "" {
		scope["project"] = map[string]any{
			"name":   c.Project,
			"domain": map[string]string{"name": orDefault(c.ProjectDomain)},
		}
	}
	body := map[string]any{"auth": map[string]any{
		"identity": map[string]any{
			"methods": []string{"password"},
			"password": map[string]any{"user": map[string]any{
				"name":     c.Username,
				"password": c.Password,
				"domain":   map[string]string{"name": orDefault(c.UserDomain)},
			}},
		},
	}}
	if len(scope) > 0 {
		body["auth"].(map[string]any)["scope"] = scope
	}
	buf, _ := json.Marshal(body)
	authURL := a.cfg.KeystoneURL
	if !strings.HasSuffix(authURL, "/v3") {
		authURL += "/v3"
	}
	resp, err := a.client.Post(authURL+"/auth/tokens", "application/json", bytes.NewReader(buf))
	if err != nil {
		return nil, fmt.Errorf("keystone unreachable: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusCreated {
		return nil, fmt.Errorf("authentication failed (%d)", resp.StatusCode)
	}
	var tok struct {
		Token struct {
			ExpiresAt string                `json:"expires_at"`
			Catalog   []catalogEntry        `json:"catalog"`
			User      struct{ Name string } `json:"user"`
			Project   struct{ Name string } `json:"project"`
		} `json:"token"`
	}
	if err := json.Unmarshal(raw, &tok); err != nil {
		return nil, fmt.Errorf("invalid keystone response: %w", err)
	}
	exp, err := time.Parse(time.RFC3339Nano, tok.Token.ExpiresAt)
	if err != nil {
		exp = time.Now().Add(time.Hour)
	}
	s := &Session{
		Token:      resp.Header.Get("X-Subject-Token"),
		Expires:    exp,
		MistralURL: a.cfg.MistralURL,
		User:       tok.Token.User.Name,
		Project:    tok.Token.Project.Name,
	}
	if s.MistralURL == "" {
		s.MistralURL = a.findEndpoint(tok.Token.Catalog)
		if s.MistralURL == "" {
			return nil, fmt.Errorf("no workflowv2 endpoint in catalog, set MISTRAL_URL")
		}
	}
	return s, nil
}

func (a *Auth) findEndpoint(catalog []catalogEntry) string {
	for _, e := range catalog {
		if e.Type != "workflowv2" && e.Type != "workflow" {
			continue
		}
		for _, ep := range e.Endpoints {
			if ep.Interface == a.cfg.Interface && (a.cfg.Region == "" || ep.Region == a.cfg.Region) {
				u := strings.TrimRight(ep.URL, "/")
				return strings.TrimSuffix(u, "/v2")
			}
		}
	}
	return ""
}

func orDefault(s string) string {
	if s == "" {
		return "Default"
	}
	return s
}

func newID() string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (a *Auth) session(r *http.Request) *Session {
	switch a.cfg.AuthMode {
	case "none":
		return &Session{MistralURL: a.cfg.MistralURL}
	case "service":
		a.mu.Lock()
		defer a.mu.Unlock()
		if a.service == nil || time.Until(a.service.Expires) < 5*time.Minute {
			s, err := a.keystoneLogin(a.cfg.ServiceAccount)
			if err != nil {
				log.Printf("service login failed: %v", err)
				return nil
			}
			a.service = s
		}
		return a.service
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.sessions[c.Value]
	if s == nil || time.Now().After(s.Expires) {
		return nil
	}
	return s
}

func (a *Auth) handleConfig(w http.ResponseWriter, r *http.Request) {
	s := a.session(r)
	out := map[string]any{
		"auth_mode":     a.cfg.AuthMode,
		"authenticated": s != nil,
	}
	if s != nil {
		out["user"] = s.User
		out["project"] = s.Project
		out["mistral_url"] = s.MistralURL
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *Auth) handleLogin(w http.ResponseWriter, r *http.Request) {
	if a.cfg.AuthMode != "keystone" {
		writeError(w, http.StatusBadRequest, "login not required")
		return
	}
	var c Credentials
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&c); err != nil || c.Username == "" || c.Password == "" || c.Project == "" {
		writeError(w, http.StatusBadRequest, "username, password and project are required")
		return
	}
	s, err := a.keystoneLogin(c)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	id := newID()
	a.mu.Lock()
	a.sessions[id] = s
	a.mu.Unlock()
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    id,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil,
		Expires:  s.Expires,
	})
	writeJSON(w, http.StatusOK, map[string]string{"user": s.User, "project": s.Project})
}

func (a *Auth) handleLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		a.mu.Lock()
		delete(a.sessions, c.Value)
		a.mu.Unlock()
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1})
	w.WriteHeader(http.StatusNoContent)
}

func (a *Auth) proxy() http.Handler {
	rp := &httputil.ReverseProxy{
		Transport: a.client.Transport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			s := pr.In.Context().Value(sessionKey{}).(*Session)
			target, _ := url.Parse(s.MistralURL)
			pr.SetURL(target)
			pr.Out.URL.Path = strings.TrimRight(target.Path, "/") + "/v2/" + strings.TrimPrefix(pr.In.URL.Path, "/api/")
			pr.Out.URL.RawPath = ""
			pr.Out.Header.Del("Cookie")
			if s.Token != "" {
				pr.Out.Header.Set("X-Auth-Token", s.Token)
			}
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			log.Printf("proxy error: %v", err)
			writeError(w, http.StatusBadGateway, "Mistral API unreachable: "+err.Error())
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s := a.session(r)
		if s == nil {
			writeError(w, http.StatusUnauthorized, "not authenticated")
			return
		}
		rp.ServeHTTP(w, r.WithContext(withSession(r.Context(), s)))
	})
}

type sessionKey struct{}

func withSession(ctx context.Context, s *Session) context.Context {
	return context.WithValue(ctx, sessionKey{}, s)
}
