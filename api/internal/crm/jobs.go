package crm

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"time"
	_ "time/tzdata"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed schema.sql
var schema string

var tehran = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		panic(err)
	}
	return loc
}()

type app struct {
	msg          msgConfig
	msgHTTP      *http.Client
	brand        brand
	snapshotEnd  time.Time
	pool         *pgxpool.Pool
	woo          *wooClient
	secureCookie bool
	eventToken   [32]byte
	eventEnabled bool
}

type job struct {
	Name        string     `json:"name"`
	Enabled     bool       `json:"enabled"`
	Minutes     int        `json:"interval_minutes"`
	DailyAt     string     `json:"daily_at"`
	NextAt      time.Time  `json:"next_at"`
	Requested   bool       `json:"requested"`
	Running     bool       `json:"running"`
	StartedAt   *time.Time `json:"started_at"`
	FinishedAt  *time.Time `json:"finished_at"`
	SucceededAt *time.Time `json:"succeeded_at"`
	Cursor      *time.Time `json:"-"`
	Error       string     `json:"error"`
	Count       int        `json:"count"`
}

const jobColumns = "name,enabled,interval_minutes,coalesce(to_char(daily_at,'HH24:MI'),''),next_at,requested,started_at,finished_at,succeeded_at,cursor_at,last_error,last_count"

func readJob(row pgx.Row) (job, error) {
	var j job
	err := row.Scan(&j.Name, &j.Enabled, &j.Minutes, &j.DailyAt, &j.NextAt, &j.Requested, &j.StartedAt, &j.FinishedAt, &j.SucceededAt, &j.Cursor, &j.Error, &j.Count)
	j.Running = j.StartedAt != nil && j.FinishedAt == nil && time.Since(*j.StartedAt) < 36*time.Minute
	return j, err
}

func nextRun(settings job, now time.Time) time.Time {
	if settings.DailyAt == "" {
		return now.Add(time.Duration(settings.Minutes) * time.Minute)
	}
	hour, _ := time.Parse("15:04", settings.DailyAt)
	local := now.In(tehran)
	next := time.Date(local.Year(), local.Month(), local.Day(), hour.Hour(), hour.Minute(), 0, 0, tehran)
	if !next.After(now) {
		next = next.AddDate(0, 0, 1)
	}
	return next
}

func (a *app) run(ctx context.Context) {
	for {
		if err := a.runNext(ctx); err != nil && ctx.Err() == nil {
			slog.Error("scheduler", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Second):
		}
	}
}

func (a *app) runNext(ctx context.Context) error {
	conn, err := a.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	var locked bool
	if err = conn.QueryRow(ctx, "SELECT pg_try_advisory_lock(761433124)").Scan(&locked); err != nil || !locked {
		return err
	}
	defer func() {
		c, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if _, err := conn.Exec(c, "SELECT pg_advisory_unlock(761433124)"); err != nil {
			_ = conn.Conn().Close(c)
		}
	}()

	j, err := readJob(conn.QueryRow(ctx, `SELECT `+jobColumns+` FROM crm_jobs
		WHERE requested OR (enabled AND next_at <= now() AND ($1 OR name IN ('weekly','monthly')))
		ORDER BY requested DESC, next_at, name LIMIT 1`, a.woo != nil))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	started := time.Now().UTC().Truncate(time.Second)
	if _, err = conn.Exec(ctx, "UPDATE crm_jobs SET started_at=$2, finished_at=NULL,last_error='',requested=false WHERE name=$1", j.Name, started); err != nil {
		return err
	}
	runCtx, cancel := context.WithTimeout(ctx, 35*time.Minute)
	defer cancel()
	count, runErr := a.execute(runCtx, conn, j, started)

	// A cancelled process must still finish the job state and release its lock.
	finish, cancelFinish := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelFinish()
	tx, err := conn.Begin(finish)
	if err != nil {
		return err
	}
	defer tx.Rollback(finish)
	current, err := readJob(tx.QueryRow(finish, "SELECT "+jobColumns+" FROM crm_jobs WHERE name=$1 FOR UPDATE", j.Name))
	if err != nil {
		return err
	}
	next := nextRun(current, time.Now())
	message := ""
	if runErr != nil {
		message = runErr.Error()
		if !errors.Is(runErr, errNoWoo) && next.After(time.Now().Add(10*time.Minute)) {
			next = time.Now().Add(10 * time.Minute)
		}
	}
	_, err = tx.Exec(finish, `UPDATE crm_jobs SET finished_at=now(),next_at=$2,last_error=$3,
		last_count=CASE WHEN $3='' THEN $4 ELSE last_count END,
		succeeded_at=CASE WHEN $3='' THEN now() ELSE succeeded_at END,
		cursor_at=CASE WHEN $3='' THEN $5 ELSE cursor_at END WHERE name=$1`, j.Name, next, message, count, started)
	if err != nil {
		return err
	}
	return tx.Commit(finish)
}

