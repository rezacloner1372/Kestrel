package crm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type wooClient struct {
	base        *url.URL
	key, secret string
	client      *http.Client
}

var errNoWoo = errors.New("کلید فقط‌خواندنی ووکامرس تنظیم نشده است")

func newWoo(base, auth string) (*wooClient, error) {
	if auth == "" {
		return nil, nil
	}
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("WOO_BASE_URL must be an HTTPS WooCommerce REST URL")
	}
	key, secret, ok := strings.Cut(auth, ":")
	if !ok || !strings.HasPrefix(key, "ck_") || !strings.HasPrefix(secret, "cs_") {
		return nil, errors.New("WOO_AUTH must contain a WooCommerce consumer key and secret")
	}
	return &wooClient{base: u, key: key, secret: secret, client: &http.Client{
		Timeout:       25 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

func (w *wooClient) list(ctx context.Context, route string, q url.Values) ([]json.RawMessage, int, error) {
	if w == nil {
		return nil, 0, errNoWoo
	}
	u := w.base.JoinPath(route)
	u.RawQuery = q.Encode()
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		if err != nil {
			return nil, 0, errors.New("ساخت درخواست ووکامرس ناموفق بود")
		}
		req.SetBasicAuth(w.key, w.secret)
		req.Header.Set("Accept", "application/json")
		resp, err := w.client.Do(req)
		if err == nil && resp.StatusCode == http.StatusOK {
			var records []json.RawMessage
			err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&records)
			resp.Body.Close()
			if err != nil || records == nil {
				return nil, 0, fmt.Errorf("%s: پاسخ نامعتبر ووکامرس", route)
			}
			pages, _ := strconv.Atoi(resp.Header.Get("X-WP-TotalPages"))
			return records, pages, nil
		}
		if err == nil {
			resp.Body.Close()
			if attempt == 2 || (resp.StatusCode != 429 && resp.StatusCode < 500) {
				return nil, 0, fmt.Errorf("%s: HTTP %d", route, resp.StatusCode)
			}
		} else if attempt == 2 {
			return nil, 0, fmt.Errorf("%s: اتصال به ووکامرس ناموفق بود", route)
		}
		select {
		case <-ctx.Done():
			return nil, 0, ctx.Err()
		case <-time.After(time.Second << attempt):
		}
	}
}

// Request root properties because some WordPress installations filter _fields at the root.
var fields = map[string]string{
	"orders":              "id,number,status,currency,total,billing,discount_total,date_created_gmt,date_modified_gmt,date_paid_gmt,customer_id,payment_method,payment_method_title,line_items,refunds,coupon_lines",
	"customers":           "id,first_name,last_name,billing,date_created_gmt",
	"products":            "id,name,sku,type,status,price,stock_status,stock_quantity,variations,categories",
	"products/categories": "id,name,slug,parent",
	"variations":          "id,sku,stock_status,stock_quantity,price,attributes",
}

var nestedFields = map[string][]string{
	"line_items":   {"id", "product_id", "variation_id", "name", "quantity", "total", "image", "meta_data"},
	"refunds":      {"id", "total"},
	"categories":   {"id", "name"},
	"coupon_lines": {"id"},
	"attributes":   {"name", "option"},
}

func stripNested(fields map[string]json.RawMessage) error {
	if billing, exists := fields["billing"]; exists {
		var address struct {
			FirstName string `json:"first_name"`
			LastName  string `json:"last_name"`
			City      string `json:"city"`
			Phone     string `json:"phone"`
		}
		if err := json.Unmarshal(billing, &address); err != nil {
			return err
		}
		fields["billing"], _ = json.Marshal(address)
	}
	for key, allowed := range nestedFields {
		raw, exists := fields[key]
		if !exists {
			continue
		}
		var items []map[string]json.RawMessage
		if err := json.Unmarshal(raw, &items); err != nil {
			return err
		}
		filtered := make([]map[string]json.RawMessage, 0, len(items))
		for _, item := range items {
			entry := map[string]json.RawMessage{}
			for _, property := range allowed {
				if value, ok := item[property]; ok {
					entry[property] = value
				}
			}
			filtered = append(filtered, entry)
		}
		if key == "line_items" {
			// Keep only what profiles show: the thumbnail and the colour and size chosen.
			for _, item := range filtered {
				if image, ok := item["image"]; ok {
					var source struct {
						Src string `json:"src"`
					}
					if err := json.Unmarshal(image, &source); err != nil {
						return err
					}
					item["image"], _ = json.Marshal(source)
				}
				if meta, ok := item["meta_data"]; ok {
					var list []struct {
						Key     string `json:"key"`
						Display string `json:"display_value"`
					}
					if err := json.Unmarshal(meta, &list); err != nil {
						return err
					}
					kept := map[string]string{}
					for _, entry := range list {
						if entry.Key == "pa_color" || entry.Key == "pa_size" {
							kept[entry.Key] = entry.Display
						}
					}
					if len(kept) > 0 {
						item["meta_data"], _ = json.Marshal(kept)
					} else {
						delete(item, "meta_data")
					}
				}
			}
		}
		fields[key], _ = json.Marshal(filtered)
	}
	return nil
}

func selectRecord(raw json.RawMessage, selection string) (int64, map[string]json.RawMessage, error) {
	var record map[string]json.RawMessage
	if err := json.Unmarshal(raw, &record); err != nil {
		return 0, nil, err
	}
	var id int64
	if err := json.Unmarshal(record["id"], &id); err != nil || id <= 0 {
		return 0, nil, errors.New("invalid id")
	}
	out := map[string]json.RawMessage{}
	for _, field := range strings.Split(selection, ",") {
		if value, ok := record[field]; ok {
			out[field] = value
		}
	}
	if err := stripNested(out); err != nil {
		return 0, nil, err
	}
	return id, out, nil
}
