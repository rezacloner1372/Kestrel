package crm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Safir (سفیر) is Bale's bulk service: it sends to a phone number, so the
// customer does not need to have started the bot.
var safirSendURL = "https://safir.bale.ai/api/v3/send_message"
var safirFileURL = "https://safir.bale.ai/api/v3/upload_file"

var safirErrors = map[int]string{
	2: "خطای داخلی سفیر", 3: "از محدودیت ارسال سفیر گذشته‌ای", 4: "ورودی سفیر نامعتبر است", 8: "شمارهٔ موبایل نامعتبر است",
	17: "این شماره کاربر بله نیست", 20: "اعتبار حساب کسب‌وکار بله کافی نیست", 21: "به محدودیت تعداد مخاطبین بازو رسیده‌ای",
}

type msgButton struct {
	Text string `json:"text"`
	URL  string `json:"url"`
}

// msgExtra carries the optional parts of a chat message.
type msgExtra struct {
	Image    string            `json:"image"`
	Buttons  []msgButton       `json:"buttons"`
	Secure   bool              `json:"secure"`
	Template string            `json:"template"`
	Fields   map[string]string `json:"fields"`
}

type safirTemplate struct {
	ID     string   `json:"id"`
	Title  string   `json:"title"`
	Fields []string `json:"fields"`
}

type errNotBale struct{}

func (errNotBale) Error() string { return "این شماره کاربر بله نیست" }

func (a *app) safirReady() bool { return a.msg.BaleSafirKey != "" && a.msg.BaleSafirBot > 0 }

func balePhone(phone string) string {
	if len(phone) == 11 && strings.HasPrefix(phone, "09") {
		return "98" + phone[1:]
	}
	return ""
}

// baleCall posts one request to the Bale bot API.
func (a *app) baleCall(ctx context.Context, method string, payload any, business bool) ([]byte, error) {
	body, _ := json.Marshal(payload)
	base := msgBases["bale"]
	if business {
		base += "/business"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/bot"+url.PathEscape(a.msg.BaleToken)+"/"+method, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := a.msgHTTP.Do(req)
	if err != nil {
		return nil, errors.New("ارتباط با بله برقرار نشد")
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 65536))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("پاسخ بله: %s", strings.TrimSpace(string(raw)))
	}
	return raw, nil
}

func baleReply(raw []byte) (string, error) {
	var reply struct {
		OK          bool   `json:"ok"`
		Description string `json:"description"`
		ErrorCode   int    `json:"error_code"`
		Parameters  struct {
			RetryAfter int `json:"retry_after"`
		} `json:"parameters"`
		Result json.RawMessage `json:"result"`
	}
	if json.Unmarshal(raw, &reply) != nil {
		return "", errors.New("پاسخ نامعتبر بله")
	}
	if !reply.OK {
		if reply.ErrorCode == 429 && reply.Parameters.RetryAfter > 0 {
			return "", errRetry{seconds: reply.Parameters.RetryAfter}
		}
		return "", fmt.Errorf("بله: %s", first(reply.Description, fmt.Sprint(reply.ErrorCode)))
	}
	var result struct {
		MessageID json.Number `json:"message_id"`
	}
	if json.Unmarshal(reply.Result, &result) == nil && result.MessageID.String() != "" {
		return result.MessageID.String(), nil
	}
	return "ok", nil
}

// baleSend sends a text or photo message with link buttons and an opt-out button.
func (a *app) baleSend(ctx context.Context, chat, text string, extra msgExtra) (string, error) {
	keyboard := [][]map[string]string{}
	for _, b := range extra.Buttons {
		keyboard = append(keyboard, []map[string]string{{"text": b.Text, "url": b.URL}})
	}
	keyboard = append(keyboard, []map[string]string{{"text": "لغو دریافت پیام", "callback_data": "stop"}})
	markup := map[string]any{"inline_keyboard": keyboard}
	var payload map[string]any
	method := "sendMessage"
	if extra.Image != "" {
		method = "sendPhoto"
		payload = map[string]any{"chat_id": chat, "photo": extra.Image, "caption": text, "reply_markup": markup}
	} else {
		payload = map[string]any{"chat_id": chat, "text": text, "reply_markup": markup}
	}
	raw, err := a.baleCall(ctx, method, payload, a.msg.BaleBusiness)
	if err != nil {
		return "", err
	}
	return baleReply(raw)
}

