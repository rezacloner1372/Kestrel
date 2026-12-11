package crm

import (
	"fmt"
	"net/http"
	"time"
)

// Analytics returns the minimal order facts needed by the interactive report.
// Viewer sessions receive opaque group keys and no customer contact fields.
func (a *app) analytics(w http.ResponseWriter, r *http.Request, u user) {
	rows, err := a.pool.Query(r.Context(), `SELECT o.id,coalesce(o.payload->>'customer_id','0'),
 coalesce(nullif(o.payload #>> '{billing,phone}',''),c.payload #>> '{billing,phone}',''),
 o.payload->>'date_created_gmt',coalesce(o.payload->>'currency',''),coalesce(o.payload->>'status',''),
 coalesce(nullif(o.payload->>'payment_method_title',''),nullif(o.payload->>'payment_method',''),'نامشخص'),
 coalesce(nullif(o.payload->>'total','')::double precision,0),
 (coalesce(o.payload->>'date_paid_gmt','') NOT IN ('','0000-00-00T00:00:00') OR o.payload->>'status' IN ('processing','completed','refunded')),
 coalesce((SELECT sum(abs((x->>'total')::double precision)) FROM jsonb_array_elements(coalesce(nullif(o.payload->'refunds','null'),'[]')) x),0)
 FROM crm_woo o LEFT JOIN crm_woo c ON c.kind='customers' AND c.id=nullif(o.payload->>'customer_id','')::bigint
 WHERE o.kind='orders' AND coalesce(o.payload->>'date_created_gmt','')<>'' ORDER BY o.id`)
	if err != nil {
		fail(w, 500, "خواندن سفارش‌ها ناموفق بود")
		return
	}
	defer rows.Close()
	type fact struct {
		ID       int64   `json:"id"`
		Day      string  `json:"day"`
		Person   int     `json:"person"`
		Phone    string  `json:"phone,omitempty"`
		Currency string  `json:"currency"`
		Status   string  `json:"status"`
		Gateway  string  `json:"gateway"`
		Gross    float64 `json:"gross"`
		Paid     bool    `json:"paid"`
		Refund   float64 `json:"refund"`
	}
	people := map[string]int{}
	out := []fact{}
	for rows.Next() {
		var f fact
		var account, phone, stamp string
		if err := rows.Scan(&f.ID, &account, &phone, &stamp, &f.Currency, &f.Status, &f.Gateway, &f.Gross, &f.Paid, &f.Refund); err != nil {
			fail(w, 500, "خواندن سفارش ناموفق بود")
			return
		}
		at, err := time.Parse("2006-01-02T15:04:05", stamp)
		if err != nil {
			fail(w, 500, "تاریخ سفارش نامعتبر است")
			return
		}
		f.Day = at.In(tehran).Format(time.DateOnly)
		phone = normalizePhone(phone)
		var key string
		switch {
		case account != "" && account != "0":
			key = "account:" + account
		case phone != "":
			key = "guest:" + phone
		default:
			key = fmt.Sprintf("order:%d", f.ID)
		}
		if people[key] == 0 {
			people[key] = len(people) + 1
		}
		f.Person = people[key]
		if u.Role == "admin" {
			f.Phone = phone
		}
		out = append(out, f)
	}
	if rows.Err() != nil {
		fail(w, 500, "خواندن سفارش‌ها کامل نشد")
		return
	}
	asOf := time.Now().In(tehran)
	if !a.snapshotEnd.IsZero() {
		asOf = a.snapshotEnd.AddDate(0, 0, -1)
	}
	send(w, 200, map[string]any{"asOf": asOf.Format(time.DateOnly), "rows": out, "snapshot": !a.snapshotEnd.IsZero()})
}
