package crm

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestNextRun(t *testing.T) {
	now := time.Date(2026, 12, 11, 9, 0, 0, 0, tehran)
	cases := []struct {
		name     string
		settings job
		want     time.Time
	}{
		{"every six hours", job{Minutes: 360}, now.Add(6 * time.Hour)},
		{"daily later today", job{DailyAt: "10:30"}, time.Date(2026, 12, 11, 10, 30, 0, 0, tehran)},
		{"daily tomorrow", job{DailyAt: "08:00"}, time.Date(2026, 12, 12, 8, 0, 0, 0, tehran)},
		{"exact time advances to tomorrow", job{DailyAt: "09:00"}, time.Date(2026, 12, 12, 9, 0, 0, 0, tehran)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := nextRun(tc.settings, now); !got.Equal(tc.want) {
				t.Fatalf("next = %s; want %s", got, tc.want)
			}
		})
	}
}

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestWooGETOnlyAndKeepsCredentialsOutOfURL(t *testing.T) {
	w, err := newWoo("https://store.example/wp-json/wc/v3", "ck_test:cs_test")
	if err != nil {
		t.Fatal(err)
	}
	w.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodGet || r.URL.Path != "/wp-json/wc/v3/orders" || r.URL.RawQuery != "per_page=1" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		key, secret, ok := r.BasicAuth()
		if !ok || key != "ck_test" || secret != "cs_test" {
			t.Fatal("missing HTTP basic authentication")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"X-Wp-Totalpages": {"3"}}, Body: io.NopCloser(strings.NewReader(`[{"id":42}]`))}, nil
	})
	data, pages, err := w.list(context.Background(), "orders", url.Values{"per_page": {"1"}})
	if err != nil || pages != 3 || len(data) != 1 {
		t.Fatalf("data=%v pages=%d err=%v", data, pages, err)
	}
	if _, err := newWoo("http://store.example", "ck_test:cs_test"); err == nil {
		t.Fatal("non-TLS WooCommerce URL accepted")
	}
}

func TestWooRedirectIsNotFollowed(t *testing.T) {
	w, err := newWoo("https://store.example/wp-json/wc/v3", "ck_test:cs_test")
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	w.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls > 1 {
			return nil, fmt.Errorf("followed redirect to %s", r.URL)
		}
		return &http.Response{StatusCode: 302, Header: http.Header{"Location": {"https://different.example"}}, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	_, _, err = w.list(context.Background(), "orders", nil)
	if err == nil || !strings.Contains(err.Error(), "302") || calls != 1 {
		t.Fatalf("calls=%d err=%v", calls, err)
	}
}

func TestGrowthImportAndPhone(t *testing.T) {
	rows, err := parseCSV([]byte("\ufeffTop queries,Clicks\nست اسفنجی,12\n"))
	if err != nil || len(rows) != 1 || rows[0]["Top queries"] != "ست اسفنجی" {
		t.Fatalf("rows=%v err=%v", rows, err)
	}
	if _, err := parseCSV([]byte("Clicks,Clicks\n1,2")); err == nil {
		t.Fatal("accepted duplicate columns")
	}
	for _, phone := range []string{"۰۹۱۲۱۲۳۴۵۶۷", "+۹۸ (۹۱۲) ۱۲۳۴۵۶۷", "00989121234567"} {
		if got := normalizePhone(phone); got != "09121234567" {
			t.Fatalf("%q normalized to %q", phone, got)
		}
	}
	if got := normalizePhone("9121234567bad"); got != "" {
		t.Fatalf("accepted %q", got)
	}
}
