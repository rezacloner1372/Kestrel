package crm

import "strings"

// MsgConfigFromEnv reads provider credentials from the process environment.
func MsgConfigFromEnv(get func(string) string) msgConfig {
	return msgConfig{
		MelliUser:   before(strings.TrimSpace(get("MELLI_PAYAMAK_AUTH")), ":"),
		MelliPass:   after(strings.TrimSpace(get("MELLI_PAYAMAK_AUTH")), ":"),
		MelliSender: strings.TrimSpace(get("MELLI_PAYAMAK_SENDER")),
		BaleToken:   strings.TrimSpace(get("BALE_BOT_TOKEN")),
		BaleUser:    strings.TrimSpace(get("BALE_BOT_USERNAME")),
		EitaaToken:  strings.TrimSpace(get("EITAA_TOKEN")),
		EitaaUser:   strings.TrimSpace(get("EITAA_BOT_USERNAME")),
		AdminPhone:  strings.TrimSpace(get("CRM_ADMIN_PHONE")),
		AdminChat:   map[string]string{"bale": strings.TrimSpace(get("CRM_ADMIN_BALE_CHAT")), "eita": strings.TrimSpace(get("CRM_ADMIN_EITA_CHAT"))},
	}
}
