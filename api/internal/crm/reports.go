package crm

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type querier interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

type totals struct {
	Currency  string `json:"currency"`
	Orders    int64  `json:"orders"`
	Paid      int64  `json:"paid"`
	Failed    int64  `json:"failed"`
	Cancelled int64  `json:"cancelled"`
	Gross     string `json:"gross"`
	Refunds   string `json:"refunds"`
}

type report struct {
	From     time.Time       `json:"from"`
	Until    time.Time       `json:"until"`
	Totals   json.RawMessage `json:"totals"`
	Gateways json.RawMessage `json:"gateways"`
}

func summarize(ctx context.Context, db querier, from, until time.Time) (report, error) {
	out := report{From: from, Until: until}
	err := db.QueryRow(ctx, `WITH data AS (
		SELECT coalesce(nullif(payload->>'currency',''),'Unknown') AS currency,
		    coalesce(nullif(payload->>'payment_method_title',''),nullif(payload->>'payment_method',''),'نامشخص') AS gateway,
		    payload->>'status' AS status,
		    (coalesce(payload->>'date_paid_gmt','') NOT IN ('','0000-00-00T00:00:00') OR payload->>'status' IN ('processing','completed','refunded')) AS paid,
		    coalesce(nullif(payload->>'total','')::numeric,0) AS total,
		    coalesce((SELECT sum(abs((r->>'total')::numeric)) FROM jsonb_array_elements(coalesce(nullif(payload->'refunds','null'),'[]')) r),0) AS refunded
		FROM crm_woo WHERE kind='orders' AND payload->>'date_created_gmt' >= $1 AND payload->>'date_created_gmt' < $2
	), summary AS (
	    SELECT currency,gateway,grouping(gateway) AS all_gateways, count(*) AS orders,
	        count(*) FILTER (WHERE paid) AS paid,count(*) FILTER (WHERE status='failed') AS failed,
	        count(*) FILTER (WHERE status='cancelled') AS cancelled,
	        coalesce(sum(total) FILTER (WHERE paid),0)::text AS gross, sum(refunded)::text AS refunds
	    FROM data GROUP BY GROUPING SETS ((currency),(currency,gateway))
	)
	SELECT coalesce(jsonb_agg(to_jsonb(summary)-'gateway'-'all_gateways' ORDER BY currency) FILTER(WHERE all_gateways=1),'[]'),
	    coalesce(jsonb_agg(to_jsonb(summary)-'all_gateways' ORDER BY currency,orders DESC) FILTER(WHERE all_gateways=0),'[]')
	FROM summary`, from.UTC().Format("2006-01-02T15:04:05"), until.UTC().Format("2006-01-02T15:04:05")).Scan(&out.Totals, &out.Gateways)
	return out, err
}

func generateReport(ctx context.Context, tx pgx.Tx, kind string, now time.Time) error {
	var synced bool
	if err := tx.QueryRow(ctx, "SELECT succeeded_at IS NOT NULL FROM crm_jobs WHERE name='orders'").Scan(&synced); err != nil || !synced {
		return errors.New("قبل از تولید گزارش، همگام‌سازی سفارش‌ها باید موفق باشد")
	}
	days := 7
	if kind == "monthly" {
		days = 30
	}
	local := now.In(tehran)
	end := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, tehran)
	start := end.AddDate(0, 0, -days)
	data, err := summarize(ctx, tx, start, end)
	if err != nil {
		return errors.New("محاسبهٔ گزارش ناموفق بود")
	}
	if _, err = tx.Exec(ctx, `INSERT INTO crm_reports(kind,period_start,period_end,payload)
		VALUES($1,$2,$3,$4) ON CONFLICT(kind,period_start,period_end) DO UPDATE SET payload=EXCLUDED.payload,created_at=now()`, kind, start, end, data); err != nil {
		return errors.New("ذخیرهٔ گزارش ناموفق بود")
	}
	return nil
}
