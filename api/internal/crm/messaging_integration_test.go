//go:build integration

package crm

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"kestrel/internal/platform/db"
)

func msgApp(t *testing.T) (*app, *pgxpool.Pool, *[]string) {
	t.Helper()
	ctx := context.Background()
	pool, err := db.Open(ctx, os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { pool.Close() })
	if _, err = pool.Exec(ctx, schema); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `TRUNCATE crm_msg_out, crm_msg_campaigns, crm_msg_contacts, crm_msg_links
	  RESTART IDENTITY CASCADE`); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO crm_woo(kind,id,payload) VALUES('orders',990001,'{"customer_id":"77","billing":{"phone":"09120000000"},"date_created_gmt":"2026-09-01T00:00:00"}'),
	  ('orders',990002,'{"customer_id":"0","billing":{"phone":"09130000000"},"date_created_gmt":"2026-09-01T00:00:00"}') ON CONFLICT DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `DELETE FROM crm_woo WHERE id IN (990001,990002)`) })
	sent := []string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		sent = append(sent, r.Form.Get("to")+"|"+r.Form.Get("text"))
		_, _ = w.Write([]byte(`"SZ5X-abc-123456"`))
	}))
	t.Cleanup(server.Close)
	t.Cleanup(func() { melliBase = "https://rest.payamak-panel.com/api/SendSMS/" })
	melliBase = server.URL + "/"
	a := &app{pool: pool, msgHTTP: server.Client(), msg: msgConfig{MelliUser: "u", MelliPass: "p", MelliSender: "5000123"}}
	return a, pool, &sent
}

func TestMessageQueueIntegration(t *testing.T) {
	a, pool, sent := msgApp(t)
	ctx := context.Background()
	// account:77 has a phone, guest:09130000000 is the phone itself, account:5 has none.
	body := `{"channel":"sms","label":"بررسی","confirm":false,"recipients":[{"person":"account:77","text":"سلام {name}"},{"person":"guest:09130000000","text":"سلام"},{"person":"account:5","text":"سلام"}]}`
	rec := httptest.NewRecorder()
	a.msgSend(rec, httptest.NewRequest(http.MethodPost, "/api/messaging/send", strings.NewReader(body)), user{Username: "admin", Role: "admin"})
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"accepted":2`) || !strings.Contains(rec.Body.String(), `"no_address":1`) {
		t.Fatalf("preview = %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	a.msgSend(rec, httptest.NewRequest(http.MethodPost, "/api/messaging/send", strings.NewReader(strings.Replace(body, `"confirm":false`, `"confirm":true`, 1))), user{Username: "admin"})
	if rec.Code != 200 {
		t.Fatalf("send = %d %s", rec.Code, rec.Body.String())
	}
	var queued int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM crm_msg_out WHERE status='queued'`).Scan(&queued)
	if queued != 2 {
		t.Fatalf("queued = %d", queued)
	}
	// Outside sending hours nothing goes out; inside them the queue drains with the opt-out footer.
	clock := msgNow
	defer func() { msgNow = clock }()
	msgNow = func() time.Time { return time.Now().In(tehran).Add(-14 * time.Hour) }
	if h := time.Now().In(tehran).Hour(); h >= 8 && h < 22 {
		_ = a.flushQueue(ctx)
		if len(*sent) != 0 {
			t.Fatalf("sent outside hours: %v", *sent)
		}
	}
	msgNow = func() time.Time { return time.Date(2026, 9, 1, 12, 0, 0, 0, tehran) }
	if err := a.flushQueue(ctx); err != nil {
		t.Fatal(err)
	}
	if len(*sent) != 2 || !strings.Contains((*sent)[0], "|سلام") || !strings.Contains((*sent)[0], "لغو۱۱") {
		t.Fatalf("sent = %v", *sent)
	}
	var status string
	_ = pool.QueryRow(ctx, `SELECT status FROM crm_msg_out ORDER BY id LIMIT 1`).Scan(&status)
	if status != "sent" {
		t.Fatalf("status = %s", status)
	}
	var campaigns int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM crm_msg_campaigns WHERE recipients=2`).Scan(&campaigns)
	if campaigns != 1 {
		t.Fatalf("campaigns = %d", campaigns)
	}
}
