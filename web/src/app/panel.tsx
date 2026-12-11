"use client";

import {FormEvent, useCallback, useEffect, useMemo, useState} from "react";
import {buildProfiles} from "./customer-model";
import {api, dayLabel, money, nf, setBusiness, stamp, statuses, unit} from "./client";
import {BrandContext, defaultBrand, themeStyle, type Brand as BrandInfo} from "./brand";
import {CustomizationTab} from "./customization";
import {Brand, Navigation, type Tab} from "./navigation";
import {Overview} from "./overview";
import {Profiles} from "./profiles";
import {BehaviorTab, LeadsTab, SEOTab} from "./growth";
import {views, type Dataset, type View} from "./report-model";
import {ReportStudio} from "./report-studio";
import {Composer, MessagingTab, type Audience, type Messaging} from "./messaging";

type User = {username: string; role: "admin" | "viewer"};
type Job = {
  name: string; enabled: boolean; interval_minutes: number; daily_at: string;
  next_at: string; started_at: string | null; finished_at: string | null;
  succeeded_at: string | null; error: string; requested: boolean; running: boolean; count: number;
};
type Amounts = {currency: string; orders: number; paid: number; failed: number; cancelled: number; gross: string; refunds: string};
type Summary = {from: string; until: string; totals: Amounts[]; gateways: (Amounts & {gateway: string})[]};
import type {Summary as OverviewSummary} from "./customer-model";
type Report = {id: number; kind: string; created_at: string; payload: Summary};
// Store payloads differ per record kind; each table reads only its own fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type History = {id: number; job: string; actor: string; changed_at: string};
type WooCheck = {route: string; ok: boolean; error?: string};
type PeopleData = Parameters<typeof Profiles>[0]["data"];

const jobs: Record<string, string> = {orders: "سفارش‌ها", customers: "مشتری‌ها", catalog: "محصولات و موجودی", weekly: "گزارش هفتگی", monthly: "گزارش ماهانه"};
const tabs: {id: Tab; title: string; admin?: boolean}[] = [
  {id: "summary", title: "نمای کلی"}, {id: "sales", title: "تحلیل فروش"}, {id: "payments", title: views.payments, admin: true},
  {id: "orders", title: views.orders, admin: true}, {id: "profiles", title: "لیدهای خریدار", admin: true},
  {id: "buyers", title: views.buyers, admin: true}, {id: "loyal", title: views.loyal, admin: true}, {id: "intent", title: views.intent, admin: true},
  {id: "leads", title: "لیدهای درخواستی", admin: true}, {id: "messaging", title: "پیام‌رسانی", admin: true}, {id: "records", title: "داده‌های فروشگاه", admin: true},
  {id: "behavior", title: "رفتار خرید"}, {id: "seo", title: "سئو", admin: true}, {id: "reports", title: "گزارش‌ها"},
  {id: "brand", title: "نام و ظاهر", admin: true}, {id: "settings", title: "زمان‌بندی و اتصال"}, {id: "users", title: "کاربران", admin: true},
];
const stock: Record<string, string> = {instock: "موجود", outofstock: "ناموجود", onbackorder: "پیش‌سفارش"};

