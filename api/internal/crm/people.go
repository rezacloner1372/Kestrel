package crm

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
)

type personItem struct {
	Product int64  `json:"product"`
	Name    string `json:"name"`
	Qty     int    `json:"qty"`
	Total   string `json:"total"`
	Image   string `json:"image,omitempty"`
	Color   string `json:"color,omitempty"`
	Size    string `json:"size,omitempty"`
}

type personOrder struct {
	ID       int64        `json:"id"`
	Person   string       `json:"person"`
	First    string       `json:"first"`
	Last     string       `json:"last"`
	Phone    string       `json:"phone,omitempty"`
	City     string       `json:"city"`
	Day      string       `json:"day"`
	Currency string       `json:"currency"`
	Status   string       `json:"status"`
	Gateway  string       `json:"gateway"`
	Gross    string       `json:"gross"`
	Paid     bool         `json:"paid"`
	Refund   string       `json:"refund"`
	Coupons  int          `json:"coupons"`
	Items    []personItem `json:"items"`
}

// blankName reports a placeholder such as "." or "-" that carries no name.
func blankName(value string) bool {
	for _, r := range value {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return false
		}
	}
	return true
}

// people feeds the buyer profiles: every order with its buyer's name, phone and
// line items. Product lookups give each item its categories. Admin only.
func (a *app) people(w http.ResponseWriter, r *http.Request, _ user) {
	ctx := r.Context()
	products, err := a.pool.Query(ctx, `SELECT id,payload->>'name',coalesce(payload->'categories','[]') FROM crm_woo WHERE kind='products'`)
	if err != nil {
		fail(w, 500, "خواندن محصولات ناموفق بود")
		return
	}
	type product struct {
		name       string
		categories []string
	}
	catalog := map[int64]product{}
	var pid int64
	var pname string
	var cats []byte
	for products.Next() {
		if err = products.Scan(&pid, &pname, &cats); err != nil {
			break
		}
		p := product{name: strings.TrimSpace(pname), categories: []string{}}
		var list []struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(cats, &list) == nil {
			for _, c := range list {
				p.categories = append(p.categories, c.Name)
			}
		}
		catalog[pid] = p
	}
	if err = products.Err(); err != nil {
		fail(w, 500, "خواندن محصولات ناموفق بود")
		return
	}
	products.Close()

	rows, err := a.pool.Query(ctx, `SELECT o.id,coalesce(o.payload->>'customer_id','0'),
 coalesce(o.payload #>> '{billing,first_name}',''),coalesce(o.payload #>> '{billing,last_name}',''),
 coalesce(o.payload #>> '{billing,city}',''),coalesce(o.payload #>> '{billing,phone}',''),
 coalesce(c.payload #>> '{billing,first_name}',''),coalesce(c.payload #>> '{billing,last_name}',''),coalesce(c.payload #>> '{billing,phone}',''),
 o.payload->>'date_created_gmt',coalesce(o.payload->>'currency',''),coalesce(o.payload->>'status',''),
 coalesce(nullif(o.payload->>'payment_method_title',''),nullif(o.payload->>'payment_method',''),'نامشخص'),
 coalesce(nullif(o.payload->>'total',''),'0'),
 (coalesce(o.payload->>'date_paid_gmt','') NOT IN ('','0000-00-00T00:00:00') OR o.payload->>'status' IN ('processing','completed','refunded')),
 coalesce((SELECT sum(abs((x->>'total')::double precision)) FROM jsonb_array_elements(coalesce(nullif(o.payload->'refunds','null'),'[]')) x),0),
 coalesce(jsonb_array_length(coalesce(nullif(o.payload->'coupon_lines','null'),'[]')),0),coalesce(o.payload->'line_items','[]')
 FROM crm_woo o LEFT JOIN crm_woo c ON c.kind='customers' AND c.id=nullif(o.payload->>'customer_id','')::bigint
 WHERE o.kind='orders' AND coalesce(o.payload->>'date_created_gmt','')<>'' ORDER BY o.id`)
	if err != nil {
		fail(w, 500, "خواندن سفارش‌ها ناموفق بود")
		return
	}
	defer rows.Close()
	names := map[string][2]string{}
	accounts := map[string][2]string{}
	phones := map[string]string{}
	out := []personOrder{}
	for rows.Next() {
		var o personOrder
		var account, bFirst, bLast, bPhone, cFirst, cLast, cPhone, stamp, gross string
		var refund float64
		var items []byte
		if err = rows.Scan(&o.ID, &account, &bFirst, &bLast, &o.City, &bPhone, &cFirst, &cLast, &cPhone, &stamp, &o.Currency, &o.Status, &o.Gateway, &gross, &o.Paid, &refund, &o.Coupons, &items); err != nil {
			fail(w, 500, "خواندن سفارش ناموفق بود")
			return
		}
		at, err := time.Parse("2006-01-02T15:04:05", stamp)
		if err != nil {
			fail(w, 500, "تاریخ سفارش نامعتبر است")
			return
		}
		o.Day = at.In(tehran).Format(time.DateOnly)
		o.Gross = gross
		o.Refund = numString(refund)
		switch {
		case account != "" && account != "0":
			o.Person = "account:" + account
		default:
			o.Person = "order:" + numString(float64(o.ID))
		}
		o.Phone = normalizePhone(bPhone)
		if o.Phone == "" {
			o.Phone = normalizePhone(cPhone)
		}
		if o.Person[:5] == "order" && o.Phone != "" {
			o.Person = "guest:" + o.Phone
		}
		o.First, o.Last = "", ""
		if !blankName(bFirst + bLast) {
			names[o.Person] = [2]string{strings.TrimSpace(bFirst), strings.TrimSpace(bLast)}
		}
		if !blankName(cFirst + cLast) {
			accounts[o.Person] = [2]string{strings.TrimSpace(cFirst), strings.TrimSpace(cLast)}
		}
		if o.Phone != "" {
			phones[o.Person] = o.Phone
		}
		o.Items = []personItem{}
		var lines []struct {
			Product int64  `json:"product_id"`
			Name    string `json:"name"`
			Qty     int    `json:"quantity"`
			Total   string `json:"total"`
			Image   struct {
				Src string `json:"src"`
			} `json:"image"`
			Meta map[string]string `json:"meta_data"`
		}
		if json.Unmarshal(items, &lines) != nil {
			fail(w, 500, "خواندن اقلام سفارش ناموفق بود")
			return
		}
		for _, l := range lines {
			item := personItem{Product: l.Product, Name: strings.TrimSpace(l.Name), Qty: l.Qty, Total: l.Total, Image: l.Image.Src}
			item.Color, item.Size = l.Meta["pa_color"], l.Meta["pa_size"]
			if p, ok := catalog[l.Product]; ok && item.Name == "" {
				item.Name = p.name
			}
			o.Items = append(o.Items, item)
		}
		out = append(out, o)
	}
	if err = rows.Err(); err != nil {
		fail(w, 500, "خواندن سفارش‌ها کامل نشد")
		return
	}
	// The account name wins over the billing name typed on an order form.
	for i := range out {
		if n, ok := names[out[i].Person]; ok {
			out[i].First, out[i].Last = n[0], n[1]
		}
		if n, ok := accounts[out[i].Person]; ok {
			out[i].First, out[i].Last = n[0], n[1]
		}
		out[i].Phone = phones[out[i].Person]
	}
	asOf := time.Now().In(tehran)
	if !a.snapshotEnd.IsZero() {
		asOf = a.snapshotEnd.AddDate(0, 0, -1)
	}
	catalogOut := make([]map[string]any, 0, len(catalog))
	for id, p := range catalog {
		catalogOut = append(catalogOut, map[string]any{"id": id, "name": p.name, "categories": p.categories})
	}
	send(w, 200, map[string]any{"asOf": asOf.Format(time.DateOnly), "snapshot": !a.snapshotEnd.IsZero(), "products": catalogOut, "rows": out})
}

func numString(value float64) string {
	return strconv.FormatFloat(value, 'f', -1, 64)
}
