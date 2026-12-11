package crm

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

type Config struct {
	SnapshotDir              string
	SnapshotDate             string
	EventToken               string
	WooBase, WooAuth         string
	AdminUser, AdminPassword string
	SecureCookie             bool
	Msg                      msgConfig
}

var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{2,63}$`)

func Open(ctx context.Context, pool *pgxpool.Pool, cfg Config) (http.Handler, func(context.Context), error) {
	woo, err := newWoo(cfg.WooBase, cfg.WooAuth)
	if err != nil {
		return nil, nil, err
	}
	if (cfg.AdminUser == "") != (cfg.AdminPassword == "") {
		return nil, nil, errors.New("set both CRM_ADMIN_USER and CRM_ADMIN_PASSWORD")
	}
	if _, err = pool.Exec(ctx, schema); err != nil {
		return nil, nil, err
	}
	if cfg.AdminUser != "" {
		name := strings.ToLower(strings.TrimSpace(cfg.AdminUser))
		if !usernamePattern.MatchString(name) || len(cfg.AdminPassword) < 12 || len(cfg.AdminPassword) > 72 {
			return nil, nil, errors.New("invalid initial CRM admin username or password (12–72 bytes)")
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(cfg.AdminPassword), bcrypt.DefaultCost)
		if err != nil {
			return nil, nil, err
		}
		_, err = pool.Exec(ctx, "INSERT INTO crm_users(username,role,password_hash) VALUES($1,'admin',$2) ON CONFLICT DO NOTHING", name, string(hash))
		if err != nil {
			return nil, nil, err
		}
	}
	if cfg.EventToken != "" && len(cfg.EventToken) < 32 {
		return nil, nil, errors.New("CRM_EVENT_TOKEN must be at least 32 bytes")
	}
	a := &app{pool: pool, woo: woo, secureCookie: cfg.SecureCookie, eventEnabled: cfg.EventToken != "", eventToken: sha256.Sum256([]byte(cfg.EventToken)), msgHTTP: &http.Client{Timeout: 25 * time.Second}}
	if err = a.loadBrand(ctx); err != nil {
		return nil, nil, err
	}
	if err = a.loadSettings(ctx); err != nil {
		return nil, nil, err
	}
	if cfg.SnapshotDir != "" {
		if woo != nil {
			return nil, nil, errors.New("snapshot mode requires WOO_AUTH to be empty")
		}
		d, err := time.ParseInLocation(time.DateOnly, cfg.SnapshotDate, tehran)
		if err != nil {
			return nil, nil, err
		}
		if err = importSnapshot(ctx, pool, cfg.SnapshotDir, d); err != nil {
			return nil, nil, err
		}
		a.snapshotEnd = d.AddDate(0, 0, 1)
	}
	return a.routes(), func(ctx context.Context) {
		go a.messaging(ctx)
		a.run(ctx)
	}, nil
}

func send(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
func fail(w http.ResponseWriter, status int, message string) {
	send(w, status, map[string]string{"error": message})
}

func decode(w http.ResponseWriter, r *http.Request, out any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if d.Decode(out) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400, "دادهٔ ورودی نامعتبر است")
		return false
	}
	return true
}

func (a *app) auth(admin bool, h func(http.ResponseWriter, *http.Request, user)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := a.current(r)
		if err != nil {
			fail(w, 401, "وارد پنل شوید")
			return
		}
		if admin && u.Role != "admin" {
			fail(w, 403, "این عملیات نیاز به دسترسی مدیر دارد")
			return
		}
		h(w, r, u)
	}
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/login", a.login)
	mux.HandleFunc("GET /api/brand", a.brandView)
	mux.HandleFunc("PUT /api/settings/brand", a.auth(true, a.brandSave))
	mux.HandleFunc("GET /api/me", a.auth(false, func(w http.ResponseWriter, _ *http.Request, u user) { send(w, 200, u) }))
	mux.HandleFunc("POST /api/logout", a.auth(false, func(w http.ResponseWriter, r *http.Request, _ user) {
		c, _ := r.Cookie("kestrel_crm")
		if _, err := a.pool.Exec(r.Context(), "DELETE FROM crm_sessions WHERE token_hash=$1", tokenHash(c.Value)); err != nil {
			fail(w, 500, "پایان نشست ناموفق بود")
			return
		}
		a.cookie(w, "", -1)
		send(w, 200, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("GET /api/jobs", a.auth(false, a.jobs))
	mux.HandleFunc("PUT /api/jobs/{name}", a.auth(true, a.saveJob))
	mux.HandleFunc("POST /api/jobs/{name}/run", a.auth(true, a.requestJob))
	mux.HandleFunc("POST /api/woo/check", a.auth(true, a.checkWoo))
	mux.HandleFunc("GET /api/analytics", a.auth(true, a.analytics))
	mux.HandleFunc("GET /api/people", a.auth(true, a.people))
	mux.HandleFunc("GET /api/messaging/settings", a.auth(true, a.msgSettingsView))
	mux.HandleFunc("PUT /api/messaging/settings/{channel}", a.auth(true, a.msgSettingsSave))
	mux.HandleFunc("POST /api/messaging/delivery", a.auth(true, a.msgDelivery))
	mux.HandleFunc("POST /api/messaging/patterns", a.auth(true, a.msgPatterns))
	mux.HandleFunc("DELETE /api/messaging/patterns/{id}", a.auth(true, a.msgDeletePattern))
	mux.HandleFunc("GET /api/messaging", a.auth(true, a.msgStatus))
	mux.HandleFunc("POST /api/messaging/send", a.auth(true, a.msgSend))
	mux.HandleFunc("POST /api/messaging/test", a.auth(true, a.msgTest))
	mux.HandleFunc("POST /api/messaging/templates", a.auth(true, a.msgTemplates))
	mux.HandleFunc("DELETE /api/messaging/templates/{id}", a.auth(true, a.msgDeleteTemplate))
	mux.HandleFunc("GET /api/messaging/link", a.auth(true, a.msgLink))
	mux.HandleFunc("PUT /api/messaging/contact", a.auth(true, a.msgContact))
	mux.HandleFunc("GET /api/summary", a.auth(false, a.summary))
	mux.HandleFunc("GET /api/reports", a.auth(false, a.reports))
	mux.HandleFunc("GET /api/records/{kind}", a.auth(true, a.records))
	mux.HandleFunc("GET /api/users", a.auth(true, a.users))
	mux.HandleFunc("POST /api/users", a.auth(true, a.createUser))
	mux.HandleFunc("GET /api/history", a.auth(true, a.history))
	mux.HandleFunc("GET /api/behavior", a.auth(false, a.behavior))
	mux.HandleFunc("POST /api/ingest/behavior", a.ingestBehavior)
	mux.HandleFunc("GET /api/customers/{id}", a.auth(true, a.customerOrders))
	mux.HandleFunc("GET /api/seo", a.auth(true, a.seo))
	mux.HandleFunc("POST /api/seo", a.auth(true, a.importSEO))
	mux.HandleFunc("GET /api/leads", a.auth(true, a.leads))
	mux.HandleFunc("POST /api/leads", a.auth(true, a.createLead))
	mux.HandleFunc("PUT /api/leads/{id}", a.auth(true, a.stageLead))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-Kestrel-CRM") != "1" && r.URL.Path != "/api/ingest/behavior" {
			fail(w, 403, "درخواست پنل معتبر نیست")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (a *app) jobs(w http.ResponseWriter, r *http.Request, _ user) {
	rows, err := a.pool.Query(r.Context(), "SELECT "+jobColumns+" FROM crm_jobs ORDER BY array_position(ARRAY['orders','customers','catalog','weekly','monthly'],name)")
	if err != nil {
		fail(w, 500, "خواندن زمان‌بندی ناموفق بود")
		return
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (job, error) { return readJob(row) })
	if err != nil {
		fail(w, 500, "خواندن زمان‌بندی ناموفق بود")
		return
	}
	send(w, 200, map[string]any{"jobs": list, "woo_configured": a.woo != nil, "snapshot": !a.snapshotEnd.IsZero()})
}

func (a *app) saveJob(w http.ResponseWriter, r *http.Request, u user) {
	var input struct {
		Enabled bool   `json:"enabled"`
		Minutes int    `json:"interval_minutes"`
		DailyAt string `json:"daily_at"`
	}
	if !decode(w, r, &input) {
		return
	}
	if input.Minutes < 5 || input.Minutes > 44640 {
		fail(w, 400, "فاصله باید بین ۵ دقیقه و ۳۱ روز باشد")
		return
	}
	if input.DailyAt != "" {
		if t, err := time.Parse("15:04", input.DailyAt); err != nil || t.Format("15:04") != input.DailyAt {
			fail(w, 400, "ساعت اجرا نامعتبر است")
			return
		}
	}
	tx, err := a.pool.Begin(r.Context())
	if err != nil {
		fail(w, 500, "ذخیرهٔ تنظیمات ناموفق بود")
		return
	}
	defer tx.Rollback(r.Context())
	name := r.PathValue("name")
	next := nextRun(job{Minutes: input.Minutes, DailyAt: input.DailyAt}, time.Now())
	tag, err := tx.Exec(r.Context(), `UPDATE crm_jobs SET enabled=$2,interval_minutes=$3,daily_at=nullif($4,'')::time,next_at=$5 WHERE name=$1`, name, input.Enabled, input.Minutes, input.DailyAt, next)
	if err != nil {
		fail(w, 500, "ذخیرهٔ تنظیمات ناموفق بود")
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 404, "کار پیدا نشد")
		return
	}
	if _, err = tx.Exec(r.Context(), "INSERT INTO crm_settings_history(job,actor,settings) VALUES($1,$2,$3)", name, u.Username, input); err != nil || tx.Commit(r.Context()) != nil {
		fail(w, 500, "ذخیرهٔ تنظیمات ناموفق بود")
		return
	}
	send(w, 200, map[string]any{"next_at": next})
}

func (a *app) requestJob(w http.ResponseWriter, r *http.Request, _ user) {
	name := r.PathValue("name")
	if a.woo == nil && (name == "orders" || name == "customers" || name == "catalog") {
		fail(w, 409, errNoWoo.Error())
		return
	}
	tag, err := a.pool.Exec(r.Context(), `UPDATE crm_jobs SET requested=true WHERE name=$1 AND NOT requested
		AND (started_at IS NULL OR finished_at IS NOT NULL OR started_at<now()-interval '36 minutes')`, name)
	if err != nil {
		fail(w, 500, "ثبت اجرا ناموفق بود")
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 409, "کار فعال، در صف یا ناشناخته است")
		return
	}
	send(w, 202, map[string]bool{"queued": true})
}

func (a *app) checkWoo(w http.ResponseWriter, r *http.Request, _ user) {
	if a.woo == nil {
		fail(w, 409, errNoWoo.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 22*time.Second)
	defer cancel()
	type check struct {
		Route string `json:"route"`
		OK    bool   `json:"ok"`
		Error string `json:"error,omitempty"`
	}
	routes := []string{"orders", "customers", "products", "products/categories", "refunds"}
	results := make(chan check, len(routes))
	for _, route := range routes {
		go func() {
			_, _, err := a.woo.list(ctx, route, url.Values{"per_page": {"1"}, "_fields": {"id"}})
			c := check{Route: route, OK: err == nil}
			if err != nil {
				c.Error = err.Error()
			}
			results <- c
		}()
	}
	out := make(map[string]check)
	for range routes {
		c := <-results
		out[c.Route] = c
	}
	send(w, 200, map[string]any{"checks": out, "permissions_verified": false})
}

func (a *app) summary(w http.ResponseWriter, r *http.Request, _ user) {
	now := time.Now()
	if !a.snapshotEnd.IsZero() {
		now = a.snapshotEnd
	}
	out, err := summarize(r.Context(), a.pool, now.AddDate(0, 0, -30), now)
	if err != nil {
		fail(w, 500, "محاسبهٔ گزارش ناموفق بود")
		return
	}
	send(w, 200, out)
}

func (a *app) reports(w http.ResponseWriter, r *http.Request, _ user) {
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY created_at DESC),'[]') FROM
	  (SELECT id,kind,created_at,payload FROM crm_reports ORDER BY created_at DESC LIMIT 20) x`)
}
func (a *app) records(w http.ResponseWriter, r *http.Request, _ user) {
	kind := r.PathValue("kind")
	switch kind {
	case "orders", "customers", "products", "categories", "variations":
	default:
		fail(w, 404, "داده پیدا نشد")
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	if len(search) > 150 {
		fail(w, 400, "عبارت جست‌وجو خیلی بلند است")
		return
	}
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(payload ORDER BY id DESC),'[]') FROM
	  (SELECT id,payload FROM crm_woo WHERE kind=$1 AND ($2='' OR strpos(lower(payload::text),lower($2))>0)
	   ORDER BY id DESC LIMIT 50) x`, kind, search)
}
func (a *app) jsonRows(w http.ResponseWriter, r *http.Request, query string, args ...any) {
	var out json.RawMessage
	if err := a.pool.QueryRow(r.Context(), query, args...).Scan(&out); err != nil {
		fail(w, 500, "خواندن داده ناموفق بود")
		return
	}
	send(w, 200, out)
}
func (a *app) users(w http.ResponseWriter, r *http.Request, _ user) {
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(jsonb_build_object('username',username,'role',role) ORDER BY username),'[]') FROM crm_users`)
}
func (a *app) createUser(w http.ResponseWriter, r *http.Request, _ user) {
	var in struct{ Username, Password, Role string }
	if !decode(w, r, &in) {
		return
	}
	name := strings.ToLower(strings.TrimSpace(in.Username))
	if !usernamePattern.MatchString(name) || len(in.Password) < 12 || len(in.Password) > 72 || (in.Role != "admin" && in.Role != "viewer") {
		fail(w, 400, "نام کاربری، نقش یا رمز ۱۲ تا ۷۲ بایتی معتبر نیست")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		fail(w, 500, "ساخت کاربر ناموفق بود")
		return
	}
	tag, err := a.pool.Exec(r.Context(), "INSERT INTO crm_users(username,password_hash,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", name, string(hash), in.Role)
	if err != nil {
		fail(w, 500, "ساخت کاربر ناموفق بود")
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 409, "این نام کاربری وجود دارد")
		return
	}
	send(w, 201, user{Username: name, Role: in.Role})
}
func (a *app) history(w http.ResponseWriter, r *http.Request, _ user) {
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id DESC),'[]') FROM
	  (SELECT id,job,actor,settings,changed_at FROM crm_settings_history ORDER BY id DESC LIMIT 30) x`)
}
