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

const (
	sessionCookie = "tramontane_session"
	maxSessions   = 10000
)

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
		a.purgeLocked()
		a.mu.Unlock()
	}
}

func (a *Auth) purgeLocked() {
	for k, s := range a.sessions {
		if time.Now().After(s.Expires) {
			delete(a.sessions, k)
		}
	}
}

func (a *Auth) keystoneURL() string {
	u := a.cfg.KeystoneURL
	if !strings.HasSuffix(u, "/v3") {
		u += "/v3"
	}
	return u
}

// revoke invalidates a user token in keystone, best effort.
func (a *Auth) revoke(token string) {
	if token == "" {
		return
	}
	req, err := http.NewRequest(http.MethodDelete, a.keystoneURL()+"/auth/tokens", nil)
	if err != nil {
		return
	}
	req.Header.Set("X-Auth-Token", token)
	req.Header.Set("X-Subject-Token", token)
	if resp, err := a.client.Do(req); err == nil {
		resp.Body.Close()
	}
}

func (a *Auth) dropSession(r *http.Request) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return
	}
	a.mu.Lock()
	delete(a.sessions, c.Value)
	a.mu.Unlock()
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
	resp, err := a.client.Post(a.keystoneURL()+"/auth/tokens", "application/json", bytes.NewReader(buf))
	if err != nil {
		log.Printf("keystone unreachable: %v", err)
		return nil, fmt.Errorf("keystone unreachable")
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
	if len(a.sessions) >= maxSessions {
		a.purgeLocked()
	}
	full := len(a.sessions) >= maxSessions
	if !full {
		a.sessions[id] = s
	}
	a.mu.Unlock()
	if full {
		a.revoke(s.Token)
		writeError(w, http.StatusServiceUnavailable, "too many sessions, try again later")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    id,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   isHTTPS(r),
		Expires:  s.Expires,
	})
	writeJSON(w, http.StatusOK, map[string]string{"user": s.User, "project": s.Project})
}

func (a *Auth) handleLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		a.mu.Lock()
		s := a.sessions[c.Value]
		delete(a.sessions, c.Value)
		a.mu.Unlock()
		if s != nil {
			a.revoke(s.Token)
		}
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: isHTTPS(r)})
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
			for _, h := range []string{"Cookie", "Authorization", "X-Auth-Token", "X-Subject-Token", "Origin", "Referer", csrfHeader} {
				pr.Out.Header.Del(h)
			}
			if s.Token != "" {
				pr.Out.Header.Set("X-Auth-Token", s.Token)
			}
		},
		ModifyResponse: func(resp *http.Response) error {
			resp.Header.Del("Set-Cookie")
			for k := range resp.Header {
				if strings.HasPrefix(k, "Access-Control-") {
					resp.Header.Del(k)
				}
			}
			if resp.StatusCode == http.StatusUnauthorized && a.cfg.AuthMode == "keystone" {
				a.dropSession(resp.Request.Context().Value(inReqKey{}).(*http.Request))
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			log.Printf("proxy error: %v", err)
			writeError(w, http.StatusBadGateway, "Mistral API unreachable")
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		default:
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		s := a.session(r)
		if s == nil {
			writeError(w, http.StatusUnauthorized, "not authenticated")
			return
		}
		ctx := context.WithValue(withSession(r.Context(), s), inReqKey{}, r)
		rp.ServeHTTP(w, r.WithContext(ctx))
	})
}

type inReqKey struct{}

// require refuses requests without a valid session.
func (a *Auth) require(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a.session(r) == nil {
			writeError(w, http.StatusUnauthorized, "not authenticated")
			return
		}
		h.ServeHTTP(w, r)
	})
}

type sessionKey struct{}

func withSession(ctx context.Context, s *Session) context.Context {
	return context.WithValue(ctx, sessionKey{}, s)
}
