package crm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Provider settings come from the admin panel (encrypted at rest) or, before
// they are saved there, from the environment.
type msgConfig struct {
	MelliUser, MelliPass, MelliSender, Mode string
	Patterns                                []smsPattern
	BaleBusiness                            bool
	BaleToken, BaleUser                     string
	BaleSafirKey                            string
	BaleSafirBot                            int64
	BaleSafirTemplates                      []safirTemplate
	EitaaToken, EitaaUser                   string
	AdminPhone                              string
	AdminChat                               map[string]string // channel -> chat id for the test button
}

const (
	msgFooter        = "لغو۱۱"
	msgWeeklyCap     = 3
	msgMaxRecipients = 3000
	msgMaxBody       = 620
)

var msgBases = map[string]string{"bale": "https://tapi.bale.ai", "eita": "https://eitaayar.ir/api"}

// Melli Payamak REST operations share one base URL.
var melliBase = "https://rest.payamak-panel.com/api/SendSMS/"

const melliPatternURL = "https://api.payamak-panel.com/post/SharedService.asmx/SharedServiceBodyAdd"

var msgChannels = []string{"sms", "bale", "eita"}

var msgNow = time.Now

var personPattern = regexp.MustCompile(`^(account:\d{1,12}|guest:09\d{9})$`)
var linkPattern = regexp.MustCompile(`^[0-9a-f]{16}$`)

var melliErrors = map[string]string{
	"2": "اعتبار کافی نیست", "3": "محدودیت ارسال روزانه", "4": "محدودیت حجم ارسال", "5": "شماره فرستنده معتبر نیست",
	"6": "سامانه در حال به‌روزرسانی است", "7": "متن حاوی کلمهٔ فیلترشده است", "9": "ارسال از خط عمومی ممکن نیست",
	"10": "حساب فعال نیست", "11": "ارسال نشد", "12": "مدارک حساب کامل نیست", "14": "متن حاوی لینک است",
	"15": "متن بدون «لغو۱۱» است", "16": "شمارهٔ گیرنده پیدا نشد", "17": "متن پیامک خالی است", "18": "شمارهٔ گیرنده نامعتبر است",
	"19": "از محدودیت ساعتی گذشتی", "35": "شماره در لیست سیاه است",
	"-1": "دسترسی به این سرویس غیرفعال است", "-2": "هر بار فقط یک شماره", "-3": "خط خدماتی تعریف نشده است", "-4": "کد الگو تأیید نشده است",
	"-5": "مقدارها با متن الگو همخوانی ندارد", "-6": "خطای داخلی ملی پیامک", "-7": "خطای خط ارسال", "-10": "مقدارها حاوی لینک است",
	"UserNameAndPasswordFailed": "نام کاربری یا رمز ملی پیامک اشتباه است", "InvalidCredit": "اعتبار کافی نیست",
	"-109": "IP مجاز تنظیم نشده است", "-110": "به‌جای رمز باید ApiKey بسازی", "-108": "IP به دلیل تلاش ناموفق مسدود شده است",
}

func (a *app) msgConfigured(channel string) bool {
	switch channel {
	case "sms":
		return a.msg.MelliUser != "" && a.msg.MelliPass != "" && a.msg.MelliSender != ""
	case "bale":
		return a.msg.BaleToken != "" || a.safirReady()
	case "eita":
		return a.msg.EitaaToken != ""
	}
	return false
}

func (a *app) msgToken(channel string) string {
	if channel == "bale" {
		return a.msg.BaleToken
	}
	return a.msg.EitaaToken
}

func (a *app) melliPatternRequest(ctx context.Context, title, text string) *http.Request {
	form := url.Values{"username": {a.msg.MelliUser}, "password": {a.msg.MelliPass}, "title": {title}, "body": {text}, "blackListId": {"1"}}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, melliPatternURL, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return req
}

