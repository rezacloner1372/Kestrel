package crm

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// Settings are edited in the admin panel and stored encrypted. CRM_SETTINGS_KEY
// supplies the key; without it a built-in local key is used.
type smsPattern struct {
	ID    int64    `json:"id"`
	Title string   `json:"title"`
	Text  string   `json:"text"`
	Vars  []string `json:"vars"`
}

type channelSettings struct {
	Username       string          `json:"username"`
	Password       string          `json:"password"`
	Sender         string          `json:"sender"`
	Mode           string          `json:"mode"`
	Patterns       []smsPattern    `json:"patterns"`
	Business       bool            `json:"business"`
	SafirKey       string          `json:"safir_key"`
	SafirBot       int64           `json:"safir_bot_id"`
	SafirTemplates []safirTemplate `json:"safir_templates"`
	Token          string          `json:"token"`
	Bot            string          `json:"bot"`
	Phone          string          `json:"phone"`
	BaleChat       string          `json:"bale_chat"`
	EitaChat       string          `json:"eita_chat"`
}

const settingsKeyEnv = "CRM_SETTINGS_KEY"

var settingsKey = func() []byte {
	secret := os.Getenv(settingsKeyEnv)
	if secret == "" {
		secret = "kestrel-local-settings-key"
	}
	sum := sha256.Sum256([]byte("kestrel/" + secret))
	return sum[:]
}()

var ErrSecretKey = errors.New("settings key is not ready")

func seal(plain []byte) ([]byte, error) {
	block, err := aes.NewCipher(settingsKey)
	if err != nil {
		return nil, ErrSecretKey
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, ErrSecretKey
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plain, nil), nil
}

func open(sealed []byte) ([]byte, error) {
	block, err := aes.NewCipher(settingsKey)
	if err != nil {
		return nil, ErrSecretKey
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, ErrSecretKey
	}
	if len(sealed) < gcm.NonceSize() {
		return nil, errors.New("saved settings are unreadable")
	}
	return gcm.Open(nil, sealed[:gcm.NonceSize()], sealed[gcm.NonceSize():], nil)
}