function JobForm({job, admin, onChange}: {job: Job; admin: boolean; onChange: () => void}) {
  const [enabled, setEnabled] = useState(job.enabled);
  const [minutes, setMinutes] = useState(job.interval_minutes);
  const [mode, setMode] = useState(job.daily_at ? "daily" : "interval");
  const [at, setAt] = useState(job.daily_at || "08:00");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const active = job.requested || job.running;
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try { await api(`jobs/${job.name}`, "PUT", {enabled, interval_minutes: minutes, daily_at: mode === "daily" ? at : ""}); setMessage("تنظیمات ذخیره شد"); onChange(); }
    catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
  }
  async function run() {
    setBusy(true);
    try { await api(`jobs/${job.name}/run`, "POST"); setMessage("در صف اجرا قرار گرفت"); onChange(); }
    catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
  }
  return <article className="card job">
    <div className="card-heading"><h3>{jobs[job.name]}</h3>
      <span className={"status " + (active ? "wait" : job.error ? "bad" : job.enabled ? "ok" : "off")}>
        {active ? "در صف یا در حال اجرا" : job.error ? "خطا" : job.enabled ? "فعال" : "متوقف"}</span></div>
    <dl className="details">
      <div><dt>آخرین موفقیت</dt><dd>{stamp(job.succeeded_at)}</dd></div>
      <div><dt>اجرای بعدی</dt><dd>{job.enabled ? stamp(job.next_at) : "—"}</dd></div>
      <div><dt>آخرین اجرا</dt><dd>{stamp(job.started_at)}</dd></div>
      <div><dt>رکورد آخرین موفقیت</dt><dd>{nf.format(job.count)}</dd></div>
    </dl>
    {job.error && <p className="alert" role="status">{job.error}</p>}
    {admin && <form onSubmit={submit} className="controls">
      <label className="check"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)}/> اجرای خودکار</label>
      <label>نوع زمان‌بندی<select value={mode} onChange={e => setMode(e.target.value)}><option value="interval">فاصلهٔ ثابت</option><option value="daily">روزانه به وقت تهران</option></select></label>
      {mode === "interval" && <div className="chips">{[60, 360, 720, 1440].map(v => <button type="button" className="chip" aria-pressed={minutes === v} key={v} onClick={() => setMinutes(v)}>{nf.format(v / 60)} ساعت</button>)}</div>}
      {mode === "daily" ? <label>ساعت اجرا<input required type="time" value={at} onChange={e => setAt(e.target.value)}/></label>
        : <label>فاصله به دقیقه<input required type="number" min={5} max={44640} value={minutes || ""} onChange={e => setMinutes(e.target.valueAsNumber)}/></label>}
      <div className="actions"><button disabled={busy}>ذخیره</button><button type="button" className="secondary" disabled={busy || active} onClick={run}>اجرا الان</button></div>
      <small aria-live="polite">{message}</small>
    </form>}
  </article>;
}

const recordKinds = [["orders", "سفارش‌ها"], ["customers", "مشتری‌ها"], ["products", "محصولات"], ["variations", "تنوع‌ها"], ["categories", "دسته‌ها"]] as const;