func (a *app) msgURL(channel string, method string) string {
	base := msgBases[channel]
	if channel == "bale" {
		if a.msg.BaleBusiness {
			return base + "/business/bot" + url.PathEscape(a.msg.BaleToken) + "/" + method
		}
		return base + "/bot" + url.PathEscape(a.msg.BaleToken) + "/" + method
	}
	return base + "/" + url.PathEscape(a.msg.EitaaToken) + "/" + method
}

// baleMe validates the Bale token and returns the bot's username.
func (a *app) baleMe(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, msgBases["bale"]+"/bot"+url.PathEscape(a.msg.BaleToken)+"/getMe", nil)
	if err != nil {
		return "", err
	}
	res, err := a.msgHTTP.Do(req)
	if err != nil {
		return "", errors.New("ارتباط با بله برقرار نشد")
	}
	defer res.Body.Close()
	var reply struct {
		OK     bool `json:"ok"`
		Result struct {
			Username string `json:"username"`
		} `json:"result"`
		Description string `json:"description"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&reply) != nil {
		return "", errors.New("پاسخ نامعتبر بله")
	}
	if !reply.OK {
		return "", errors.New("بله: " + first(reply.Description, "توکن ربات قبول نشد"))
	}
	return strings.TrimPrefix(reply.Result.Username, "@"), nil
}

// errRetry asks the queue to hold a message until the provider's rate limit resets.
type errRetry struct{ seconds int }

func asRetry(err error) (errRetry, bool) {
	r, ok := err.(errRetry)
	return r, ok
}

func (e errRetry) Error() string {
	return fmt.Sprintf("محدودیت ارسال؛ %d ثانیه صبر کن", e.seconds)
}

// melliCall posts one REST operation and returns the provider's reply.
func (a *app) melliCall(ctx context.Context, op string, form url.Values) (string, error) {
	form.Set("username", a.msg.MelliUser)
	form.Set("password", a.msg.MelliPass)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, melliBase+op, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := a.msgHTTP.Do(req)
	if err != nil {
		return "", errors.New("ارتباط با ملی پیامک برقرار نشد")
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 8192))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", fmt.Errorf("پاسخ ملی پیامک: %s", strings.TrimSpace(string(raw)))
	}
	return strings.TrimSpace(string(raw)), nil
}

// melliReply reads a Melli Payamak REST answer. Replies come either as a quoted
// value or as {"Value":…,"RetStatus":…,"StrRetStatus":…}.
func melliReply(raw string) (value string, ok bool, status string) {
	var object struct {
		Value        json.RawMessage `json:"Value"`
		RetStatus    json.RawMessage `json:"RetStatus"`
		StrRetStatus string          `json:"StrRetStatus"`
	}
	rest := strings.TrimSpace(raw)
	if strings.HasPrefix(rest, "{") && json.Unmarshal([]byte(rest), &object) == nil && len(object.RetStatus) > 0 {
		var text string
		if json.Unmarshal(object.Value, &text) == nil {
			value = text
		} else {
			value = strings.TrimSpace(string(object.Value))
		}
		var code string
		if json.Unmarshal(object.RetStatus, &code) == nil {
			return value, code == "1" || code == "True" || code == "true", object.StrRetStatus
		}
		var number int
		return value, json.Unmarshal(object.RetStatus, &number) == nil && number == 1, object.StrRetStatus
	}
	if json.Unmarshal([]byte(rest), &value) == nil {
		return value, true, ""
	}
	return rest, true, ""
}

func melliResult(raw string) (string, error) {
	value, ok, status := melliReply(raw)
	if !ok {
		if message, known := melliErrors[status]; known {
			return "", fmt.Errorf("ملی پیامک: %s", message)
		}
		return "", fmt.Errorf("ملی پیامک: %s", first(status, "درخواست انجام نشد"))
	}
	value = strings.TrimSpace(value)
	if value == "" {
		return "", errors.New("ملی پیامک پاسخی برنگرداند")
	}
	if code, bad := melliError(value); bad {
		return "", fmt.Errorf("ملی پیامک: %s (کد %s)", code, value)
	}
	return value, nil
}

func melliError(value string) (string, bool) {
	if message, ok := melliErrors[value]; ok {
		return message, true
	}
	if n, err := strconv.Atoi(value); err == nil && n < 0 {
		return "خطای حساب (" + value + ")", true
	}
	if n, err := strconv.Atoi(value); err == nil && n < 19 && n != 1 && n != 0 {
		return "خطای ملی پیامک " + value, true
	}
	return "", false
}

// melliCredit returns the panel balance as a number of SMS messages.
func (a *app) melliCredit(ctx context.Context) (float64, error) {
	raw, err := a.melliCall(ctx, "GetCredit", url.Values{})
	if err != nil {
		return 0, err
	}
	value, ok, status := melliReply(raw)
	if !ok {
		return 0, fmt.Errorf("ملی پیامک: %s", first(status, "اعتبار خوانده نشد"))
	}
	value = strings.TrimSpace(value)
	if value == "" || value == "null" {
		return 0, errors.New("ملی پیامک اعتبار را برنگرداند")
	}
	credit, err := strconv.ParseFloat(value, 64)
	if err != nil {
		return 0, fmt.Errorf("پاسخ نامعتبر اعتبار: %s", raw)
	}
	return credit, nil
}

// melliDelivery asks for one sent message; codes come back as a number or a one-item list.
func (a *app) melliDelivery(ctx context.Context, reference string) (int, error) {
	raw, err := a.melliCall(ctx, "GetDeliveries2", url.Values{"recId": {reference}, "recID": {reference}})
	if err != nil {
		return 0, err
	}
	value, ok, status := melliReply(raw)
	if !ok {
		return 0, fmt.Errorf("ملی پیامک: %s", first(status, "گزارش تحویل در دسترس نیست"))
	}
	value = strings.TrimSpace(value)
	if strings.HasPrefix(value, "[") {
		var list []json.Number
		if json.Unmarshal([]byte(value), &list) == nil && len(list) > 0 {
			value = list[0].String()
		}
	}
	code, err := strconv.Atoi(strings.Trim(value, `"`))
	if err != nil {
		return 0, fmt.Errorf("پاسخ نامعتبر تحویل: %s", raw)
	}
	return code, nil
}

