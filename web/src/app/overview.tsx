"use client";

import {useMemo, useState} from "react";
import {Columns, Donut, HBars, TrendChart, palette} from "./charts";
import {compact, dayLabel, daysBetween, money, nf, offset, statuses, toBars} from "./client";
import {analyze, buildProfiles, rank, segments, type PeopleData, type Summary} from "./customer-model";
import type {Dataset} from "./report-model";
import type {Summary as SummaryRows} from "./customer-model";

type Props = {
  data: Dataset | null; people: PeopleData | null; summary: SummaryRows | null;
  behavior: {kind: string; events: number; sessions: number}[] | null;
  jobs: {name: string; enabled: boolean; succeeded_at: string | null; error: string; running: boolean}[];
  leads: number; reports: number; seo: number; open: (tab: string) => void;
};
const steps = [["view_item", "مشاهدهٔ محصول"], ["add_to_cart", "افزودن به سبد"], ["begin_checkout", "شروع پرداخت"], ["purchase", "خرید"]] as const;
const sample = [{kind: "view_item", events: 4820, sessions: 1310}, {kind: "add_to_cart", events: 640, sessions: 388}, {kind: "begin_checkout", events: 410, sessions: 262}, {kind: "purchase", events: 196, sessions: 190}];
const weekdays: [number, string][] = [[6, "شنبه"], [0, "یکشنبه"], [1, "دوشنبه"], [2, "سه‌شنبه"], [3, "چهارشنبه"], [4, "پنجشنبه"], [5, "جمعه"]];
const shortWeek = ["ی", "د", "س", "چ", "پ", "ج", "ش"];
const tiles = [["completed", "تکمیل‌شده", "var(--berry-ink)"], ["processing", "در حال پردازش", "#2a6fb0"], ["failed", "ناموفق", "#d98a2b"], ["cancelled", "لغوشده", "#c9503f"]] as const;