func (a *app) execute(ctx context.Context, conn *pgxpool.Conn, j job, started time.Time) (int, error) {
	tx, err := conn.Begin(ctx)
	if err != nil {
		return 0, errors.New("آغاز تراکنش ناموفق بود")
	}
	defer func() {
		c, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = tx.Rollback(c)
	}()
	n := 0
	switch j.Name {
	case "weekly", "monthly":
		reportTime := started
		if !a.snapshotEnd.IsZero() {
			reportTime = a.snapshotEnd
		}
		err = generateReport(ctx, tx, j.Name, reportTime)
		n = 1
	case "orders", "customers":
		extra := url.Values{}
		if j.Name == "orders" && j.Cursor != nil {
			extra.Set("modified_after", j.Cursor.Add(-10*time.Minute).UTC().Format("2006-01-02T15:04:05"))
			extra.Set("dates_are_gmt", "true")
			extra.Set("orderby", "modified")
			extra.Set("order", "asc")
		}
		n, err = a.importRows(ctx, tx, j.Name, j.Name, fields[j.Name], extra)
	case "catalog":
		n, err = a.syncCatalog(ctx, tx)
	default:
		err = errors.New("کار ناشناخته")
	}
	if err != nil {
		return 0, err
	}
	if err = tx.Commit(ctx); err != nil {
		return 0, errors.New("ذخیرهٔ داده در پایگاه داده ناموفق بود")
	}
	return n, nil
}

func (a *app) syncCatalog(ctx context.Context, tx pgx.Tx) (int, error) {
	// All rows are replaced atomically. This also removes deleted variations.
	if _, err := tx.Exec(ctx, "DELETE FROM crm_woo WHERE kind IN ('products','categories','variations')"); err != nil {
		return 0, errors.New("آماده‌سازی کاتالوگ ناموفق بود")
	}
	products, err := a.importRows(ctx, tx, "products", "products", fields["products"], nil)
	if err != nil {
		return 0, err
	}
	categories, err := a.importRows(ctx, tx, "products/categories", "categories", fields["products/categories"], nil)
	if err != nil {
		return 0, err
	}
	rows, err := tx.Query(ctx, "SELECT id FROM crm_woo WHERE kind='products' AND jsonb_array_length(coalesce(payload->'variations','[]')) > 0 ORDER BY id")
	if err != nil {
		return 0, errors.New("خواندن فهرست تنوع‌ها ناموفق بود")
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return 0, errors.New("خواندن فهرست تنوع‌ها ناموفق بود")
	}
	total := products + categories
	for _, id := range ids {
		n, err := a.importRows(ctx, tx, fmt.Sprintf("products/%d/variations", id), "variations", fields["variations"], nil)
		if err != nil {
			return 0, err
		}
		total += n
	}
	return total, nil
}

func (a *app) importRows(ctx context.Context, tx pgx.Tx, route, kind, selectFields string, filters url.Values) (int, error) {
	q := url.Values{"per_page": {"100"}, "_fields": {selectFields}}
	for k, v := range filters {
		q[k] = v
	}
	total := 0
	for page := 1; page <= 10000; page++ {
		q.Set("page", strconv.Itoa(page))
		records, pages, err := a.woo.list(ctx, route, q)
		if err != nil {
			return 0, err
		}
		batch := &pgx.Batch{}
		for _, record := range records {
			id, selected, err := selectRecord(record, selectFields)
			if err != nil {
				return 0, fmt.Errorf("%s: ساختار رکورد نامعتبر است", route)
			}
			batch.Queue(`INSERT INTO crm_woo(kind,id,payload) VALUES ($1,$2,$3)
				ON CONFLICT (kind,id) DO UPDATE SET payload=EXCLUDED.payload`, kind, id, selected)
		}
		if batch.Len() > 0 {
			if err := tx.SendBatch(ctx, batch).Close(); err != nil {
				return 0, fmt.Errorf("%s: ذخیرهٔ داده ناموفق بود", route)
			}
		}
		total += len(records)
		if len(records) < 100 || (pages > 0 && page >= pages) {
			return total, nil
		}
	}
	return 0, fmt.Errorf("%s: سقف صفحه‌بندی", route)
}