var deliveryNames = map[int]string{
	0: "ارسال‌شده به مخابرات", 1: "رسیده به گوشی", 2: "نرسیده به گوشی", 3: "خطای مخابراتی", 5: "خطای نامشخص",
	8: "رسیده به مخابرات", 16: "نرسیده به مخابرات", 35: "لیست سیاه", 100: "نامشخص", 200: "ارسال شده", 300: "فیلتر شده",
	400: "در لیست ارسال", 500: "عدم پذیرش",
}

func deliveryFinal(code int) bool {
	switch code {
	case 1, 2, 3, 5, 35, 300, 500:
		return true
	}
	return false
}

func (a *app) msgPatterns(w http.ResponseWriter, r *http.Request, u user) {
	if !a.msgConfigured("sms") {
		fail(w, 409, "اول حساب ملی پیامک را تنظیم کن")
		return
	}
	var in struct {
		Title string   `json:"title"`
		Text  string   `json:"text"`
		Vars  []string `json:"vars"`
	}
	if !decode(w, r, &in) {
		return
	}
	in.Title, in.Text = strings.TrimSpace(in.Title), strings.TrimSpace(in.Text)
	places := len(regexp.MustCompile(`\{\d+\}`).FindAllStringIndex(in.Text, -1))
	if in.Title == "" || len([]rune(in.Title)) > 60 || in.Text == "" || len([]rune(in.Text)) > msgMaxBody || len(in.Vars) != places {
		fail(w, 400, "برای هر متغیر {0} {1} … متن یک مقدار انتخاب کن")
		return
	}
	for _, v := range in.Vars {
		if !strings.HasPrefix(v, "var:") && !strings.HasPrefix(v, "text:") {
			fail(w, 400, "متغیرهای الگو معتبر نیستند")
			return
		}
	}
	res, err := a.msgHTTP.Do(a.melliPatternRequest(r.Context(), in.Title, in.Text))
	if err != nil {
		fail(w, 502, "ارتباط با ملی پیامک برقرار نشد")
		return
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
	// The service answers with XML like <int xmlns="…">123456</int>.
	number := regexp.MustCompile(`<int[^>]*>\s*(-?\d+)\s*</int>`).FindStringSubmatch(string(raw))
	if number == nil {
		number = regexp.MustCompile(`^-?(\d+)$`).FindStringSubmatch(strings.TrimSpace(string(raw)))
	}
	if number == nil {
		fail(w, 502, "پاسخ ثبت الگو نامعتبر بود")
		return
	}
	id, _ := strconv.ParseInt(number[1], 10, 64)
	if res.StatusCode < 200 || res.StatusCode >= 300 || id <= 0 {
		if id == 0 {
			fail(w, 502, "نام کاربری یا رمز ملی پیامک درست نیست")
			return
		}
		fail(w, 502, "ملی پیامک الگو را ثبت نکرد (پاسخ "+number[1]+")")
		return
	}
	s := a.savedSettings(r.Context(), "sms")
	s.Patterns = append(s.Patterns, smsPattern{ID: id, Title: in.Title, Text: in.Text, Vars: in.Vars})
	if err = a.saveSettings(r.Context(), "sms", s, u.Username); err != nil || a.loadSettings(r.Context()) != nil {
		fail(w, 500, "ذخیرهٔ الگو ناموفق بود")
		return
	}
	send(w, 201, map[string]int64{"id": id})
}

func (a *app) msgDeletePattern(w http.ResponseWriter, r *http.Request, u user) {
	var id int64
	if _, err := fmt.Sscanf(r.PathValue("id"), "%d", &id); err != nil {
		fail(w, 404, "الگو پیدا نشد")
		return
	}
	s := a.savedSettings(r.Context(), "sms")
	kept := []smsPattern{}
	for _, p := range s.Patterns {
		if p.ID != id {
			kept = append(kept, p)
		}
	}
	if len(kept) == len(s.Patterns) {
		fail(w, 404, "الگو پیدا نشد")
		return
	}
	s.Patterns = kept
	if err := a.saveSettings(r.Context(), "sms", s, u.Username); err != nil || a.loadSettings(r.Context()) != nil {
		fail(w, 500, "حذف الگو ناموفق بود")
		return
	}
	send(w, 200, map[string]bool{"ok": true})
}

func tern(c bool, a, b string) string {
	if c {
		return a
	}
	return b
}

func first(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// messaging runs the send queue and listens for chat opt-ins and opt-outs.
func (a *app) messaging(ctx context.Context) {
	for {
		if err := a.flushQueue(ctx); err != nil && ctx.Err() == nil {
			slog.Error("messaging", "error", err)
		}
		for _, channel := range []string{"bale", "eita"} {
			if a.msgConfigured(channel) {
				a.readUpdates(ctx, channel)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(4 * time.Second):
		}
	}
}

func (a *app) flushQueue(ctx context.Context) error {
	// Messages wait outside 08:00–22:00 Tehran time.
	if h := msgNow().In(tehran).Hour(); h < 8 || h >= 22 {
		return nil
	}
	// A stuck SMS may already have gone out, so it is not retried; chat messages are.
	if _, err := a.pool.Exec(ctx, `UPDATE crm_msg_out SET status='failed',error='نتیجهٔ ارسال نامشخص است'
	  WHERE status='sending' AND claimed_at<now()-interval '10 minutes' AND channel='sms' AND reference=''`); err != nil {
		return err
	}
	if _, err := a.pool.Exec(ctx, `UPDATE crm_msg_out SET status='queued',claimed_at=NULL
	  WHERE status='sending' AND claimed_at<now()-interval '10 minutes' AND channel<>'sms'`); err != nil {
		return err
	}
	rows, err := a.pool.Query(ctx, `UPDATE crm_msg_out SET status='sending',claimed_at=now() WHERE id IN
	  (SELECT id FROM crm_msg_out WHERE status='queued' AND (claimed_at IS NULL OR claimed_at<=now()) ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED)
	  RETURNING id,channel,person,address,body,pattern,vars,route,extra::text`)
	if err != nil {
		return err
	}
	type job struct {
		id      int64
		channel string
		address string
		body    string
		pattern int64
		vars    string
		person  string
		route   string
		extra   []byte
	}
	var jobs []job
	for rows.Next() {
		var j job
		if err = rows.Scan(&j.id, &j.channel, &j.person, &j.address, &j.body, &j.pattern, &j.vars, &j.route, &j.extra); err != nil {
			break
		}
		jobs = append(jobs, j)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	for i, j := range jobs {
		if i > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(300 * time.Millisecond):
			}
		}
		var extra msgExtra
		_ = json.Unmarshal(j.extra, &extra)
		ref, sendErr := a.deliver(ctx, j.channel, j.address, tern(j.pattern > 0, j.vars, j.body), j.pattern, j.route, extra, j.id)
		if _, gone := sendErr.(errNotBale); gone {
			_, _ = a.pool.Exec(ctx, `INSERT INTO crm_msg_contacts(person,channel,opted_out,blocked,updated_at) VALUES($1,'bale',false,true,now())
			  ON CONFLICT (person,channel) DO UPDATE SET blocked=true,updated_at=now()`, j.person)
		}
		if retry, hold := asRetry(sendErr); hold {
			_, _ = a.pool.Exec(ctx, `UPDATE crm_msg_out SET status='queued',claimed_at=now()+make_interval(secs=>$2) WHERE id=$1`, j.id, retry.seconds)
			continue
		}
		if sendErr != nil {
			_, _ = a.pool.Exec(ctx, `UPDATE crm_msg_out SET status='failed',error=left($2,300) WHERE id=$1`, j.id, sendErr.Error())
			continue
		}
		_, _ = a.pool.Exec(ctx, `UPDATE crm_msg_out SET status='sent',error=$2,sent_at=now() WHERE id=$1`, j.id, ref)
	}
	return nil
}

var stopWords = []string{"لغو", "لغو۱۱", "لغو11", "stop", "unsubscribe"}

func msgIsStop(text string) bool {
	t := strings.ToLower(strings.Join(strings.Fields(text), " "))
	for _, w := range stopWords {
		if t == w || (strings.ContainsAny(w[0:1], "su") && strings.HasPrefix(t, w+" ")) {
			return true
		}
	}
	return false
}

func (a *app) resolveAddress(ctx context.Context, person, channel string) string {
	if personPattern.FindString(person) == "" {
		return ""
	}
	if channel == "sms" {
		if strings.HasPrefix(person, "guest:") {
			return strings.TrimPrefix(person, "guest:")
		}
		var phone string
		_ = a.pool.QueryRow(ctx, `SELECT payload #>> '{billing,phone}' FROM crm_woo WHERE kind='orders'
		  AND payload->>'customer_id'=$1 AND coalesce(payload #>> '{billing,phone}','')<>''
		  ORDER BY id DESC NULLS LAST LIMIT 1`, strings.TrimPrefix(person, "account:")).Scan(&phone)
		return normalizePhone(phone)
	}
	var address string
	_ = a.pool.QueryRow(ctx, `SELECT address FROM crm_msg_contacts WHERE person=$1 AND channel=$2`, person, channel).Scan(&address)
	return address
}

func (a *app) msgOverCap(ctx context.Context, person, channel string) bool {
	var n int
	_ = a.pool.QueryRow(ctx, `SELECT count(*) FROM crm_msg_out WHERE person=$1 AND channel=$2 AND status<>'failed' AND created_at>now()-interval '7 days'`, person, channel).Scan(&n)
	return n >= msgWeeklyCap
}

type msgRecipient struct {
	Person string            `json:"person"`
	Text   string            `json:"text"`
	Vars   []string          `json:"vars"`
	Fields map[string]string `json:"fields"`
}

func (a *app) msgSend(w http.ResponseWriter, r *http.Request, u user) {
	var in struct {
		Channel    string         `json:"channel"`
		Label      string         `json:"label"`
		Confirm    bool           `json:"confirm"`
		Pattern    int64          `json:"pattern"`
		Route      string         `json:"route"`
		Extra      msgExtra       `json:"extra"`
		Recipients []msgRecipient `json:"recipients"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.Channel != "sms" && in.Channel != "bale" && in.Channel != "eita" {
		fail(w, 400, "کانال پیام معتبر نیست")
		return
	}
	if !a.msgConfigured(in.Channel) {
		fail(w, 409, "این کانال هنوز تنظیم نشده است")
		return
	}
	if len(in.Recipients) == 0 || len(in.Recipients) > msgMaxRecipients || len([]rune(in.Label)) > 100 {
		fail(w, 400, "فهرست گیرنده‌ها خالی، خیلی بلند یا برچسب طولانی است")
		return
	}
	seen := map[string]bool{}
	if in.Route != "" && in.Route != "bot" && in.Route != "safir" {
		fail(w, 400, "مسیر ارسال معتبر نیست")
		return
	}
	if in.Route == "safir" && (in.Channel != "bale" || !a.safirReady()) {
		fail(w, 409, "سفیر برای بله تنظیم نشده است")
		return
	}
	if len(in.Extra.Buttons) > 3 || len(in.Extra.Image) > 500 {
		fail(w, 400, "دکمه‌ها یا نشانی تصویر نامعتبر است")
		return
	}
	for _, b := range in.Extra.Buttons {
		if b.Text == "" || len([]rune(b.Text)) > 40 || !(strings.HasPrefix(b.URL, "https://") || strings.HasPrefix(b.URL, "http://")) {
			fail(w, 400, "هر دکمه باید عنوان و نشانی http(s) داشته باشد")
			return
		}
	}
	if in.Extra.Image != "" && !(strings.HasPrefix(in.Extra.Image, "https://") || strings.HasPrefix(in.Extra.Image, "http://")) {
		fail(w, 400, "نشانی تصویر باید http(s) باشد")
		return
	}
	if in.Channel != "sms" {
		for _, rc := range in.Recipients {
			if len([]rune(rc.Text)) > 4096 {
				fail(w, 400, "متن پیام نباید بیشتر از ۴۰۹۶ نویسه باشد")
				return
			}
		}
	}
	var safir *safirTemplate
	if in.Extra.Template != "" {
		if in.Route != "safir" {
			fail(w, 400, "قالب سفیر فقط با مسیر سفیر کار می‌کند")
			return
		}
		for i := range a.msg.BaleSafirTemplates {
			if a.msg.BaleSafirTemplates[i].ID == in.Extra.Template {
				safir = &a.msg.BaleSafirTemplates[i]
			}
		}
		if safir == nil {
			fail(w, 404, "قالب سفیر پیدا نشد")
			return
		}
	}
	var pattern *smsPattern
	if in.Pattern > 0 {
		if in.Channel != "sms" {
			fail(w, 400, "الگو فقط برای پیامک است")
			return
		}
		for i := range a.msg.Patterns {
			if a.msg.Patterns[i].ID == in.Pattern {
				pattern = &a.msg.Patterns[i]
			}
		}
		if pattern == nil {
			fail(w, 404, "الگو پیدا نشد")
			return
		}
	}
	type target struct {
		person, address, text, vars, route string
		pattern                            int64
		extra                              msgExtra
	}
	var accepted []target
	optedOut, noAddress, capped := 0, 0, 0
	for _, rc := range in.Recipients {
		text := strings.TrimSpace(rc.Text)
		if personPattern.FindString(rc.Person) == "" || text == "" || len([]rune(text)) > msgMaxBody || seen[rc.Person] {
			fail(w, 400, "متن یا شناسهٔ یک گیرنده معتبر نیست")
			return
		}
		if safir != nil && len(rc.Fields) != len(safir.Fields) {
			fail(w, 400, "مقدارهای قالب سفیر با فیلدهایش همخوانی ندارد")
			return
		}
		vars := ""
		if pattern != nil && (len(rc.Vars) != len(pattern.Vars) || strings.Contains(strings.Join(rc.Vars, "\n"), "\n")) {
			fail(w, 400, "تعداد مقدارهای الگو با متنش همخوانی ندارد")
			return
		} else if pattern != nil {
			vars = strings.Join(rc.Vars, ";")
			text += "\n[الگو: " + pattern.Title + "]"
		}
		seen[rc.Person] = true
		var out, blocked bool
		_ = a.pool.QueryRow(r.Context(), `SELECT opted_out,blocked FROM crm_msg_contacts WHERE person=$1 AND channel=$2`, rc.Person, in.Channel).Scan(&out, &blocked)
		address := a.resolveAddress(r.Context(), rc.Person, in.Channel)
		if in.Route == "safir" {
			// Safir addresses a customer by phone, exactly like SMS.
			address = balePhone(a.resolveAddress(r.Context(), rc.Person, "sms"))
		}
		switch {
		case out || blocked:
			optedOut++
			continue
		case address == "":
			noAddress++
			continue
		case a.msgOverCap(r.Context(), rc.Person, in.Channel):
			capped++
			continue
		}
		if pattern == nil && in.Channel == "sms" && !strings.Contains(text, msgFooter) {
			text += "\n" + msgFooter
		}
		if safir != nil {
			in.Extra.Fields = rc.Fields
		}
		accepted = append(accepted, target{person: rc.Person, address: address, text: text, vars: vars, route: in.Route, pattern: in.Pattern, extra: in.Extra})
	}
	out := map[string]any{"total": len(seen), "accepted": len(accepted), "opted_out": optedOut, "no_address": noAddress, "over_cap": capped, "channel": in.Channel}
	if !in.Confirm {
		send(w, 200, out)
		return
	}
	tx, err := a.pool.Begin(r.Context())
	if err != nil {
		fail(w, 500, "ثبت ارسال ناموفق بود")
		return
	}
	defer tx.Rollback(r.Context())
	var campaign int64
	if err = tx.QueryRow(r.Context(), `INSERT INTO crm_msg_campaigns(channel,label,recipients,created_by) VALUES($1,$2,$3,$4) RETURNING id`,
		in.Channel, in.Label, len(accepted), u.Username).Scan(&campaign); err != nil {
		fail(w, 500, "ثبت ارسال ناموفق بود")
		return
	}
	batch := &pgx.Batch{}
	for _, t := range accepted {
		payload, _ := json.Marshal(t.extra)
		batch.Queue(`INSERT INTO crm_msg_out(campaign,channel,person,address,body,vars,pattern,route,extra,label,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
			campaign, in.Channel, t.person, t.address, t.text, t.vars, t.pattern, t.route, payload, in.Label, u.Username)
	}
	if err = tx.SendBatch(r.Context(), batch).Close(); err != nil {
		fail(w, 500, "ثبت ارسال ناموفق بود")
		return
	}
	if tx.Commit(r.Context()) != nil {
		fail(w, 500, "ثبت ارسال ناموفق بود")
		return
	}
	out["campaign"] = campaign
	send(w, 200, out)
}
