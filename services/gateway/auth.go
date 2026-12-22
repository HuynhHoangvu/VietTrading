package main

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Claims khớp hợp đồng openapi: sub, role, jti, exp (HS256).
type Claims struct {
	Role string `json:"role"`
	jwt.RegisteredClaims
}

type Auth struct{ secret []byte }

// Verify chỉ nhận HS256, bắt buộc exp và sub; từ chối alg=none, HS384/512, token hết hạn.
func (a *Auth) Verify(tok string) (*Claims, error) {
	if tok == "" {
		return nil, errors.New("thiếu token")
	}
	c := &Claims{}
	_, err := jwt.NewParser(jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired()).
		ParseWithClaims(tok, c, func(*jwt.Token) (any, error) { return a.secret, nil })
	if err != nil {
		return nil, err
	}
	if c.Subject == "" {
		return nil, errors.New("thiếu sub")
	}
	return c, nil
}

// tokenFrom: header Authorization: Bearer (ưu tiên), hoặc subprotocol "bearer.<jwt>" cho trình duyệt
// (trình duyệt không đặt được header khi mở WebSocket). KHÔNG nhận qua query string vì URL bị ghi vào log/proxy.
func tokenFrom(r *http.Request) string {
	if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	for _, line := range r.Header.Values("Sec-WebSocket-Protocol") {
		for _, p := range strings.Split(line, ",") {
			if p = strings.TrimSpace(p); strings.HasPrefix(p, "bearer.") {
				return p[7:]
			}
		}
	}
	return ""
}

func untilExp(c *Claims) time.Duration { return time.Until(c.ExpiresAt.Time) }
