package crm

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func newMsgApp(t *testing.T, handler http.HandlerFunc) *app {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	melliBase = server.URL + "/melli/"
	endpoints := map[string]string{}
	for k, v := range msgBases {
		endpoints[k] = v
	}
	msgBases["bale"], msgBases["eita"] = server.URL+"/normal", server.URL+"/eita"
	t.Cleanup(func() {
		for k, v := range endpoints {
			msgBases[k] = v
		}
	})
	return &app{msgHTTP: server.Client(), msg: msgConfig{MelliUser: "user", MelliPass: "secret", MelliSender: "5000123", BaleToken: "tok", EitaaToken: "eitok", BaleBusiness: true, BaleSafirKey: "sk", BaleSafirBot: 42}}
}

func TestDeliverSendsProviderFormats(t *testing.T) {
	var calls []string
	a := newMsgApp(t, func(w http.ResponseWriter, r *http.Request) {
		raw := make([]byte, 512)
		n, _ := r.Body.Read(raw)
		calls = append(calls, r.Method+" "+r.URL.Path+" "+r.Header.Get("Content-Type")+" "+string(raw[:n]))
		switch {
		case strings.HasSuffix(r.URL.Path, "/SendSMS"):
			_, _ = w.Write([]byte(`"SZ5X-5f6da3c3-1234-5678"`))
		case strings.Contains(r.URL.Path, "/normal/"):
			_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":5}}`))
		default:
			_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":"9"}}`))
		}
	})
	for _, c := range []struct{ channel, to string }{{"sms", "09120000000"}, {"bale", "123456"}, {"eita", "98765"}} {
		if _, err := a.deliver(context.Background(), c.channel, c.to, "سلام", 0, "", msgExtra{}, 0); err != nil {
			t.Fatalf("%s: %v", c.channel, err)
		}
	}
	if !strings.Contains(calls[0], "to=09120000000") || !strings.Contains(calls[0], "from=5000123") || !strings.Contains(calls[0], "username=user") || !strings.Contains(calls[0], "password=secret") {
		t.Errorf("melli request is wrong: %s", calls[0])
	}
	if !strings.Contains(calls[1], `/normal/business/bottok/sendMessage`) || !strings.Contains(calls[1], `"chat_id":"123456"`) {
		t.Errorf("bale request is wrong: %s", calls[1])
	}
	if !strings.Contains(calls[2], `/eita/eitok/sendMessage`) || !strings.Contains(calls[2], `"chat_id":"98765"`) {
		t.Errorf("eita request is wrong: %s", calls[2])
	}
}

func TestDeliverReportsProviderErrors(t *testing.T) {
	a := newMsgApp(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/SendSMS") {
			_, _ = w.Write([]byte(`"15"`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":false,"error_code":400,"description":"chat not found"}`))
	})
	if _, err := a.deliver(context.Background(), "sms", "09120000000", "x", 0, "", msgExtra{}, 0); err == nil || !strings.Contains(err.Error(), "لغو۱۱") {
		t.Errorf("melli error code 15 should be explained, got %v", err)
	}
	if _, err := a.deliver(context.Background(), "bale", "1", "x", 0, "", msgExtra{}, 0); err == nil || !strings.Contains(err.Error(), "chat not found") {
		t.Errorf("bale failure should surface the description, got %v", err)
	}
	a.msg = msgConfig{}
	if _, err := a.deliver(context.Background(), "bale", "1", "x", 0, "", msgExtra{}, 0); err == nil {
		t.Error("an unconfigured channel must refuse to send")
	}
}

func TestMsgStopWords(t *testing.T) {
	for _, text := range []string{"لغو", "لغو۱۱", "  لغو11 ", "Stop please"} {
		if !msgIsStop(text) {
			t.Errorf("%q should count as opt-out", text)
		}
	}
	for _, text := range []string{"سلام", "/start abc123", "لغو نکن"} {
		if msgIsStop(text) {
			t.Errorf("%q should not count as opt-out", text)
		}
	}
}

func TestPersonPattern(t *testing.T) {
	for _, p := range []string{"account:12", "guest:09120000000"} {
		if personPattern.FindString(p) == "" {
			t.Errorf("%s should be a valid lead key", p)
		}
	}
	for _, p := range []string{"account:x", "guest:9112", "order:5", "", "account:1'--"} {
		if personPattern.FindString(p) != "" {
			t.Errorf("%s should be rejected", p)
		}
	}
}

func TestMelliCreditDeliveryAndPattern(t *testing.T) {
	a := newMsgApp(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/GetCredit"):
			_, _ = w.Write([]byte(`"1250.5"`))
		case strings.HasSuffix(r.URL.Path, "/GetDeliveries2"):
			_ = r.ParseForm()
			if r.Form.Get("recId") == "bad" {
				_, _ = w.Write([]byte(`"null"`))
			} else {
				_, _ = w.Write([]byte(`"1"`))
			}
		default:
			_, _ = w.Write([]byte(`"123456789012345678901"`))
		}
	})
	if credit, err := a.melliCredit(context.Background()); err != nil || credit != 1250.5 {
		t.Fatalf("credit = %v %v", credit, err)
	}
	if code, err := a.melliDelivery(context.Background(), "SZ5X-1"); err != nil || code != 1 {
		t.Fatalf("delivery = %d %v", code, err)
	}
	if _, err := a.deliver(context.Background(), "sms", "09120000000", "مریم;ست", 880012, "", msgExtra{}, 0); err != nil {
		t.Fatalf("pattern send: %v", err)
	}
	if _, err := a.melliDelivery(context.Background(), "bad"); err == nil {
		t.Error("an error reply from delivery should surface")
	}
}

