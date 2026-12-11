package crm

import (
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"regexp"
	"strings"
	"time"
)

var opaqueID = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,80}$`)

func (a *app) ingestBehavior(w http.ResponseWriter, r *http.Request) {
	// This route is for a trusted server-side exporter. The bearer secret never
	// belongs in browser JavaScript or in a WooCommerce URL.
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || !a.eventEnabled {
		fail(w, 401, "اتصال رویداد مجاز نیست")
		return
	}
	digest := sha256.Sum256([]byte(token))
	if subtle.ConstantTimeCompare(digest[:], a.eventToken[:]) != 1 {
		fail(w, 401, "اتصال رویداد مجاز نیست")
		return
	}
	type event struct {
		ID        string    `json:"id"`
		Session   string    `json:"session_id"`
		Kind      string    `json:"kind"`
		Product   *int64    `json:"product_id"`
		Variation *int64    `json:"variation_id"`
		At        time.Time `json:"at"`
	}
	var in event
	if !decode(w, r, &in) {
		return
	}
	switch in.Kind {
	case "view_item", "select_size", "add_to_cart", "begin_checkout", "purchase":
	default:
		fail(w, 400, "نوع رویداد معتبر نیست")
		return
	}
	now := time.Now()
	if !opaqueID.MatchString(in.ID) || !opaqueID.MatchString(in.Session) ||
		in.At.Before(now.AddDate(0, 0, -90)) || in.At.After(now.Add(5*time.Minute)) ||
		(in.Product != nil && *in.Product <= 0) || (in.Variation != nil && *in.Variation <= 0) {
		fail(w, 400, "شناسه یا زمان رویداد معتبر نیست")
		return
	}
	_, err := a.pool.Exec(r.Context(), `INSERT INTO crm_behavior_events(event_id,session_id,kind,product_id,variation_id,happened_at)
	  VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, tokenHash(in.ID), tokenHash(in.Session),
		in.Kind, in.Product, in.Variation, in.At)
	if err != nil {
		fail(w, 500, "ذخیرهٔ رویداد ناموفق بود")
		return
	}
	w.WriteHeader(204)
}

func (a *app) behavior(w http.ResponseWriter, r *http.Request, _ user) {
	start, end, ok := reportBounds(w, r)
	if !ok {
		return
	}
	if start == nil && end == nil {
		d := time.Now().AddDate(0, 0, -30)
		start = &d
	}
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM
	   (SELECT kind,count(*) AS events,count(DISTINCT session_id) AS sessions
	    FROM crm_behavior_events WHERE ($1::timestamptz IS NULL OR happened_at >= $1) AND ($2::timestamptz IS NULL OR happened_at < $2)
 AND ($3='' OR kind=$3) GROUP BY kind) x`, start, end, r.URL.Query().Get("kind"))
}