// safirUpload fetches an image URL and uploads it to Safir, returning Bale's file id.
func (a *app) safirUpload(ctx context.Context, imageURL string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, imageURL, nil)
	if err != nil {
		return "", errors.New("نشانی تصویر معتبر نیست")
	}
	res, err := a.msgHTTP.Do(req)
	if err != nil || res.StatusCode != 200 {
		if res != nil {
			res.Body.Close()
		}
		return "", errors.New("تصویر از این نشانی خوانده نشد")
	}
	defer res.Body.Close()
	image, err := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	if err != nil || len(image) == 0 || len(image) >= 16<<20 {
		return "", errors.New("حجم تصویر باید کمتر از ۱۶ مگابایت باشد")
	}
	var buffer bytes.Buffer
	form := multipart.NewWriter(&buffer)
	part, _ := form.CreateFormFile("file", "image")
	_, _ = part.Write(image)
	_ = form.Close()
	upload, _ := http.NewRequestWithContext(ctx, http.MethodPost, safirFileURL, &buffer)
	upload.Header.Set("Content-Type", form.FormDataContentType())
	upload.Header.Set("api-access-key", a.msg.BaleSafirKey)
	out, err := a.msgHTTP.Do(upload)
	if err != nil {
		return "", errors.New("ارتباط با سفیر برقرار نشد")
	}
	defer out.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(out.Body, 65536))
	var reply struct {
		FileID string `json:"file_id"`
		Error  string `json:"error"`
	}
	if out.StatusCode != 200 || json.Unmarshal(raw, &reply) != nil || reply.FileID == "" {
		return "", fmt.Errorf("بارگذاری تصویر در سفیر ناموفق بود: %s", first(reply.Error, strings.TrimSpace(string(raw))))
	}
	return reply.FileID, nil
}

// safirSend sends one message by phone number. request_id makes retries idempotent.
func (a *app) safirSend(ctx context.Context, phone, text string, extra msgExtra, requestID string) (string, error) {
	if !a.safirReady() {
		return "", errors.New("سفیر تنظیم نشده است")
	}
	message := map[string]any{"text": text}
	if extra.Image != "" {
		fileID, err := a.safirUpload(ctx, extra.Image)
		if err != nil {
			return "", err
		}
		message["file_id"] = fileID
	}
	if len(extra.Buttons) > 0 {
		row := []map[string]string{}
		for _, b := range extra.Buttons {
			row = append(row, map[string]string{"text": b.Text, "url": b.URL})
		}
		message["reply_markup"] = map[string]any{"inline_keyboard": [][]map[string]string{row}}
	}
	data := map[string]any{"message": message}
	if extra.Secure {
		data["is_secure"] = true
	}
	if extra.Template != "" {
		data["template_message"] = map[string]any{"template_id": extra.Template, "text_fields": extra.Fields}
		delete(data, "message")
	}
	body, _ := json.Marshal(map[string]any{"request_id": requestID, "bot_id": a.msg.BaleSafirBot, "phone_number": phone, "message_data": data})
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, safirSendURL, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("api-access-key", a.msg.BaleSafirKey)
	res, err := a.msgHTTP.Do(req)
	if err != nil {
		return "", errors.New("ارتباط با سفیر برقرار نشد")
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 65536))
	var reply struct {
		MessageID string `json:"message_id"`
		ErrorData []struct {
			Code        int    `json:"code"`
			Description string `json:"description"`
		} `json:"error_data"`
		Error string `json:"error"`
	}
	_ = json.Unmarshal(raw, &reply)
	if len(reply.ErrorData) > 0 {
		firstError := reply.ErrorData[0]
		switch firstError.Code {
		case 3:
			return "", errRetry{seconds: 30}
		case 17:
			return "", errNotBale{}
		}
		return "", fmt.Errorf("سفیر: %s", first(safirErrors[firstError.Code], firstError.Description))
	}
	if res.StatusCode == 401 || res.StatusCode == 403 {
		return "", errors.New("سفیر: کلید دسترسی (api-access-key) قبول نشد")
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 || reply.MessageID == "" {
		return "", fmt.Errorf("سفیر: %s", first(reply.Error, strings.TrimSpace(string(raw))))
	}
	return reply.MessageID, nil
}

// deliver sends one queued message through its provider and returns the provider's reference.
func (a *app) deliver(ctx context.Context, channel, to, text string, pattern int64, route string, extra msgExtra, requestID int64) (string, error) {
	if !a.msgConfigured(channel) {
		return "", errors.New("این کانال تنظیم نشده است")
	}
	if channel == "sms" {
		ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		op, form := "SendSMS", url.Values{"from": {a.msg.MelliSender}, "to": {to}, "text": {text}, "isFlash": {"false"}}
		if pattern > 0 {
			op, form = "BaseServiceNumber", url.Values{"to": {to}, "text": {text}, "bodyId": {strconv.FormatInt(pattern, 10)}}
		}
		raw, err := a.melliCall(ctx, op, form)
		if err != nil {
			return "", err
		}
		return melliResult(raw)
	}
	if channel == "bale" {
		if route == "safir" {
			return a.safirSend(ctx, to, text, extra, "crm-"+strconv.FormatInt(requestID, 10))
		}
		if a.msg.BaleToken == "" {
			return "", errors.New("توکن ربات بله تنظیم نشده است")
		}
		ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
		return a.baleSend(ctx, to, text, extra)
	}
	body, _ := json.Marshal(map[string]any{"chat_id": to, "text": text})
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.msgURL("eita", "sendMessage"), bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := a.msgHTTP.Do(req)
	if err != nil {
		return "", errors.New("ارتباط با سرویس پیام برقرار نشد")
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", fmt.Errorf("پاسخ سرویس پیام: %s", strings.TrimSpace(string(raw)))
	}
	return baleReply(raw)
}