function Records({initial, openProfile}: {initial: string; openProfile: (person: string) => void}) {
  const [kind, setKind] = useState<string>("orders");
  const [query, setQuery] = useState(initial);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const load = useCallback((q: string, signal: {cancelled: boolean}) => {
    api<Row[]>(`records/${kind}?q=${encodeURIComponent(q)}`).then(data => { if (!signal.cancelled) { setRows(data); setError(""); } })
      .catch((e: Error) => { if (!signal.cancelled) setError(e.message); });
  }, [kind]);
  useEffect(() => {
    const signal = {cancelled: false};
    load(initial ? query || initial : query, signal);
    return () => { signal.cancelled = true; };
  }, [kind, load, initial, query]);
  const customer = (r: Row) => <button className="link" onClick={() => openProfile(r.customer_id > 0 ? "account:" + r.customer_id : "guest:" + (r.billing?.phone ?? ""))}>
    {[r.billing?.first_name, r.billing?.last_name].filter(Boolean).join(" ") || "بدون نام"}</button>;
  return <>
    <form className="toolbar" onSubmit={e => { e.preventDefault(); load(query, {cancelled: false}); }}>
      <label>نوع داده<select value={kind} onChange={e => { setRows([]); setKind(e.target.value); }}>{recordKinds.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label className="grow">جست‌وجو<input value={query} onChange={e => setQuery(e.target.value)} placeholder="شناسه، نام، شماره یا کد کالا"/></label>
      <button>جست‌وجو</button>
    </form>
    {error && <p className="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!rows.length ? <p className="empty">داده‌ای برای نمایش پیدا نشد.</p> :
      <div className="card flush"><div className="table-wrap"><table>
        {kind === "orders" ? <>
          <caption>{nf.format(rows.length)} سفارش آخر</caption>
          <thead><tr><th>سفارش</th><th>تاریخ</th><th>نام</th><th>نام خانوادگی</th><th>موبایل</th><th>شهر</th><th>روش پرداخت</th><th>وضعیت</th><th>مبلغ</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.id}>
            <td dir="ltr">{r.number ?? r.id}</td><td>{dayLabel((r.date_created_gmt ?? "").slice(0, 10))}</td>
            <td>{r.customer_id > 0 ? customer(r) : r.billing?.first_name || "—"}</td>
            <td>{r.billing?.last_name || "—"}</td><td dir="ltr">{r.billing?.phone}</td><td>{r.billing?.city || "—"}</td>
            <td>{r.payment_method_title || r.payment_method}</td><td><span className={"status " + ["completed", "processing"].includes(r.status) ? "ok" : r.status === "failed" ? "bad" : "off"}>{statuses[r.status] ?? r.status}</span></td>
            <td><b>{money.format(Number(r.total ?? 0))}</b> <small>{unit(r.currency)}</small></td></tr>)}</tbody></> : null}
        {kind === "customers" ? <>
          <caption>{nf.format(rows.length)} مشتری آخر</caption>
          <thead><tr><th>شناسه</th><th>نام</th><th>نام خانوادگی</th><th>موبایل</th><th>شهر</th><th>تاریخ عضویت</th><th/></tr></thead>
          <tbody>{rows.map(r => <tr key={r.id}>
            <td dir="ltr">{nf.format(r.id)}</td><td>{r.first_name && r.first_name !== "." ? r.first_name : "—"}</td><td>{r.last_name && r.last_name !== "." ? r.last_name : "—"}</td>
            <td dir="ltr">{r.billing?.phone}</td><td>{r.billing?.city || "—"}</td><td>{dayLabel((r.date_created_gmt ?? "").slice(0, 10))}</td>
            <td><button className="link" onClick={() => openProfile("account:" + r.id)}>پروفایل لید</button></td></tr>)}</tbody></> : null}
        {kind === "products" ? <>
          <caption>{nf.format(rows.length)} محصول آخر</caption>
          <thead><tr><th>شناسه</th><th>نام</th><th>کد کالا</th><th>دسته‌ها</th><th>قیمت</th><th>وضعیت</th><th>موجودی</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.id}><td dir="ltr">{nf.format(r.id)}</td><td>{r.name}</td><td dir="ltr">{r.sku || "—"}</td>
            <td>{(r.categories ?? []).map((c: Row) => c.name).filter(Boolean).join("، ") || "—"}</td>
            <td>{r.price ? <>{money.format(Number(r.price))} <small>تومان</small></> : "—"}</td>
            <td>{r.status === "draft" ? "پیش‌نویس" : r.status === "publish" ? "انتشار" : r.status}</td>
            <td><span className={"status " + (r.stock_status === "instock" ? "ok" : r.stock_status === "outofstock" ? "bad" : "wait")}>{stock[r.stock_status] ?? r.stock_status}</span> {r.stock_quantity != null && nf.format(r.stock_quantity)}</td></tr>)}</tbody></> : null}
        {(kind === "categories" || kind === "variations") && <>
          <caption>{nf.format(rows.length)} ردیف آخر</caption>
          <thead><tr><th>شناسه</th><th>نام یا کد کالا</th><th>جزئیات</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.id}><td dir="ltr">{nf.format(r.id)}</td><td>{r.name ?? r.sku ?? "—"}</td>
            <td>{kind === "categories" ? "نشانی: " + (r.slug ?? "—") : [r.stock_status ? stock[r.stock_status] : "", r.price ? money.format(Number(r.price)) + " تومان" : ""].filter(Boolean).join(" · ") || "—"}</td></tr>)}</tbody></>}
      </table></div></div>}
  </>;
}

