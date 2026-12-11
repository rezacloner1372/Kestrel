package crm

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// importSnapshot loads one dated export into the isolated localhost database.
func importSnapshot(ctx context.Context, pool *pgxpool.Pool, dir string, date time.Time) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "CREATE TABLE IF NOT EXISTS crm_snapshot (day date PRIMARY KEY)"); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, "INSERT INTO crm_snapshot VALUES($1) ON CONFLICT DO NOTHING", date.Format(time.DateOnly))
	if err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "ALTER TABLE crm_snapshot ADD COLUMN IF NOT EXISTS order_phones boolean NOT NULL DEFAULT false"); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "ALTER TABLE crm_snapshot ADD COLUMN IF NOT EXISTS rich boolean NOT NULL DEFAULT false"); err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var enriched, rich bool
		if err = tx.QueryRow(ctx, "SELECT order_phones,rich FROM crm_snapshot WHERE day=$1 FOR UPDATE", date.Format(time.DateOnly)).Scan(&enriched, &rich); err != nil {
			return err
		}
		if !enriched {
			files, err := filepath.Glob(filepath.Join(dir, "orders", "page-*.json"))
			if err != nil || len(files) == 0 {
				return fmt.Errorf("missing order pages for phone migration")
			}
			for _, file := range files {
				raw, err := os.ReadFile(file)
				if err != nil {
					return err
				}
				var orders []struct {
					ID      int64
					Billing struct{ Phone string }
				}
				if err = json.Unmarshal(raw, &orders); err != nil {
					return err
				}
				batch := &pgx.Batch{}
				for _, order := range orders {
					batch.Queue("UPDATE crm_woo SET payload=jsonb_set(payload,'{billing}',jsonb_build_object('phone',$1::text)) WHERE kind='orders' AND id=$2", order.Billing.Phone, order.ID)
				}
				if err = tx.SendBatch(ctx, batch).Close(); err != nil {
					return err
				}
			}
			if _, err = tx.Exec(ctx, "UPDATE crm_snapshot SET order_phones=true WHERE day=$1", date.Format(time.DateOnly)); err != nil {
				return err
			}
		}
		// Snapshots imported before buyer names and item details were stored get one refresh.
		if !rich {
			if err = refreshSnapshot(ctx, tx, dir); err != nil {
				return err
			}
			if _, err = tx.Exec(ctx, "UPDATE crm_snapshot SET rich=true WHERE day=$1", date.Format(time.DateOnly)); err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	var occupied bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM crm_woo)").Scan(&occupied); err != nil {
		return err
	}
	if occupied {
		return fmt.Errorf("snapshot import requires an empty demo database")
	}
	counts := map[string]int{}
	for _, resource := range []struct{ folder, kind, selection, job string }{
		{"orders", "orders", "orders", "orders"}, {"customers", "customers", "customers", "customers"},
		{"products", "products", "products", "catalog"}, {"product_categories", "categories", "products/categories", "catalog"},
	} {
		files, err := filepath.Glob(filepath.Join(dir, resource.folder, "page-*.json"))
		if err != nil || len(files) == 0 {
			return fmt.Errorf("missing snapshot pages for %s", resource.folder)
		}
		for _, file := range files {
			raw, err := os.ReadFile(file)
			if err != nil {
				return err
			}
			var records []json.RawMessage
			if err = json.Unmarshal(raw, &records); err != nil {
				return fmt.Errorf("%s: %w", filepath.Base(file), err)
			}
			batch := &pgx.Batch{}
			for _, record := range records {
				id, payload, err := selectRecord(record, fields[resource.selection])
				if err != nil {
					return err
				}
				batch.Queue("INSERT INTO crm_woo(kind,id,payload) VALUES ($1,$2,$3)", resource.kind, id, payload)
			}
			if err = tx.SendBatch(ctx, batch).Close(); err != nil {
				return err
			}
			counts[resource.job] += len(records)
		}
	}
	for name, count := range counts {
		if _, err = tx.Exec(ctx, "UPDATE crm_jobs SET enabled=false,last_count=$1,succeeded_at=now(),finished_at=now() WHERE name=$2", count, name); err != nil {
			return err
		}
	}
	for _, kind := range []string{"weekly", "monthly"} {
		if err = generateReport(ctx, tx, kind, date.AddDate(0, 0, 1)); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(ctx, "UPDATE crm_snapshot SET order_phones=true,rich=true WHERE day=$1", date.Format(time.DateOnly)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// refreshSnapshot rewrites every stored record from the same dated export with
// the current field selection, leaving all other tables untouched.
func refreshSnapshot(ctx context.Context, tx pgx.Tx, dir string) error {
	for _, resource := range []struct{ folder, kind, selection string }{
		{"orders", "orders", "orders"}, {"customers", "customers", "customers"},
		{"products", "products", "products"}, {"product_categories", "categories", "products/categories"},
	} {
		files, err := filepath.Glob(filepath.Join(dir, resource.folder, "page-*.json"))
		if err != nil || len(files) == 0 {
			return fmt.Errorf("missing snapshot pages for %s", resource.folder)
		}
		for _, file := range files {
			raw, err := os.ReadFile(file)
			if err != nil {
				return err
			}
			var records []json.RawMessage
			if err = json.Unmarshal(raw, &records); err != nil {
				return fmt.Errorf("%s: %w", filepath.Base(file), err)
			}
			batch := &pgx.Batch{}
			for _, record := range records {
				id, payload, err := selectRecord(record, fields[resource.selection])
				if err != nil {
					return err
				}
				batch.Queue(`INSERT INTO crm_woo(kind,id,payload) VALUES($1,$2,$3) ON CONFLICT (kind,id) DO UPDATE SET payload=EXCLUDED.payload`, resource.kind, id, payload)
			}
			if err = tx.SendBatch(ctx, batch).Close(); err != nil {
				return err
			}
		}
	}
	return nil
}