// loadSettings reads every channel into memory; environment values fill channels not yet saved.
func (a *app) loadSettings(ctx context.Context) error {
	env := MsgConfigFromEnv(os.Getenv)
	saved := map[string]channelSettings{}
	rows, err := a.pool.Query(ctx, `SELECT channel,value FROM crm_msg_settings`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var channel string
		var sealed []byte
		if err = rows.Scan(&channel, &sealed); err != nil {
			break
		}
		plain, err := open(sealed)
		var s channelSettings
		if err == nil && json.Unmarshal(plain, &s) == nil {
			saved[channel] = s
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	sms := channelSettings{Username: env.MelliUser, Password: env.MelliPass, Sender: env.MelliSender, Mode: "simple", Patterns: []smsPattern{}}
	if _, ok := saved["sms"]; ok {
		sms = saved["sms"]
	}
	bale := saved["bale"]
	eita := saved["eita"]
	test := saved["test"]
	a.msg = msgConfig{
		MelliUser: sms.Username, MelliPass: sms.Password, MelliSender: sms.Sender, Mode: sms.Mode, Patterns: sms.Patterns,
		BaleToken: or(bale.Token, env.BaleToken), BaleUser: or(bale.Bot, env.BaleUser), BaleBusiness: bale.Business, BaleSafirKey: or(bale.SafirKey, ""), BaleSafirBot: bale.SafirBot, BaleSafirTemplates: bale.SafirTemplates,
		EitaaToken: or(eita.Token, env.EitaaToken), EitaaUser: or(eita.Bot, env.EitaaUser),
		AdminPhone: or(test.Phone, env.AdminPhone),
		AdminChat:  map[string]string{"bale": or(test.BaleChat, env.AdminChat["bale"]), "eita": or(test.EitaChat, env.AdminChat["eita"])},
	}
	return nil
}

func before(s, sep string) string { return strings.TrimSpace(strings.SplitN(s, sep, 2)[0]) }
func after(s, sep string) string {
	parts := strings.SplitN(s, sep, 2)
	if len(parts) == 2 {
		return strings.TrimSpace(parts[1])
	}
	return ""
}
func or(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

func (a *app) saveSettings(ctx context.Context, channel string, s channelSettings, actor string) error {
	plain, _ := json.Marshal(s)
	sealed, err := seal(plain)
	if err != nil {
		return err
	}
	_, err = a.pool.Exec(ctx, `INSERT INTO crm_msg_settings(channel,value,updated_at,updated_by) VALUES($1,$2,now(),$3)
	  ON CONFLICT (channel) DO UPDATE SET value=EXCLUDED.value,updated_at=now(),updated_by=EXCLUDED.updated_by`, channel, sealed, actor)
	return err
}

// savedSettings returns one channel's stored settings, or empty values when nothing is saved yet.
func (a *app) savedSettings(ctx context.Context, channel string) channelSettings {
	var sealed []byte
	var s channelSettings
	if err := a.pool.QueryRow(ctx, `SELECT value FROM crm_msg_settings WHERE channel=$1`, channel).Scan(&sealed); err == nil {
		if plain, e := open(sealed); e == nil {
			_ = json.Unmarshal(plain, &s)
		}
	}
	return s
}

// msgSettingsView hides secrets and reports whether each one is present.
func (a *app) msgSettingsView(w http.ResponseWriter, r *http.Request, _ user) {
	sms, bale, eita, test := a.savedSettings(r.Context(), "sms"), a.savedSettings(r.Context(), "bale"), a.savedSettings(r.Context(), "eita"), a.savedSettings(r.Context(), "test")
	if sms.Mode == "" {
		sms.Mode = "simple"
	}
	view := map[string]any{
		"sms": map[string]any{"username": or(sms.Username, a.msg.MelliUser), "sender": or(sms.Sender, a.msg.MelliSender), "mode": sms.Mode, "patterns": sms.Patterns,
			"has_password": sms.Password != "" || a.msg.MelliPass != ""},
		"bale": map[string]any{"username": or(bale.Bot, a.msg.BaleUser), "has_token": bale.Token != "" || a.msg.BaleToken != "", "business": bale.Business,
			"has_safir": bale.SafirKey != "" && bale.SafirBot > 0, "safir_bot_id": fmt.Sprint(bale.SafirBot), "safir_templates": orTemplates(bale.SafirTemplates)},
		"eita":    map[string]any{"username": or(eita.Bot, a.msg.EitaaUser), "has_token": eita.Token != "" || a.msg.EitaaToken != ""},
		"test":    map[string]any{"phone": test.Phone, "bale_chat": test.BaleChat, "eita_chat": test.EitaChat},
		"env_key": os.Getenv(settingsKeyEnv) != "", "credit": nil,
	}
	if a.msgConfigured("sms") {
		credit, err := a.melliCredit(r.Context())
		if err != nil {
			view["credit_error"] = err.Error()
		} else {
			view["credit"] = credit
		}
	}
	send(w, 200, view)
}

// msgDelivery asks Melli Payamak about recently sent messages that have no final answer yet.
func (a *app) msgDelivery(w http.ResponseWriter, r *http.Request, _ user) {
	if !a.msgConfigured("sms") {
		fail(w, 409, "اول حساب ملی پیامک را تنظیم کن")
		return
	}
	rows, err := a.pool.Query(r.Context(), `SELECT id,reference FROM crm_msg_out WHERE channel='sms' AND status='sent' AND reference<>''
	  AND delivery NOT IN ('رسیده به گوشی','نرسیده به گوشی','خطای مخابراتی','خطای نامشخص','لیست سیاه','فیلتر شده','عدم پذیرش')
	  ORDER BY id DESC LIMIT 100`)
	if err != nil {
		fail(w, 500, "خواندن ارسال‌ها ناموفق بود")
		return
	}
	type item struct {
		id        int64
		reference string
	}
	var items []item
	for rows.Next() {
		var i item
		if rows.Scan(&i.id, &i.reference) != nil {
			break
		}
		items = append(items, i)
	}
	rows.Close()
	checked := 0
	for i, it := range items {
		if i > 0 {
			time.Sleep(150 * time.Millisecond)
		}
		code, err := a.melliDelivery(r.Context(), it.reference)
		if err != nil {
			if i == 0 {
				fail(w, 502, err.Error())
				return
			}
			continue
		}
		name, ok := deliveryNames[code]
		if !ok {
			name = "وضعیت " + strconv.Itoa(code)
		}
		_, _ = a.pool.Exec(r.Context(), `UPDATE crm_msg_out SET delivery=$2 WHERE id=$1`, it.id, name)
		checked++
	}
	send(w, 200, map[string]int{"checked": checked})
}

func (a *app) msgSettingsSave(w http.ResponseWriter, r *http.Request, u user) {
	channel := r.PathValue("channel")
	if channel != "sms" && channel != "bale" && channel != "eita" && channel != "test" {
		fail(w, 400, "کانال معتبر نیست")
		return
	}
	var in struct {
		Username, Password, Sender, Mode, Token, Bot, Phone, BaleChat, EitaChat string
		Business                                                                bool            `json:"business"`
		SafirKey                                                                string          `json:"safir_key"`
		SafirBotID                                                              string          `json:"safir_bot_id"`
		SafirTemplates                                                          []safirTemplate `json:"safir_templates"`
	}
	if !decode(w, r, &in) {
		return
	}
	s := a.savedSettings(r.Context(), channel)
	switch channel {
	case "sms":
		if in.Username != "" {
			s.Username = strings.TrimSpace(in.Username)
		}
		if in.Password != "" {
			s.Password = in.Password
		}
		if in.Sender != "" {
			s.Sender = strings.TrimSpace(in.Sender)
		}
		if in.Mode == "simple" || in.Mode == "pattern" {
			s.Mode = in.Mode
		}
		if len(a.msg.Patterns) > len(s.Patterns) {
			s.Patterns = a.msg.Patterns
		}
	case "bale", "eita":
		if in.Token != "" {
			s.Token = strings.TrimSpace(in.Token)
		}
		s.Bot = strings.TrimPrefix(strings.TrimSpace(in.Bot), "@")
		if channel == "bale" {
			if in.SafirKey != "" {
				s.SafirKey = strings.TrimSpace(in.SafirKey)
			}
			if in.SafirBotID != "" {
				n, err := strconv.ParseInt(in.SafirBotID, 10, 64)
				if err != nil || n <= 0 {
					fail(w, 400, "شناسهٔ عددی بازو برای سفیر معتبر نیست")
					return
				}
				s.SafirBot = n
			}
			if in.SafirTemplates != nil {
				s.SafirTemplates = in.SafirTemplates
			}
			s.Business = in.Business
			// getMe checks the token and fills in the bot's public username.
			if s.Token != "" {
				a.msg.BaleToken, a.msg.BaleBusiness = s.Token, s.Business
				if name, err := a.baleMe(r.Context()); err == nil {
					if s.Bot == "" {
						s.Bot = name
					}
				} else {
					fail(w, 502, err.Error())
					return
				}
			}
		}
	case "test":
		s.Phone = normalizePhone(in.Phone)
		s.BaleChat, s.EitaChat = strings.TrimSpace(in.BaleChat), strings.TrimSpace(in.EitaChat)
	}
	if err := a.saveSettings(r.Context(), channel, s, u.Username); err != nil {
		fail(w, 500, "ذخیرهٔ تنظیمات ناموفق بود")
		return
	}
	if err := a.loadSettings(r.Context()); err != nil {
		fail(w, 500, "خواندن تنظیمات ناموفق بود")
		return
	}
	send(w, 200, map[string]bool{"ok": true})
}

func orTemplates(list []safirTemplate) []safirTemplate {
	if list == nil {
		return []safirTemplate{}
	}
	return list
}