function Accounts() {
  const [users, setUsers] = useState<User[]>([]);
  const [message, setMessage] = useState("");
  const load = () => api<User[]>("users").then(setUsers).catch(e => setMessage(e.message));
  useEffect(() => { void load(); }, []);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, values = Object.fromEntries(new FormData(form));
    try { await api("users", "POST", values); form.reset(); setMessage("کاربر اضافه شد"); void load(); }
    catch (error) { setMessage((error as Error).message); }
  }
  return <>
    <form className="toolbar" onSubmit={create}>
      <label>نام کاربری<input name="username" required autoComplete="off" dir="ltr"/></label>
      <label>رمز اولیه<input name="password" type="password" minLength={12} required autoComplete="new-password" dir="ltr"/></label>
      <label>نقش<select name="role"><option value="viewer">مشاهده‌گر</option><option value="admin">مدیر</option></select></label>
      <button>افزودن کاربر</button>
    </form>
    {message && <p role="status">{message}</p>}
    <div className="card flush"><div className="table-wrap"><table><thead><tr><th>کاربر</th><th>نقش</th></tr></thead><tbody>
      {users.map(u => <tr key={u.username}><td><bdi>{u.username}</bdi></td><td>{u.role === "admin" ? "مدیر" : "مشاهده‌گر"}</td></tr>)}
    </tbody></table></div></div>
  </>;
}

