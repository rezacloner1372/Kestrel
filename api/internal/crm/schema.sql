CREATE TABLE IF NOT EXISTS crm_jobs (
    name text PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT true,
    interval_minutes integer NOT NULL CHECK (interval_minutes BETWEEN 5 AND 44640),
    daily_at time,
    next_at timestamptz NOT NULL DEFAULT now(),
    requested boolean NOT NULL DEFAULT false,
    started_at timestamptz,
    finished_at timestamptz,
    succeeded_at timestamptz,
    cursor_at timestamptz,
    last_error text NOT NULL DEFAULT '',
    last_count integer NOT NULL DEFAULT 0
);
INSERT INTO crm_jobs(name, interval_minutes, enabled) VALUES
    ('orders', 360, true), ('customers', 720, true), ('catalog', 720, true),
    ('weekly', 10080, false), ('monthly', 43200, false)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS crm_woo (
    kind text NOT NULL,
    id bigint NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS crm_order_date ON crm_woo ((payload->>'date_created_gmt')) WHERE kind = 'orders';

CREATE TABLE IF NOT EXISTS crm_reports (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind text NOT NULL,
    period_start timestamptz NOT NULL,
    period_end timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    payload jsonb NOT NULL,
    UNIQUE (kind, period_start, period_end)
);
CREATE TABLE IF NOT EXISTS crm_users (
    username text PRIMARY KEY,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin','viewer')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_sessions (
    token_hash text PRIMARY KEY,
    username text NOT NULL REFERENCES crm_users(username) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS crm_settings_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job text NOT NULL REFERENCES crm_jobs(name),
    actor text NOT NULL,
    settings jsonb NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_login_attempts (
    username text PRIMARY KEY,
    window_start timestamptz NOT NULL,
    attempts integer NOT NULL
);
CREATE TABLE IF NOT EXISTS crm_seo_imports (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source text NOT NULL,
    filename text NOT NULL,
    fingerprint text NOT NULL,
    rows jsonb NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(source,fingerprint)
);

CREATE TABLE IF NOT EXISTS crm_leads (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    phone text NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('restock','size_help','marketing')),
    source text NOT NULL,
    variation_id bigint CHECK(variation_id > 0),
    consent boolean NOT NULL,
    stage text NOT NULL DEFAULT 'new' CHECK(stage IN ('new','contacted','closed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (purpose <> 'restock' OR variation_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_open_lead ON crm_leads(phone,purpose,coalesce(variation_id,0)) WHERE stage <> 'closed';
CREATE TABLE IF NOT EXISTS crm_behavior_events (
    event_id text PRIMARY KEY,
    session_id text NOT NULL,
    kind text NOT NULL CHECK(kind IN ('view_item','select_size','add_to_cart','begin_checkout','purchase')),
    product_id bigint CHECK(product_id > 0),
    variation_id bigint CHECK(variation_id > 0),
    happened_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_behavior_period ON crm_behavior_events(happened_at,kind);

-- Messaging: templates, opt-in contacts for chat channels, and the send queue.
CREATE TABLE IF NOT EXISTS crm_msg_templates (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text UNIQUE,
    title text NOT NULL,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO crm_msg_templates(code,title,body)
SELECT v.code,v.title,v.body FROM (VALUES
    ('thank','تشکر از خرید','{name} عزیز، از خریدت از {brand} ممنونیم. امیدواریم از خریدت لذت ببری.'),
    ('new-arrival','معرفی مدل‌های جدید','{name} عزیز، مدل‌های تازهٔ «{category}» به فروشگاه {brand} اضافه شد. اگر دوست داشتی، یک نگاه بینداز.'),
    ('second-buy','پیشنهاد خرید بعدی','{name} عزیز، انتخاب‌هایت همیشه خوب بوده. مدل‌های تازهٔ {brand} رسید؛ شاید این بار هم چیزی دوست داشته باشی.'),
    ('loyal','تشکر ویژهٔ مشتری وفادار','{name} عزیز، یکی از مشتریان همیشگی {brand} هستی و این برای ما ارزشمند است. ممنون که همراهمان هستی.'),
    ('win-back','بازگرداندن مشتری','{name} عزیز، دلتنگ خریدت هستیم! این هفته مدل‌های تازه‌ای رسید که شاید دوست داشته باشی.'),
    ('interest','یادآوری علاقه‌مندی','{name} عزیز، از «{category}» خوشت آمده بود؛ مدل‌های جدیدش رسید.'),
    ('failed','پیگیری سفارش ناتمام','{name} عزیز، سفارشت کامل نشد. اگر سوالی داری، تیم پشتیبانی {brand} کمکت می‌کند.')
) AS v(code,title,body) WHERE NOT EXISTS (SELECT 1 FROM crm_msg_templates t WHERE t.code=v.code);

CREATE TABLE IF NOT EXISTS crm_msg_contacts (
    person text NOT NULL,
    channel text NOT NULL CHECK (channel IN ('sms','bale','eita')),
    address text NOT NULL DEFAULT '',
    opted_out boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (person, channel)
);
CREATE TABLE IF NOT EXISTS crm_msg_links (
    code text PRIMARY KEY,
    person text NOT NULL,
    channel text NOT NULL CHECK (channel IN ('bale','eita')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_msg_campaigns (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    channel text NOT NULL,
    label text NOT NULL DEFAULT '',
    recipients integer NOT NULL DEFAULT 0,
    created_by text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm_msg_out (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    campaign bigint,
    channel text NOT NULL CHECK (channel IN ('sms','bale','eita')),
    person text NOT NULL,
    address text NOT NULL,
    body text NOT NULL,
    label text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed')),
    error text NOT NULL DEFAULT '',
    created_by text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    claimed_at timestamptz,
    sent_at timestamptz,
    reference text NOT NULL DEFAULT '',
    delivery text NOT NULL DEFAULT '',
    vars text NOT NULL DEFAULT '',
    pattern bigint NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS crm_msg_settings (
    channel text PRIMARY KEY,
    value bytea NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS crm_msg_out_queue ON crm_msg_out(status,id);
CREATE INDEX IF NOT EXISTS crm_msg_out_person ON crm_msg_out(person,channel,created_at);
CREATE TABLE IF NOT EXISTS crm_msg_offset (channel text PRIMARY KEY, last_update bigint NOT NULL DEFAULT 0);

CREATE INDEX IF NOT EXISTS crm_msg_out_campaign ON crm_msg_out(campaign);
ALTER TABLE crm_msg_out ADD COLUMN IF NOT EXISTS reference text NOT NULL DEFAULT '';
ALTER TABLE crm_msg_out ADD COLUMN IF NOT EXISTS delivery text NOT NULL DEFAULT '';
ALTER TABLE crm_msg_out ADD COLUMN IF NOT EXISTS vars text NOT NULL DEFAULT '';
ALTER TABLE crm_msg_out ADD COLUMN IF NOT EXISTS pattern bigint NOT NULL DEFAULT 0;

ALTER TABLE crm_msg_out ADD COLUMN IF NOT EXISTS route text NOT NULL DEFAULT '';
ALTER TABLE crm_msg_out ADD COLUMN IF NOT EXISTS extra jsonb;
ALTER TABLE crm_msg_contacts ADD COLUMN IF NOT EXISTS blocked boolean NOT NULL DEFAULT false;

-- Branding is editable in the admin panel; one row.
CREATE TABLE IF NOT EXISTS crm_brand (
    id integer PRIMARY KEY CHECK (id = 1),
    name text NOT NULL DEFAULT '',
    tagline text NOT NULL DEFAULT '',
    mark text NOT NULL DEFAULT '',
    color text NOT NULL DEFAULT '',
    accent text NOT NULL DEFAULT '',
    updated_by text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);
UPDATE crm_msg_templates SET body=replace(body,'پینک','{brand}') WHERE code IS NOT NULL;