func TestMelliErrorCodes(t *testing.T) {
	for _, raw := range []string{`"15"`, `"-110"`, `"2"`, `""`} {
		if _, err := melliResult(raw); err == nil {
			t.Errorf("%s should be an error", raw)
		}
	}
	if ref, err := melliResult(`"SZ5X-5f6da3c3-1234-5678"`); err != nil || ref != "SZ5X-5f6da3c3-1234-5678" {
		t.Errorf("valid reference rejected: %v", err)
	}
}

func TestMelliObjectReplies(t *testing.T) {
	if _, err := melliResult(`{"Value":"","RetStatus":0,"StrRetStatus":"UserNameAndPasswordFailed"}`); err == nil || !strings.Contains(err.Error(), "اشتباه") {
		t.Errorf("object error reply should be explained, got %v", err)
	}
	if _, err := melliResult(`{"Value":"0873","RetStatus":1,"StrRetStatus":"ok"}`); err != nil {
		t.Errorf("a four-character reference is valid: %v", err)
	}
	if _, err := melliResult(`{"Value":"15","RetStatus":1,"StrRetStatus":"ok"}`); err == nil {
		t.Error("code 15 should be an error")
	}
}

func TestBaleRetryAfterParksTheMessage(t *testing.T) {
	a := newMsgApp(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ok":false,"error_code":429,"description":"Too Many Requests","parameters":{"retry_after":30}}`))
	})
	_, err := a.deliver(context.Background(), "bale", "1", "x", 0, "", msgExtra{}, 0)
	if _, hold := asRetry(err); !hold {
		t.Fatalf("a 429 reply should park the message, got %v", err)
	}
}

func TestBaleMe(t *testing.T) {
	a := newMsgApp(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true,"result":{"id":7,"username":"sample_bot"}}`))
	})
	if name, err := a.baleMe(context.Background()); err != nil || name != "sample_bot" {
		t.Fatalf("getMe = %q %v", name, err)
	}
}

func TestSafirSend(t *testing.T) {
	safirSendURL, safirFileURL = "", ""
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/upload_file"):
			_, _ = w.Write([]byte(`{"file_id":"f1"}`))
		case strings.HasSuffix(r.URL.Path, "/send_message"):
			raw, _ := io.ReadAll(r.Body)
			body := string(raw)
			if r.Header.Get("api-access-key") != "sk" || !strings.Contains(body, `"phone_number":"989120000000"`) || !strings.Contains(body, `"request_id":"crm-`) {
				t.Errorf("safir request is wrong: %s %s", r.Header.Get("api-access-key"), body)
			}
			if strings.Contains(body, `"template_message"`) {
				if !strings.Contains(body, `"text_fields":{"name":"مریم"}`) {
					t.Errorf("template fields are wrong: %s", body)
				}
			}
			_, _ = w.Write([]byte(`{"message_id":"s-1","error_data":null}`))
		default:
			_, _ = w.Write([]byte("x"))
		}
	}))
	t.Cleanup(server.Close)
	safirSendURL, safirFileURL = server.URL+"/send_message", server.URL+"/upload_file"
	a := &app{msgHTTP: server.Client(), msg: msgConfig{BaleSafirKey: "sk", BaleSafirBot: 42}}
	if ref, err := a.deliver(context.Background(), "bale", "989120000000", "سلام", 0, "safir", msgExtra{Template: "t1", Fields: map[string]string{"name": "مریم"}}, 7); err != nil || ref != "s-1" {
		t.Fatalf("safir template send = %q %v", ref, err)
	}
	image := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("jpg")) }))
	defer image.Close()
	if _, err := a.deliver(context.Background(), "bale", "989120000000", "با تصویر", 0, "safir", msgExtra{Image: image.URL, Buttons: []msgButton{{"سایت", "https://shop.example.com"}}}, 8); err != nil {
		t.Fatalf("safir image send: %v", err)
	}
	if balePhone("09120000000") != "989120000000" {
		t.Fatal("phone conversion failed")
	}
}

func TestBaleBotMessageCarriesOptOutButton(t *testing.T) {
	var sent string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := make([]byte, 4096)
		n, _ := r.Body.Read(raw)
		sent = r.URL.Path + " " + string(raw[:n])
		_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":11}}`))
	}))
	t.Cleanup(server.Close)
	msgBases["bale"] = server.URL
	a := &app{msgHTTP: server.Client(), msg: msgConfig{BaleToken: "tok"}}
	if _, err := a.deliver(context.Background(), "bale", "123", "سلام *دوست من*", 0, "bot", msgExtra{Buttons: []msgButton{{"مشاهده", "https://shop.example.com"}}}, 0); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sent, "/bottok/sendMessage") || !strings.Contains(sent, `"callback_data":"stop"`) || !strings.Contains(sent, `"url":"https://shop.example.com"`) {
		t.Errorf("bot message is wrong: %s", sent)
	}
	msgBases["bale"] = "https://tapi.bale.ai"
}
