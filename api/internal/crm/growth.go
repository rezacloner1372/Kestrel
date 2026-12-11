package crm

import (
	"bytes"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

func (a *app) seo(w http.ResponseWriter, r *http.Request, _ user) {
	start, end, ok := reportBounds(w, r)
	if !ok {
		return
	}
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id DESC),'[]') FROM
	  (SELECT id,source,filename,imported_at,jsonb_array_length(rows) AS count,
	    (SELECT jsonb_agg(item) FROM (SELECT value AS item FROM jsonb_array_elements(rows) LIMIT 15) top_rows) AS sample
	   FROM crm_seo_imports WHERE ($1::timestamptz IS NULL OR imported_at >= $1) AND ($2::timestamptz IS NULL OR imported_at < $2)
 AND ($3='' OR source=$3) ORDER BY id DESC LIMIT 100) x`, start, end, r.URL.Query().Get("source"))
}
func (a *app) importSEO(w http.ResponseWriter, r *http.Request, _ user) {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	if err := r.ParseMultipartForm(2 << 20); err != nil {
		fail(w, 400, "فایل CSV حداکثر دو مگابایت باشد")
		return
	}
	defer r.MultipartForm.RemoveAll()
	source := r.FormValue("source")
	switch source {
	case "search_console", "gsc_coverage", "mizfa":
	default:
		fail(w, 400, "منبع فایل نامعتبر است")
		return
	}
	f, meta, err := r.FormFile("csv")
	if err != nil {
		fail(w, 400, "فایل CSV را انتخاب کنید")
		return
	}
	defer f.Close()
	raw, err := io.ReadAll(f)
	if err != nil {
		fail(w, 400, "فایل خوانده نشد")
		return
	}
	if !strings.EqualFold(filepath.Ext(meta.Filename), ".csv") {
		fail(w, 400, "فایل باید CSV باشد")
		return
	}
	rows, err := parseCSV(raw)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	checksum := sha256.Sum256(raw)
	var id int64
	err = a.pool.QueryRow(r.Context(), `INSERT INTO crm_seo_imports(source,filename,fingerprint,rows) VALUES($1,$2,$3,$4)
	  ON CONFLICT(source,fingerprint) DO NOTHING RETURNING id`,
		source, filepath.Base(meta.Filename), hex.EncodeToString(checksum[:]), rows).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 409, "این فایل قبلاً ثبت شده است")
		return
	}
	if err != nil {
		fail(w, 500, "ذخیرهٔ فایل ناموفق بود")
		return
	}
	send(w, 201, map[string]any{"id": id, "count": len(rows)})
}

func parseCSV(data []byte) ([]map[string]string, error) {
	reader := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})))
	if head, _, _ := bytes.Cut(data, []byte("\n")); !bytes.Contains(head, []byte(",")) {
		if bytes.Contains(head, []byte("\t")) {
			reader.Comma = '\t'
		} else if bytes.Contains(head, []byte(";")) {
			reader.Comma = ';'
		}
	}
	columns, err := reader.Read()
	if err != nil || len(columns) < 2 || len(columns) > 80 {
		return nil, errors.New("سرستون‌های فایل معتبر نیست")
	}
	seen := map[string]bool{}
	for i, key := range columns {
		key = strings.TrimSpace(key)
		if key == "" || seen[key] {
			return nil, errors.New("عنوان ستون خالی یا تکراری است")
		}
		seen[key] = true
		columns[i] = key
	}
	rows := []map[string]string{}
	for {
		values, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil || len(rows) >= 15000 {
			return nil, errors.New("ردیف نامعتبر یا بیش از ۱۵ هزار ردیف")
		}
		row := map[string]string{}
		for i, value := range values {
			row[columns[i]] = value
		}
		rows = append(rows, row)
	}
	return rows, nil
}

var mobilePattern = regexp.MustCompile(`^09[0-9]{9}$`)

func normalizePhone(value string) string {
	var out strings.Builder
	for _, r := range value {
		switch {
		case r >= '0' && r <= '9':
			out.WriteRune(r)
		case r >= '۰' && r <= '۹':
			out.WriteRune('0' + r - '۰')
		case r >= '٠' && r <= '٩':
			out.WriteRune('0' + r - '٠')
		case strings.ContainsRune(" +-()", r):
		default:
			return ""
		}
	}
	digits := out.String()
	if strings.HasPrefix(digits, "0098") {
		digits = "0" + digits[4:]
	} else if strings.HasPrefix(digits, "98") {
		digits = "0" + digits[2:]
	}
	if len(digits) == 10 && strings.HasPrefix(digits, "9") {
		digits = "0" + digits
	}
	if !mobilePattern.MatchString(digits) {
		return ""
	}
	return digits
}

func (a *app) leads(w http.ResponseWriter, r *http.Request, _ user) {
	start, end, ok := reportBounds(w, r)
	if !ok {
		return
	}
	a.jsonRows(w, r, `SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY id DESC),'[]') FROM
	  (SELECT * FROM crm_leads WHERE ($1::timestamptz IS NULL OR created_at >= $1) AND ($2::timestamptz IS NULL OR created_at < $2)
 AND ($3='' OR phone=$3) AND ($4='' OR stage=$4) ORDER BY id DESC LIMIT 500) x`, start, end, r.URL.Query().Get("phone"), r.URL.Query().Get("stage"))
}
func (a *app) createLead(w http.ResponseWriter, r *http.Request, _ user) {
	var in struct {
		Phone       string `json:"phone"`
		Purpose     string `json:"purpose"`
		Source      string `json:"source"`
		VariationID *int64 `json:"variation_id"`
		Consent     bool   `json:"consent"`
	}
	if !decode(w, r, &in) {
		return
	}
	phone := normalizePhone(in.Phone)
	source := strings.TrimSpace(in.Source)
	if phone == "" || source == "" || len(source) > 300 || (in.Purpose != "restock" && in.Purpose != "size_help" && in.Purpose != "marketing") {
		fail(w, 400, "موبایل، نوع درخواست و منبع باید معتبر باشند")
		return
	}
	if (in.Purpose == "restock" && in.VariationID == nil) || (in.VariationID != nil && *in.VariationID <= 0) {
		fail(w, 400, "شناسهٔ تنوع معتبر را وارد کنید")
		return
	}
	if in.Purpose == "marketing" && !in.Consent {
		fail(w, 400, "رضایت تبلیغاتی باید ثبت شده باشد")
		return
	}
	var id int64
	err := a.pool.QueryRow(r.Context(), `INSERT INTO crm_leads(phone,purpose,source,variation_id,consent) VALUES($1,$2,$3,$4,$5)
	  ON CONFLICT DO NOTHING RETURNING id`, phone, in.Purpose, source, in.VariationID, in.Consent).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 409, "برای این شماره یک درخواست فعال ثبت شده است")
		return
	}
	if err != nil {
		fail(w, 500, "ذخیرهٔ لید ناموفق بود")
		return
	}
	send(w, 201, map[string]int64{"id": id})
}
func (a *app) stageLead(w http.ResponseWriter, r *http.Request, _ user) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, 404, "لید پیدا نشد")
		return
	}
	var in struct {
		Stage string `json:"stage"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.Stage != "contacted" && in.Stage != "closed" {
		fail(w, 400, "وضعیت لید نامعتبر است")
		return
	}
	tag, err := a.pool.Exec(r.Context(), "UPDATE crm_leads SET stage=$2 WHERE id=$1 AND stage<>'closed'", id, in.Stage)
	if err != nil {
		fail(w, 500, "ذخیرهٔ لید ناموفق بود")
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 404, "لید فعال پیدا نشد")
		return
	}
	send(w, 200, map[string]string{"stage": in.Stage})
}

func (a *app) customerOrders(w http.ResponseWriter, r *http.Request, _ user) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, 404, "مشتری پیدا نشد")
		return
	}
	var customer json.RawMessage
	if err = a.pool.QueryRow(r.Context(), "SELECT payload FROM crm_woo WHERE kind='customers' AND id=$1", id).Scan(&customer); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			fail(w, 404, "مشتری پیدا نشد")
			return
		}
		fail(w, 500, "خواندن مشتری ناموفق بود")
		return
	}
	a.jsonRows(w, r, `SELECT jsonb_build_object('customer',$2::jsonb,'orders',coalesce(jsonb_agg(payload ORDER BY id DESC),'[]')) FROM
	  (SELECT id,payload FROM crm_woo WHERE kind='orders' AND payload->>'customer_id'=$1 ORDER BY id DESC LIMIT 100) x`, strconv.FormatInt(id, 10), customer)
}
