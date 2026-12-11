package crm

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
)

// brand holds the business identity shown in the panel and used in messages.
type brand struct {
	Name    string `json:"name"`
	Tagline string `json:"tagline"`
	Mark    string `json:"mark"`
	Color   string `json:"color"`
	Accent  string `json:"accent"`
}

var colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (b brand) Business() string {
	if strings.TrimSpace(b.Name) != "" {
		return b.Name
	}
	return "Kestrel"
}

func (a *app) loadBrand(ctx context.Context) error {
	var raw []byte
	a.brand = brand{}
	if err := a.pool.QueryRow(ctx, `SELECT row_to_json(b)::text FROM (SELECT name,tagline,mark,color,accent FROM crm_brand WHERE id=1) b`).Scan(&raw); err != nil {
		if err.Error() == "no rows in result set" {
			return nil
		}
		return nil
	}
	_ = json.Unmarshal(raw, &a.brand)
	return nil
}

// brandView is public: the login page needs the business name and colors too.
func (a *app) brandView(w http.ResponseWriter, _ *http.Request) {
	b := a.brand
	send(w, 200, map[string]string{"name": b.Name, "tagline": b.Tagline, "mark": b.Mark, "color": b.Color, "accent": b.Accent, "product": "Kestrel"})
}

func (a *app) brandSave(w http.ResponseWriter, r *http.Request, u user) {
	var in brand
	if !decode(w, r, &in) {
		return
	}
	in.Name, in.Tagline, in.Mark = strings.TrimSpace(in.Name), strings.TrimSpace(in.Tagline), strings.TrimSpace(in.Mark)
	if len([]rune(in.Name)) > 40 || len([]rune(in.Tagline)) > 80 || len([]rune(in.Mark)) > 3 {
		fail(w, 400, "نام کسب‌وکار تا ۴۰، شعار تا ۸۰ و نشان تا ۳ نویسه باشد")
		return
	}
	for _, c := range []string{in.Color, in.Accent} {
		if c != "" && !colorPattern.MatchString(c) {
			fail(w, 400, "رنگ باید به شکل #b8336a باشد")
			return
		}
	}
	if _, err := a.pool.Exec(r.Context(), `INSERT INTO crm_brand(id,name,tagline,mark,color,accent,updated_by,updated_at) VALUES(1,$1,$2,$3,$4,$5,$6,now())
	  ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,tagline=EXCLUDED.tagline,mark=EXCLUDED.mark,color=EXCLUDED.color,accent=EXCLUDED.accent,updated_by=EXCLUDED.updated_by,updated_at=now()`,
		in.Name, in.Tagline, in.Mark, strings.ToLower(in.Color), strings.ToLower(in.Accent), u.Username); err != nil {
		fail(w, 500, "ذخیرهٔ تنظیمات ظاهر ناموفق بود")
		return
	}
	if err := a.loadBrand(r.Context()); err != nil {
		fail(w, 500, "خواندن تنظیمات ظاهر ناموفق بود")
		return
	}
	send(w, 200, map[string]bool{"ok": true})
}
