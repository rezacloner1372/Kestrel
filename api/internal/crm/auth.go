package crm

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

type user struct {
	Username string `json:"username"`
	Role     string `json:"role"`
}

func tokenHash(token string) string {
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:])
}

func (a *app) current(r *http.Request) (user, error) {
	var u user
	cookie, err := r.Cookie("kestrel_crm")
	if err != nil {
		return u, err
	}
	err = a.pool.QueryRow(r.Context(), `SELECT u.username,u.role FROM crm_sessions s JOIN crm_users u USING(username)
		WHERE token_hash=$1 AND expires_at>now()`, tokenHash(cookie.Value)).Scan(&u.Username, &u.Role)
	return u, err
}

func (a *app) cookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: "kestrel_crm", Value: value, Path: "/api/", HttpOnly: true, Secure: a.secureCookie, SameSite: http.SameSiteStrictMode, MaxAge: maxAge})
}

func (a *app) login(w http.ResponseWriter, r *http.Request) {
	var input struct{ Username, Password string }
	if !decode(w, r, &input) {
		return
	}
	username := strings.ToLower(strings.TrimSpace(input.Username))
	if len(username) > 64 || len(input.Password) > 72 {
		fail(w, 401, "نام کاربری یا رمز اشتباه است")
		return
	}
	// Count attempts in a shared table so rotating worker instances cannot reset the limit.
	var attempts int
	err := a.pool.QueryRow(r.Context(), `INSERT INTO crm_login_attempts(username,window_start,attempts) VALUES($1,now(),1)
	  ON CONFLICT(username) DO UPDATE SET
	  attempts=CASE WHEN crm_login_attempts.window_start < now()-interval '10 minutes' THEN 1 ELSE crm_login_attempts.attempts+1 END,
	  window_start=CASE WHEN crm_login_attempts.window_start < now()-interval '10 minutes' THEN now() ELSE crm_login_attempts.window_start END
	  RETURNING attempts`, username).Scan(&attempts)
	if err != nil {
		fail(w, 500, "ورود موقتاً در دسترس نیست")
		return
	}
	if attempts > 12 {
		fail(w, 429, "کمی صبر کنید و دوباره وارد شوید")
		return
	}
	var u user
	var hash string
	err = a.pool.QueryRow(r.Context(), "SELECT username,role,password_hash FROM crm_users WHERE username=$1", username).Scan(&u.Username, &u.Role, &hash)
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(input.Password)) != nil {
		fail(w, 401, "نام کاربری یا رمز اشتباه است")
		return
	}
	var raw [32]byte
	if _, err = rand.Read(raw[:]); err != nil {
		fail(w, 500, "ساخت نشست ناموفق بود")
		return
	}
	token := hex.EncodeToString(raw[:])
	if _, err = a.pool.Exec(r.Context(), "INSERT INTO crm_sessions(token_hash,username,expires_at) VALUES($1,$2,$3)", tokenHash(token), username, time.Now().Add(12*time.Hour)); err != nil {
		fail(w, 500, "ساخت نشست ناموفق بود")
		return
	}
	_, _ = a.pool.Exec(r.Context(), "DELETE FROM crm_login_attempts WHERE username=$1 OR window_start<now()-interval '1 day'", username)
	_, _ = a.pool.Exec(r.Context(), "DELETE FROM crm_sessions WHERE expires_at<now()")
	a.cookie(w, token, int((12 * time.Hour).Seconds()))
	send(w, 200, u)
}
