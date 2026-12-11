package crm

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func (a *app) msgStatus(w http.ResponseWriter, r *http.Request, _ user) {
	type channel struct {
		Configured bool   `json:"configured"`
		Hint       string `json:"hint"`
		Subscribed int    `json:"subscribed"`
		OptedOut   int    `json:"opted_out"`
	}
	out := map[string]channel{}
	for _, c := range msgChannels {
		var subscribed, opted int
		_ = a.pool.QueryRow(r.Context(), `SELECT count(*) FILTER (WHERE address<>''),count(*) FILTER (WHERE opted_out) FROM crm_msg_contacts WHERE channel=$1`, c).Scan(&subscribed, &opted)
		state := channel{Configured: a.msgConfigured(c), Subscribed: subscribed, OptedOut: opted, Hint: "متغیر محیطی این کانال تنظیم نشده است"}
		switch {
		case c == "sms" && state.Configured:
			state.Hint = "ارسال از خط " + a.msg.MelliSender
		case c == "bale" && state.Configured:
			state.Hint = "ربات @" + a.msg.BaleUser
		case c == "eita" && state.Configured:
			state.Hint = "ربات @" + a.msg.EitaaUser
		}
		out[c] = state
	}
	var templates, campaigns, history, contacts json.RawMessage
	_ = a.pool.QueryRow(r.Context(), `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY (code IS NULL),id),'[]') FROM
	  (SELECT id,code,title,body FROM crm_msg_templates t) t`).Scan(&templates)
	_ = a.pool.QueryRow(r.Context(), `SELECT coalesce(jsonb_agg(to_jsonb(c)),'[]') FROM
	  (SELECT c.id,c.channel,c.label,c.recipients,c.created_by,c.created_at,s.sent,s.delivered,s.failed,s.waiting
	   FROM crm_msg_campaigns c LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE o.status='sent') AS sent,
	     count(*) FILTER (WHERE o.delivery='رسیده به گوشی') AS delivered,count(*) FILTER (WHERE o.status='failed') AS failed,
	     count(*) FILTER (WHERE o.status IN ('queued','sending')) AS waiting FROM crm_msg_out o WHERE o.campaign=c.id) s ON true
	   ORDER BY c.id DESC LIMIT 20) c`).Scan(&campaigns)
	_ = a.pool.QueryRow(r.Context(), `SELECT coalesce(jsonb_agg(to_jsonb(o)),'[]') FROM
	  (SELECT o.id,o.campaign,o.channel,o.person,o.label,o.status,o.error,o.delivery,o.reference,o.pattern,o.created_by,o.created_at,o.sent_at FROM crm_msg_out o ORDER BY o.id DESC LIMIT 60) o`).Scan(&history)
	_ = a.pool.QueryRow(r.Context(), `SELECT coalesce(jsonb_agg(jsonb_build_object('person',person,'channel',channel,'address',address,'opted_out',opted_out,'blocked',blocked)),'[]')
	  FROM crm_msg_contacts WHERE address<>'' OR opted_out OR blocked`).Scan(&contacts)
	for _, list := range []*json.RawMessage{&templates, &campaigns, &history, &contacts} {
		if len(*list) == 0 {
			*list = json.RawMessage("[]")
		}
	}
	send(w, 200, map[string]json.RawMessage{"channels": raw(out), "templates": templates, "campaigns": campaigns, "history": history, "contacts": contacts,
		"weekly_cap": raw(msgWeeklyCap), "test_target": raw(len(a.testTargets()) > 0), "mode": raw(or(a.msg.Mode, "simple")), "patterns": raw(a.msg.Patterns),
		"bale_routes": raw(a.baleRoutes()), "safir_templates": raw(a.msg.BaleSafirTemplates), "contacts_blocked": raw(a.blockedCount()),
		"delivered": raw(a.msgDelivered())})
}