export function Panel() {
  const [user, setUser] = useState<User | null>(null);
  const [brand, setBrand] = useState<BrandInfo>(defaultBrand);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("summary");
  const [schedule, setSchedule] = useState<Job[]>([]);
  const [snapshot, setSnapshot] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [viewerSummary, setViewerSummary] = useState<OverviewSummary | null>(null);
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [people, setPeople] = useState<PeopleData | null>(null);
  const [behavior, setBehavior] = useState<{kind: string; events: number; sessions: number}[] | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [checks, setChecks] = useState<WooCheck[]>([]);
  const [checking, setChecking] = useState(false);
  const [recordsQuery, setRecordsQuery] = useState("");
  const [leadFocus, setLeadFocus] = useState<string | null>(null);
  const [messaging, setMessaging] = useState<Messaging | null>(null);
  const [compose, setCompose] = useState<{audience: Audience; code?: string} | null>(null);
  const [leads, setLeads] = useState(0);
  const [seo, setSeo] = useState(0);
  const admin = user?.role === "admin";
  const studioView: View | null = tab === "reports" ? "sales" : Object.hasOwn(views, tab) ? tab as View : null;

  const loadJobs = useCallback(() => { void api<{jobs: Job[]; woo_configured: boolean; snapshot: boolean}>("jobs")
    .then(d => { setSchedule(d.jobs); setConfigured(d.woo_configured); setSnapshot(d.snapshot); }).catch(e => setError(e.message)); }, []);

  useEffect(() => {
    void api<User>("me").then(setUser).catch(() => {}).finally(() => setLoading(false));
    void api<BrandInfo & {product?: string}>("brand").then(b => { delete (b as {product?: string}).product; setBrand(b); setBusiness(b.name); }).catch(() => {});
  }, []);
  const applyBrand = (b: BrandInfo) => { setBrand(b); setBusiness(b.name); };
  useEffect(() => {
    if (!user) return;
    loadJobs();
    const timer = setInterval(loadJobs, 15000);
    const signal = {cancelled: false};
    void api<typeof behavior>("behavior").then(d => signal.cancelled || setBehavior(d ?? [])).catch(() => signal.cancelled || setBehavior([]));
    void api<Report[]>("reports").then(d => signal.cancelled || setReports(d)).catch(() => {});
    void api<unknown[]>("leads").then(d => signal.cancelled || setLeads(d.length)).catch(() => {});
    void api<unknown[]>("seo").then(d => signal.cancelled || setSeo(d.length)).catch(() => {});
    const loadMessages = () => api<Messaging>("messaging").then(d => signal.cancelled || setMessaging(d)).catch(() => {});
    loadMessages();
    void api<History[]>("history").then(d => signal.cancelled || setHistory(d)).catch(() => {});
    if (user.role === "viewer") void api<OverviewSummary>("summary").then(d => signal.cancelled || setViewerSummary(d)).catch(e => setError(e.message));
    else {
      void api<Dataset>("analytics").then(d => signal.cancelled || setDataset(d)).catch(e => setError(e.message));
      void api<PeopleData>("people").then(d => signal.cancelled || setPeople(d)).catch(e => setError(e.message));
    }
    return () => { clearInterval(timer); signal.cancelled = true; };
  }, [user, loadJobs]);

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError("");
    try { setUser(await api<User>("login", "POST", Object.fromEntries(new FormData(e.currentTarget)))); }
    catch (err) { setError((err as Error).message); }
  }
  async function logout() {
    try { await api("logout", "POST"); setUser(null); setTab("summary"); setError(""); }
    catch (err) { setError((err as Error).message); }
  }
  async function testConnection() {
    setChecking(true); setError(""); setChecks([]);
    try { const r = await api<{checks: Record<string, WooCheck>}>("woo/check", "POST"); setChecks(Object.values(r.checks)); }
    catch (err) { setError((err as Error).message); } finally { setChecking(false); }
  }
  const go = (id: Tab) => { setError(""); setTab(id); window.scrollTo(0, 0); };
  const search = (q: string) => { setRecordsQuery(q); setTab("records"); };
  const openProfile = (person: string) => { setLeadFocus(person); setTab("profiles"); };
  const title = tabs.find(t => t.id === tab)?.title ?? "";
  const refreshMessaging = () => { void api<Messaging>("messaging").then(setMessaging).catch(e => setError(e.message)); };
  const composeMessage = (audience: Audience, code?: string) => setCompose({audience, code});
  // Report tabs know buyers by number; profiles know them by key. Orders link the two.
  const profilesByKey = useMemo(() => new Map(buildProfiles(people ?? {asOf: "", snapshot: false, products: [], rows: []}).map(p => [p.key, p])), [people]);
  const keyOfOrder = useMemo(() => new Map((people?.rows ?? []).map(r => [r.id, r.person])), [people]);
  const messageFromGroup = (numbers: number[]) => {
    const keys = new Set<string>();
    for (const row of dataset?.rows ?? []) if (numbers.includes(row.person)) { const k = keyOfOrder.get(row.id); if (k) keys.add(k); }
    composeMessage({label: "پیام به گروه " + title, people: [...keys].flatMap(k => profilesByKey.get(k) ?? [])});
  };

  return <BrandContext.Provider value={brand}><main className={user ? "workspace" : "auth-page"} style={themeStyle(brand)}>
    {loading ? <p className="empty">در حال بارگذاری…</p> : !user ?
      <section className="login"><Brand/><h1><bdi>Kestrel</bdi> CRM</h1><h2>{brand.name ? "ورود به پنل " + brand.name : "ورود به پنل"}</h2>
        <form className="controls" onSubmit={login}>
          <label>نام کاربری<input name="username" autoComplete="username" required dir="ltr"/></label>
          <label>رمز عبور<input name="password" type="password" autoComplete="current-password" required dir="ltr"/></label>
          {error && <p className="alert" role="alert">{error}</p>}<button>ورود</button>
        </form>
      </section> :
      <>
        <Navigation items={tabs.filter(t => !t.admin || admin)} tab={tab} choose={go} username={user.username} logout={logout} search={search} role={user.role}/>
        <section className="section" aria-label={title}>
          {tab !== "summary" && tab !== "profiles" && <div className="page-title"><h1>{title}</h1></div>}
          {error && <p className="alert" role="alert">{error}</p>}
          {tab === "summary" && <Overview data={admin ? dataset : null} people={admin ? people : null} summary={viewerSummary}
            behavior={behavior} jobs={schedule} leads={leads} reports={reports.length} seo={seo} open={id => go(id as Tab)}/>}
          {tab === "reports" && (reports.length ? reports.map(r => <details className="card history" key={r.id}>
            <summary>{jobs[r.kind]} · {stamp(r.created_at)}</summary>
            <dl className="details">{(r.payload.totals ?? []).map(t => <div key={t.currency}>
              <dt>{t.orders} سفارش · {money.format(Number(t.gross))} {unit(t.currency)}</dt><dd>{t.paid} پرداخت‌شده · {t.failed} ناموفق · {t.cancelled} لغوشده</dd></div>)}</dl>
          </details>) : <p className="empty">گزارش ذخیره‌شده‌ای وجود ندارد. زمان‌بندی گزارش را از بخش تنظیمات فعال کن.</p>)}
          {studioView && <>
            <p className="muted">{snapshot ? "دادهٔ محلی" : "آخرین دریافت سفارش‌ها"} · {stamp(schedule.find(j => j.name === "orders")?.succeeded_at ?? null)}</p>
            {admin && dataset ? <ReportStudio data={dataset} view={studioView} admin identity={user.username} messageAction={messaging ? messageFromGroup : undefined}/> : <p className="empty" role="status">در حال بارگذاری گزارش…</p>}
          </>}
          {tab === "settings" && <>
            <div className="connection">
              <p>{configured === null ? "در حال بررسی اتصال…" : configured ? "کلید ووکامرس تنظیم شده است" : "کلید فقط‌خواندنی ووکامرس هنوز تنظیم نشده است"}</p>
              {admin && <button onClick={testConnection} disabled={!configured || checking}>{checking ? "در حال بررسی…" : "تست خواندن از فروشگاه"}</button>}
            </div>
            {!!checks.length && <ul className="checks">{checks.map(c => <li key={c.route}><code dir="ltr">{c.route}</code> · {c.ok ? "خواندن موفق بود" : c.error}</li>)}</ul>}
            <div className="grid">{schedule.map(j => <JobForm key={j.name} job={j} admin={admin} onChange={loadJobs}/>)}</div>
            {admin && !!history.length && <details className="card history"><summary>تاریخچهٔ تغییر تنظیمات</summary><ul>
              {history.map(h => <li key={h.id}>{jobs[h.job]} · {h.actor} · {stamp(h.changed_at)}</li>)}</ul></details>}
          </>}
          {tab === "records" && admin && <Records key={recordsQuery} initial={recordsQuery} openProfile={openProfile}/>}
          {tab === "users" && admin && <Accounts/>}
          {tab === "brand" && admin && <CustomizationTab brand={brand} saved={applyBrand}/>}
          {tab === "seo" && admin && <SEOTab/>}
          {tab === "leads" && admin && <LeadsTab/>}
          {tab === "behavior" && <BehaviorTab/>}
          {tab === "profiles" && (people ? <Profiles data={people} focus={leadFocus} messaging={messaging} refreshMessaging={refreshMessaging} compose={composeMessage}/> : <p className="empty" role="status">در حال بارگذاری پروفایل‌ها…</p>)}
          {tab === "messaging" && admin && (messaging ? <MessagingTab data={messaging} refresh={refreshMessaging} open={(audience, code) => composeMessage(audience, code)}/> : <p className="empty" role="status">در حال بارگذاری…</p>)}
        </section>
        {compose && messaging && <Composer audience={compose.audience} data={messaging} defaultCode={compose.code} onClose={() => setCompose(null)}
          onDone={() => { void api<Messaging>("messaging").then(setMessaging); void api<PeopleData>("people").then(setPeople); }}/>}
      </>}
  </main></BrandContext.Provider>;
}