// readUpdates links a chat to a lead when the lead taps their personal link, and records opt-outs.
func (a *app) readUpdates(ctx context.Context, channel string) {
	if channel == "bale" && a.msg.BaleToken == "" {
		return
	}
	_, _ = a.pool.Exec(ctx, `INSERT INTO crm_msg_offset(channel,last_update) VALUES($1,0) ON CONFLICT DO NOTHING`, channel)
	var offset int64
	_ = a.pool.QueryRow(ctx, `SELECT last_update FROM crm_msg_offset WHERE channel=$1`, channel).Scan(&offset)
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	query := url.Values{"offset": {strconv.FormatInt(offset, 10)}, "timeout": {"5"}, "limit": {"100"}}
	method := a.msgURL(channel, "getUpdates")
	if channel == "bale" {
		method = msgBases["bale"] + "/bot" + url.PathEscape(a.msg.BaleToken) + "/getUpdates"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, method+"?"+query.Encode(), nil)
	if err != nil {
		return
	}
	res, err := a.msgHTTP.Do(req)
	if err != nil {
		return
	}
	defer res.Body.Close()
	var reply struct {
		OK     bool `json:"ok"`
		Result []struct {
			UpdateID int64 `json:"update_id"`
			Message  *struct {
				Chat struct {
					ID json.Number `json:"id"`
				} `json:"chat"`
				Text string `json:"text"`
			} `json:"message"`
			Callback *struct {
				ID   string `json:"id"`
				From struct {
					ID json.Number `json:"id"`
				} `json:"from"`
				Message *struct {
					Chat struct {
						ID json.Number `json:"id"`
					} `json:"chat"`
				} `json:"message"`
				Data string `json:"data"`
			} `json:"callback_query"`
		} `json:"result"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&reply) != nil || !reply.OK {
		return
	}
	for _, u := range reply.Result {
		if u.UpdateID >= offset {
			offset = u.UpdateID + 1
		}
		switch {
		case u.Callback != nil && u.Callback.Data == "stop":
			chat := ""
			if u.Callback.Message != nil {
				chat = u.Callback.Message.Chat.ID.String()
			}
			a.optOut(ctx, channel, chat, u.Callback.From.ID.String())
			body, _ := json.Marshal(map[string]string{"callback_query_id": u.Callback.ID, "text": "دریافت پیام‌های " + a.brand.Business() + " قطع شد"})
			raw, _ := a.baleCall(ctx, "answerCallbackQuery", body, false)
			_ = raw
		case u.Message != nil && strings.HasPrefix(strings.TrimSpace(u.Message.Text), "/start"):
			text := strings.TrimSpace(strings.TrimSpace(u.Message.Text))
			chat := u.Message.Chat.ID.String()
			if chat == "" {
				continue
			}
			code := strings.TrimSpace(strings.TrimPrefix(text, "/start"))
			if code == "stop" || code == "لغو" || code == "cancel" {
				a.optOut(ctx, channel, chat, "")
				continue
			}
			if !linkPattern.MatchString(code) {
				continue
			}
			tag, err := a.pool.Exec(ctx, `INSERT INTO crm_msg_contacts(person,channel,address,opted_out,updated_at)
			  SELECT person,channel,$2,false,now() FROM crm_msg_links WHERE code=$1 AND channel=$3
			  ON CONFLICT (person,channel) DO UPDATE SET address=EXCLUDED.address,opted_out=false,updated_at=now()`, code, chat, channel)
			if err != nil || tag.RowsAffected() == 0 {
				continue
			}
			_, _ = a.pool.Exec(ctx, `DELETE FROM crm_msg_links WHERE code=$1`, code)
			raw, _ := a.baleCall(ctx, "sendMessage", map[string]string{"chat_id": chat, "text": "عضویتت در پیام‌های " + a.brand.Business() + " ثبت شد.\nهر وقت خواستی، دکمهٔ «لغو دریافت پیام» را بزن یا «لغو» بنویس."}, false)
			_ = raw
		case u.Message != nil && msgIsStop(u.Message.Text):
			a.optOut(ctx, channel, u.Message.Chat.ID.String(), "")
		}
		_, _ = a.pool.Exec(ctx, `INSERT INTO crm_msg_offset(channel,last_update) VALUES($1,$2) ON CONFLICT (channel) DO UPDATE SET last_update=EXCLUDED.last_update`, channel, offset)
	}
}

func (a *app) optOut(ctx context.Context, channel, chat, user string) {
	for _, id := range []string{chat, user} {
		if id != "" {
			_, _ = a.pool.Exec(ctx, `UPDATE crm_msg_contacts SET opted_out=true,updated_at=now() WHERE channel=$1 AND address=$2`, channel, id)
		}
	}
}