func raw(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func (a *app) testTargets() map[string]string {
	out := map[string]string{}
	if normalizePhone(a.msg.AdminPhone) != "" {
		out["sms"] = normalizePhone(a.msg.AdminPhone)
	}
	for channel, chat := range a.msg.AdminChat {
		if chat != "" {
			out[channel] = chat
		}
	}
	return out
}

func (a *app) msgTest(w http.ResponseWriter, r *http.Request, _ user) {
	var in struct {
		Channel string `json:"channel"`
	}
	if !decode(w, r, &in) {
		return
	}
	target := a.testTargets()[in.Channel]
	if !a.msgConfigured(in.Channel) {
		fail(w, 409, "این کانال هنوز تنظیم نشده است")
		return
	}
	if target == "" {
		fail(w, 409, "شماره یا شناسهٔ گیرندهٔ آزمایشی در تنظیمات سرور ثبت نشده است")
		return
	}
	text, route := "پیام آزمایشی "+a.brand.Business()+" CRM\n"+msgFooter, ""
	if in.Channel != "sms" {
		text = "پیام آزمایشی " + a.brand.Business() + " CRM"
	}
	ref, err := a.deliver(r.Context(), in.Channel, target, text, 0, route, msgExtra{}, 0)
	if err != nil {
		fail(w, 502, err.Error())
		return
	}
	send(w, 200, map[string]string{"reference": ref})
}

func (a *app) msgTemplates(w http.ResponseWriter, r *http.Request, _ user) {
	var in struct{ Title, Body string }
	if !decode(w, r, &in) {
		return
	}
	in.Title, in.Body = strings.TrimSpace(in.Title), strings.TrimSpace(in.Body)
	if in.Title == "" || len([]rune(in.Title)) > 60 || in.Body == "" || len([]rune(in.Body)) > msgMaxBody {
		fail(w, 400, "عنوان تا ۶۰ و متن تا ۶۲۰ نویسه لازم است")
		return
	}
	var id int64
	if err := a.pool.QueryRow(r.Context(), `INSERT INTO crm_msg_templates(title,body) VALUES($1,$2) RETURNING id`, in.Title, in.Body).Scan(&id); err != nil {
		fail(w, 500, "ذخیرهٔ قالب ناموفق بود")
		return
	}
	send(w, 201, map[string]int64{"id": id})
}

func (a *app) msgDeleteTemplate(w http.ResponseWriter, r *http.Request, _ user) {
	var id int64
	if _, err := fmt.Sscanf(r.PathValue("id"), "%d", &id); err != nil {
		fail(w, 404, "قالب پیدا نشد")
		return
	}
	tag, err := a.pool.Exec(r.Context(), `DELETE FROM crm_msg_templates WHERE id=$1 AND code IS NULL`, id)
	if err != nil {
		fail(w, 500, "حذف قالب ناموفق بود")
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 409, "قالب‌های پیش‌فرض قابل حذف نیستند")
		return
	}
	send(w, 200, map[string]bool{"ok": true})
}

// msgLink returns a personal join link: opening it and pressing Start ties the chat to the lead.
func (a *app) msgLink(w http.ResponseWriter, r *http.Request, _ user) {
	person, channel := r.URL.Query().Get("person"), r.URL.Query().Get("channel")
	user := map[string]string{"bale": a.msg.BaleUser, "eita": a.msg.EitaaUser}[channel]
	if personPattern.FindString(person) == "" || user == "" || !a.msgConfigured(channel) {
		fail(w, 409, "این کانال برای ساخت لینک عضویت آماده نیست")
		return
	}
	var code string
	err := a.pool.QueryRow(r.Context(), `SELECT code FROM crm_msg_links WHERE person=$1 AND channel=$2 ORDER BY created_at DESC LIMIT 1`, person, channel).Scan(&code)
	if errors.Is(err, pgx.ErrNoRows) {
		var raw [8]byte
		_, _ = rand.Read(raw[:])
		code = hex.EncodeToString(raw[:])
		_, err = a.pool.Exec(r.Context(), `INSERT INTO crm_msg_links(code,person,channel) VALUES($1,$2,$3)`, code, person, channel)
	}
	if err != nil {
		fail(w, 500, "ساخت لینک ناموفق بود")
		return
	}
	send(w, 200, map[string]string{"url": "https://" + map[string]string{"bale": "ble.ir", "eita": "eitaa.com"}[channel] + "/" + user + "?start=" + code})
}

func (a *app) msgContact(w http.ResponseWriter, r *http.Request, _ user) {
	var in struct {
		Person, Channel string
		OptedOut        bool `json:"opted_out"`
	}
	if !decode(w, r, &in) {
		return
	}
	if personPattern.FindString(in.Person) == "" || (in.Channel != "sms" && in.Channel != "bale" && in.Channel != "eita") {
		fail(w, 400, "مشتری یا کانال معتبر نیست")
		return
	}
	if _, err := a.pool.Exec(r.Context(), `INSERT INTO crm_msg_contacts(person,channel,opted_out,updated_at) VALUES($1,$2,$3,now())
	  ON CONFLICT (person,channel) DO UPDATE SET opted_out=EXCLUDED.opted_out,updated_at=now()`, in.Person, in.Channel, in.OptedOut); err != nil {
		fail(w, 500, "ذخیرهٔ وضعیت مشتری ناموفق بود")
		return
	}
	send(w, 200, map[string]bool{"ok": true})
}

var _ = context.Background
var _ = time.Second

func (a *app) msgDelivered() int {
	var n int
	_ = a.pool.QueryRow(context.Background(), `SELECT count(*) FROM crm_msg_out WHERE delivery='رسیده به گوشی'`).Scan(&n)
	return n
}

func (a *app) baleRoutes() []string {
	out := []string{}
	if a.msg.BaleToken != "" {
		out = append(out, "bot")
	}
	if a.safirReady() {
		out = append(out, "safir")
	}
	return out
}

func (a *app) blockedCount() int {
	var n int
	_ = a.pool.QueryRow(context.Background(), `SELECT count(*) FROM crm_msg_contacts WHERE blocked`).Scan(&n)
	return n
}