export function Overview({data, people, summary, behavior, jobs, leads, reports, seo, open}: Props) {
  const [days, setDays] = useState(30);
  const [demo, setDemo] = useState(false);
  const admin = !!data?.rows.length;
  const asOf = data?.asOf ?? "";
  const model = useMemo(() => {
    if (!data || !people) return null;
    const first = data.rows.reduce((d, r) => r.day < d ? r.day : d, asOf);
    const to = asOf, from = days ? offset(asOf, 1 - days) : first;
    const length = daysBetween(from, to) + 1;
    const before = offset(from, -length);
    const inside = (day: string) => day >= from && day <= to;
    const previous = (day: string) => day >= before && day < from;
    const stats = (rows: typeof data.rows) => {
      let gross = 0, paid = 0, refunds = 0;
      const buyers = new Set<number>();
      for (const r of rows) if (r.currency === "IRT") { if (r.paid) { gross += r.gross; paid++; buyers.add(r.person); } refunds += r.refund; }
      return {gross, paid, orders: rows.length, buyers: buyers.size, refunds};
    };
    const rows = data.rows.filter(r => inside(r.day));
    const cur = stats(rows), prev = stats(data.rows.filter(r => previous(r.day)));
    const step = length <= 45 ? "day" : length <= 220 ? "week" : "month";
    const buckets = new Map<string, {gross: number; orders: number}>();
    for (let d = from; d <= to; d = offset(d, 1)) buckets.set(d, {gross: 0, orders: 0});
    for (const r of rows) {
      const b = buckets.get(r.day); if (!b) continue;
      b.orders++; if (r.paid && r.currency === "IRT") b.gross += r.gross;
    }
    const series = [...buckets].map(([day, b]) => ({day, ...b}));
    const stepKey = (day: string) => step === "day" ? day : step === "week" ? offset(day, -daysBetween(from, day) % 7) : day.slice(0, 7) + "-01";
    const merged = new Map<string, {gross: number; orders: number}>();
    for (const p of series) { const k = stepKey(p.day); const m = merged.get(k) ?? {gross: 0, orders: 0}; m.gross += p.gross; m.orders += p.orders; merged.set(k, m); }
    const points = [...merged].map(([day, m]) => ({label: step === "month" ? dayLabel(day).split(" ")[1] + " " + dayLabel(day).split(" ")[2] : dayLabel(day), value: m.gross, bars: m.orders}));

    const gate = new Map<string, number>();
    const status: Record<string, number> = {completed: 0, processing: 0, failed: 0, cancelled: 0};
    const week = new Map<number, number>(weekdays.map(([d]) => [d, 0] as [number, number]));
    for (const r of rows) {
      if (r.paid && r.currency === "IRT") gate.set(r.gateway, (gate.get(r.gateway) ?? 0) + 1);
      status[r.status in status ? r.status : "processing"]++;
      if (r.paid) week.set(new Date(r.day + "T12:00:00Z").getUTCDay(), (week.get(new Date(r.day + "T12:00:00Z").getUTCDay()) ?? 0) + 1);
    }
    const gates: [string, number][] = rank(Object.fromEntries(gate));
    const top = gates.slice(0, 4).map((g, i) => ({label: g[0], value: g[1], color: palette[i]}));
    const rest = gates.slice(4).reduce((s, g) => s + g[1], 0);
    if (rest) top.push({label: "سایر", value: rest, color: palette[7]});

    const cats: Record<string, number> = {};
    const cities: Record<string, number> = {};
    const feed: {id: number; name: string; status: string; gross: number; day: string; count: number}[] = [];
    const firstPaid = new Map<string, string>();
    for (const p of buildProfiles(people)) { if (p.paid[0]) firstPaid.set(p.key, p.paid[0].day); }
    let fresh = 0;
    const buyersNow = new Set<string>();
    for (const o of people.rows.filter(o => inside(o.day))) {
      if (feed.length < 400) feed.push({id: o.id, name: [o.first, o.last].join(" "), status: o.status, gross: Number(o.gross), day: o.day, count: o.items.length});
      if (!o.paid || o.currency !== "IRT") continue;
      buyersNow.add(o.person);
      if (firstPaid.get(o.person) === o.day) fresh++;
      if (o.city) cities[o.city] = (cities[o.city] ?? 0) + 1;
      for (const item of o.items) for (const c of people.products.find(x => x.id === item.product)?.categories ?? ["سایر"]) cats[c || "سایر"] = (cats[c || "سایر"] ?? 0) + Number(item.total);
    }
    feed.sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
    const segmentsCount: Record<string, number> = {};
    for (const p of buildProfiles(people)) if (p.paid.some(o => inside(o.day))) { const s = analyze(p, asOf).segment; segmentsCount[s] = (segmentsCount[s] ?? 0) + 1; }
    return {from, to, cur, prev, points, top, status, week, cats: rank(cats).slice(0, 6), cities: rank(cities).slice(0, 5), feed: feed.slice(0, 7), fresh, buyers: buyersNow.size, segmentsCount, gateways: gates};
  }, [data, people, days, asOf]);

  const totals = summary?.totals ?? [];
  const total: SummaryRows["totals"][number] | undefined = totals?.find(t => t.currency === "IRT") ?? totals?.[0];
  const gateways = (summary?.gateways as (SummaryRows["totals"][number] & {gateway: string})[] | undefined ?? []).filter(g => g.currency === total?.currency);
  const events = demo ? sample : behavior ?? [];
  const maxSession = Math.max(1, ...events.map(e => e.sessions));
  const delta = (a: number, b: number) => b > 0 ? Math.round(100 * (a - b) / b) : a > 0 ? 100 : 0;

  const kpis = model ? [
    {hide: undefined as boolean | undefined, title: "فروش پرداخت‌شده", value: compact.format(model.cur.gross), note: money.format(model.cur.gross) + " تومان", change: delta(model.cur.gross, model.prev.gross)},
    {title: "سفارش‌ها", value: nf.format(model.cur.orders), note: nf.format(model.cur.paid) + " سفارش پرداخت‌شده", change: delta(model.cur.orders, model.prev.orders)},
    {title: "مشتریان خریدار", value: nf.format(model.cur.buyers), note: nf.format(model.fresh) + " خریدار تازه", change: delta(model.cur.buyers, model.prev.buyers)},
    {title: "نرخ پرداخت موفق", value: nf.format(model.cur.orders ? Math.round(100 * model.cur.paid / model.cur.orders) : 0) + "٪", note: "بازپرداخت " + compact.format(model.cur.refunds) + " تومان", change: model.prev.orders ? Math.round(100 * model.cur.paid / Math.max(1, model.cur.orders)) - Math.round(100 * model.prev.paid / model.prev.orders) : 0, points: true},
  ] : total ? [
    {title: "فروش پرداخت‌شده (۳۰ روز)", value: compact.format(Number(total.gross)), note: "تومان", change: 0, hide: true},
    {title: "سفارش‌ها", value: nf.format(total.orders), note: nf.format(total.paid) + " سفارش پرداخت‌شده", change: 0, hide: true},
    {title: "نرخ پرداخت موفق", value: nf.format(total.orders ? Math.round(100 * total.paid / total.orders) : 0) + "٪", note: "در ۳۰ روز گذشته", change: 0, hide: true},
    {title: "بازپرداخت", value: compact.format(Number(total.refunds)), note: "تومان", change: 0, hide: true},
  ] : [];

  return <div className="overview">
    <div className="ov-head">
      <div><h1>نمای کلی</h1><p className="muted">{model ? `${dayLabel(model.from)} تا ${dayLabel(model.to)}` : "خلاصهٔ ۳۰ روز گذشته"} · فروش، مشتریان و وضعیت فروشگاه</p></div>
      {model && <div className="chips" role="group" aria-label="بازهٔ زمانی">{[[7, "۷ روز"], [30, "۳۰ روز"], [90, "۹۰ روز"], [0, "کل تاریخچه"]].map(([v, t]) =>
        <button key={v} className="chip" aria-pressed={days === v} onClick={() => setDays(Number(v))}>{t}</button>)}</div>}
    </div>

    <div className="ov-grid">
      <div className="ov-main">
        <div className="kpis">{kpis.map((k, i) => <article className="kpi" key={k.title} style={{"--hue": palette[i]} as React.CSSProperties}>
          <div className="kpi-top"><h3>{k.title}</h3><span className="kpi-icon" aria-hidden="true">{["↗", "▤", "☻", "◎"][i]}</span></div>
          <strong>{k.value}</strong>
          <div className="kpi-foot"><small>{k.note}</small>
            {!k.hide && <span className={"delta " + (k.change >= 0 ? "up" : "down")} title="نسبت به بازهٔ قبل">{k.change >= 0 ? "↑" : "↓"} {nf.format(Math.abs(k.change))}٪</span>}</div>
        </article>)}</div>

        {kpis.length === 0 && <p className="empty" role="status">در حال دریافت آمار…</p>}

        {model ? <>
          <div className="ov-row wide">
            <article className="card span2">
              <div className="card-heading"><div><h3>روند فروش</h3><small className="muted">خط: فروش پرداخت‌شده · ستون: تعداد سفارش</small></div></div>
              {model.cur.orders ? <TrendChart series={model.points} format={n => compact.format(n)}/> : <p className="empty">در این بازه سفارشی ثبت نشده است.</p>}
            </article>
            <article className="card">
              <h3>روش‌های پرداخت</h3>
              {model.top.length ? <Donut slices={model.top} center={nf.format(model.cur.paid)} caption="سفارش پرداخت‌شده"/> : <p className="empty">داده‌ای نیست.</p>}
            </article>
          </div>

          <div className="ov-row wide rev">
            <article className="card">
              <div className="card-heading"><h3>فروش به تفکیک دسته</h3><small className="muted">تومان</small></div>
              {model.cats.length ? <Columns items={toBars(model.cats)} format={n => compact.format(n)}/> : <p className="empty">داده‌ای نیست.</p>}
            </article>
            <article className="card wide2">
              <div className="card-heading"><h3>وضعیت سفارش‌ها</h3><small className="muted">در بازهٔ انتخابی</small></div>
              <div className="tiles">{tiles.map(([id, label, color]) => <div className="tile" key={id} style={{"background": color} as React.CSSProperties}>
                <span className="tile-icon" aria-hidden="true">{id === "completed" ? "✓" : id === "failed" ? "!" : id === "cancelled" ? "✕" : "◷"}</span>
                <span>{label}</span><b>{nf.format(model.status[id])}</b></div>)}</div>
              <div className="week"><h3>سفارش‌های پرداخت‌شده در روزهای هفته</h3>
                <div className="week-bars">{weekdays.map(([d, label]) => <div key={d}><i style={{height: 8 + 70 * (model.week.get(d) ?? 0) / Math.max(1, ...model.week.values())}}/><small>{nf.format(model.week.get(d) ?? 0)}</small><span title={label}>{shortWeek[d]}</span></div>)}</div>
              </div>
            </article>
          </div>

          <div className="ov-row wide">
            <article className="card"><h3>شهرهای خریداران</h3><small className="muted">سفارش پرداخت‌شده</small><small className="muted">سفارش پرداخت‌شده</small><HBars items={toBars(model.cities)}/></article>
            <article className="card span2"><h3>قیف رفتار خرید</h3><small className="muted">نشست‌های یکتا در هر مرحله</small>
              <Behavior events={events} demo={demo && !behavior?.length} toggle={() => setDemo(!demo)}/></article>
          </div>
        </> : <>
          <div className="ov-row"><article className="card"><h3>سهم روش‌های پرداخت</h3><small className="muted">سفارش‌ها در ۳۰ روز گذشته</small>
            <HBars items={gateways.map(g => ({label: g.gateway, value: g.orders}))}/></article>
            <article className="card"><h3>وضعیت سفارش‌ها</h3><div className="tiles">{[["تکمیل یا پرداخت‌شده", total?.paid ?? 0, "var(--berry-ink)", "✓"], ["در حال پردازش", "processing", "#2a6fb0", "◷"], ["ناموفق", total?.failed ?? 0, "#d98a2b", "!"], ["لغوشده", total?.cancelled ?? 0, "#c9503f", "✕"]].map(([l, v, c, i]) => <div className="tile" key={l as string} style={{"background": c as string} as React.CSSProperties}><span className="tile-icon" aria-hidden="true">{i}</span><span>{l}</span><b>{typeof v === "number" ? nf.format(v) : "—"}</b></div>)}</div></article></div>
          <article className="card"><h3>قیف رفتار خرید</h3><small className="muted">نشست‌های یکتا در هر مرحله</small>
            <Behavior events={events} demo={demo && !behavior?.length} toggle={() => setDemo(!demo)}/></article>
        </>}
      </div>

      <aside className="ov-rail">
        <article className="card">
          <div className="card-heading"><h3>وضعیت همگام‌سازی</h3></div>
          <ul className="feed sync">{jobs.map(j => <li key={j.name}>
            <i className={"dot " + (j.error ? "bad" : j.running ? "busy" : j.enabled ? "ok" : "off")}/>
            <span>{{orders: "سفارش‌ها", customers: "مشتری‌ها", catalog: "محصولات", weekly: "گزارش هفتگی", monthly: "گزارش ماهانه"}[j.name] ?? j.name}</span>
            <small>{j.error ? "خطا" : j.enabled ? "فعال" : "متوقف"}</small></li>)}</ul>
          <button className="text-btn" onClick={() => open("settings")}>تنظیمات زمان‌بندی ←</button>
        </article>
        {model && <article className="card">
          <div className="card-heading"><h3>پروفایل خریداران</h3><small className="muted">{nf.format(model.buyers)} خریدار</small></div>
          <ul className="feed">{(["loyal", "new", "repeat", "risk", "churned"] as const).map(s => <li key={s}>
            <span>{segments[s]}</span><b>{nf.format(model.segmentsCount[s] ?? 0)}</b></li>)}</ul>
        </article>}
        {model && <article className="card">
          <div className="card-heading"><h3>آخرین سفارش‌ها</h3><small className="muted">به‌روزترین‌ها</small></div>
          {model.feed.length ? <ul className="feed activity">{model.feed.map(o => <li key={o.id} className={"st-" + o.status}>
            <span className="avatar small" aria-hidden="true">{o.name.trim().slice(0, 1) || "؟"}</span>
            <div><b>{o.name || "بدون نام"}</b><small>{statuses[o.status] ?? o.status} · {nf.format(o.count)} قلم</small></div>
            <span className="amount">{compact.format(o.gross)}</span></li>)}</ul> : <p className="empty">سفارشی نیست.</p>}
        </article>}
        <article className="card">
          <div className="card-heading"><h3>داده‌های پنل</h3></div>
          <ul className="feed counts">
            <li><span>لیدهای درخواستی</span><b>{nf.format(leads)}</b></li>
            <li><span>گزارش‌های ذخیره‌شده</span><b>{nf.format(reports)}</b></li>
            <li><span>فایل‌های سئو</span><b>{nf.format(seo)}</b></li>
            <li><span>رویدادهای رفتار خرید</span><b>{nf.format((behavior ?? []).reduce((s, e) => s + e.events, 0))}</b></li>
          </ul>
        </article>
      </aside>
    </div>
  </div>;
}

function Behavior({events, demo, toggle}: {events: {kind: string; events: number; sessions: number}[]; demo: boolean; toggle: () => void}) {
  const max = Math.max(1, ...events.map(e => e.sessions));
  if (!events.length) return <div className="empty inline"><p>هنوز رویدادی از فروشگاه دریافت نشده است.</p>
    <button className="secondary" onClick={toggle}>نمایش دادهٔ نمونه</button></div>;
  return <>
    {demo && <p className="notice">دادهٔ نمایشی نمونه است، نه دادهٔ واقعی فروشگاه. <button className="text-btn" onClick={toggle}>پنهان کن</button></p>}
    <ol className="funnel">{steps.map(([id, label]) => { const e = events.find(x => x.kind === id); return <li key={id}>
      <div className="funnel-bar" style={{width: 100 * (e?.sessions ?? 0) / max + "%"}}/>
      <span>{label}</span><b>{nf.format(e?.sessions ?? 0)}</b><small>{nf.format(e?.events ?? 0)} رویداد</small></li>; })}</ol>
  </>;
}
