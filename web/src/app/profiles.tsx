"use client";

import {useMemo, useState} from "react";
import {HBars} from "./charts";
import {compact, dayLabel, download, initials, money, nf, statuses, toBars, unit} from "./client";
import {analyze, buildProfiles, rank, segments, type PeopleData, type Profile, type Segment} from "./customer-model";
import {defaultTemplate, LeadMessaging, type Audience, type Messaging} from "./messaging";

const order: Segment[] = ["loyal", "new", "repeat", "risk", "one-time", "churned", "unpaid"];

function toneClass(status: string) {
  return ["completed", "processing"].includes(status) ? "ok" : status === "failed" ? "bad" : status === "cancelled" ? "off" : "wait";
}

function ProfileView({profile: p, asOf, date, messaging, refreshMessaging, compose}: {profile: Profile; asOf: string; date: string; messaging: Messaging | null; refreshMessaging: () => void; compose: (a: Audience, code: string) => void}) {
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const a = useMemo(() => analyze(p, asOf), [p, asOf]);
  const cats = rank(p.categories), sizes = rank(p.sizes), colors = rank(p.colors), gates = rank(p.gateways);
  const scoreTone = a.score >= 60 ? "high" : a.score >= 30 ? "mid" : "low";
  const copy = async () => { try { await navigator.clipboard.writeText(p.phone); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {} };
  const exportOrders = () => download(`lead-${p.phone || p.key.replace(/\D/g, "")}.csv`, [
    ["شناسه سفارش", "تاریخ", "وضعیت", "روش پرداخت", "مبلغ (تومان)", "قلم", "کد تخفیف"],
    ...[...p.orders].reverse().map(o => [o.id, o.day, statuses[o.status] ?? o.status, o.gateway, o.gross, o.items.length, o.coupons]),
  ]);
  return <div className="profile">
    <article className="card identity">
      <span className="avatar" aria-hidden="true">{initials(p.name)}</span>
      <div className="identity-main">
        <h2>{p.name || "مشتری بدون نام"}</h2>
        <dl className="identity-facts">
          <div><dt>نام</dt><dd dir="auto">{p.first || "—"}</dd></div>
          <div><dt>نام خانوادگی</dt><dd dir="auto">{p.last || "—"}</dd></div>
          {p.city && <div><dt>شهر</dt><dd>{p.city}</dd></div>}
          <div><dt>اولین سفارش</dt><dd>{dayLabel(p.firstDay)}</dd></div>
          <div><dt>آخرین سفارش</dt><dd>{dayLabel(p.lastDay)}</dd></div>
        </dl>
      </div>
      <div className="identity-side">
        <span className={"badge seg-" + a.segment}>{segments[a.segment]}</span>
        <button className="phone" dir="ltr" onClick={copy} title="کپی شماره">{p.phone || "بدون شماره"}{copied && <small> کپی شد</small>}</button>
        <button className="secondary" onClick={exportOrders}>خروجی CSV تاریخچه</button>
      </div>
    </article>

    <div className="head-actions">
      <button onClick={() => compose({label: "پیام به " + (p.name || "مشتری"), people: [p]}, defaultTemplate(messaging?.templates ?? [], a.segment).code ?? "")}>ارسال پیام به این مشتری</button>
      {a.actions[0] && <small className="muted">پیشنهاد: {a.actions[0]}</small>}
    </div>
    {messaging && <LeadMessaging profile={p} data={messaging} refresh={refreshMessaging}/>}

    <div className="kpis profile-kpis">
      {[["خرید موفق", nf.format(p.paid.length), "سفارش"], ["مجموع خرید", compactMoney(p.spent), "تومان"],
        ["میانگین هر خرید", compactMoney(a.aov), "تومان"], ["روز تا آخرین خرید", a.recency < 0 ? "—" : nf.format(a.recency), "روز پیش"]]
        .map(([t, v, n], i) => <article className="kpi" key={t as string} style={{"--hue": ["var(--berry-ink)", "#7a4fd0", "#d98a2b", "#1d8f83"][i]} as React.CSSProperties}>
          <h3>{t}</h3><strong>{v}</strong><small>{n}</small></article>)}
    </div>

    <div className="ov-row wide">
      <article className="card ai">
        <div className="card-heading"><h3>تحلیل رفتار خرید</h3><small className="tag">تحلیل خودکار بر پایهٔ سفارش‌های ثبت‌شده</small></div>
        <div className="ai-top">
          <div className={"ring " + scoreTone} role="img" aria-label={`امتیاز ارزش ${a.score} از ۱۰۰`}
            style={{background: `conic-gradient(var(--ring) ${a.score}%, var(--track) 0)`}}><span><b>{nf.format(a.score)}</b><small>از ۱۰۰</small></span></div>
          <div>
            <h4>ارزش و پایداری مشتری</h4>
            <Meter label="تازگی خرید" value={Math.max(0, 1 - Math.max(0, a.recency) / 240)}/>
            <Meter label="تکرار خرید" value={Math.min(1, p.paid.length / 4)}/>
            <Meter label="مبلغ خرید" value={Math.min(1, p.spent / 6_000_000)}/>
          </div>
        </div>
        <ul className="insights">{a.insights.map(i => <li key={i.text} className={i.tone}><i aria-hidden="true">{i.tone === "good" ? "✓" : i.tone === "warn" ? "!" : "i"}</i><span>{i.text}</span></li>)}</ul>
        <h4>پیشنهاد اقدام</h4>
        <ol className="actions-list">{a.actions.map(text => <li key={text}>{text}</li>)}</ol>
      </article>

      <article className="card">
        <h3>علاقه‌مندی‌ها</h3><small className="muted">دسته‌های خریداری‌شده · تعداد</small>
        {cats.length ? <HBars items={toBars(cats.slice(0, 6))} format={n => nf.format(n) + " عدد"}/> : <p className="empty">اقلام این سفارش‌ها دسته‌بندی ندارند.</p>}
        <div className="pairs">
          {sizes.length > 0 && <div><h4>سایز</h4><div className="pairs-list">{sizes.slice(0, 4).map(([s, n]) => <span className="chip" key={s} dir="auto">{s} · {nf.format(n)}</span>)}</div></div>}
          {colors.length > 0 && <div><h4>رنگ</h4><div className="pairs-list">{colors.slice(0, 4).map(([s, n]) => <span className="chip" key={s}>{s} · {nf.format(n)}</span>)}</div></div>}
          <div><h4>روش پرداخت</h4><div className="pairs-list">{gates.slice(0, 3).map(([s, n]) => <span className="chip" key={s}>{s} · {nf.format(n)}</span>)}</div></div>
        </div>
        {a.nextWindow && <p className="notice">بر اساس فاصلهٔ بین خریدها، خرید بعدی حدود {dayLabel(a.nextWindow)} انتظار می‌رود.</p>}
      </article>
    </div>

    <article className="card">
      <div className="card-heading"><h3>تاریخچهٔ خرید</h3><small className="muted">{nf.format(p.orders.length)} سفارش</small></div>
      {p.products.length > 0 && <>
        <h4>پرتکرارترین اقلام</h4>
        <ul className="goods">{[...p.products].sort((x, y) => y.qty - x.qty).slice(0, 4).map(g => <li key={g.name}>
          {g.image ? <img src={g.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => (e.currentTarget.style.display = "none")}/> : <span className="thumb" aria-hidden="true">🛍</span>}
          <span>{g.name}</span><b>×{nf.format(g.qty)}</b></li>)}</ul>
      </>}
      <div className="table-wrap"><table>
        <thead><tr><th>سفارش</th><th>تاریخ</th><th>روش پرداخت</th><th>وضعیت</th><th>قلم</th><th>مبلغ</th><th/></tr></thead>
        <tbody>{[...p.orders].reverse().map(o => <OrderRows key={o.id} order={o} open={open === o.id} toggle={() => setOpen(open === o.id ? null : o.id)}/>)}</tbody>
      </table></div>
    </article>
    <small className="muted">تحلیل‌ها از قواعد ثابت روی داده‌های فروشگاه ساخته می‌شوند؛ داده‌های پنل: {date}</small>
  </div>;
}

function compactMoney(v: number) {
  return v >= 10_000_000 ? compact.format(v) : money.format(v);
}

function Meter({label, value}: {label: string; value: number}) {
  return <div className="meter-row"><span>{label}</span><div className="track"><i style={{width: Math.round(100 * Math.max(0, Math.min(1, value))) + "%"}}/></div></div>;
}

function OrderRows({order: o, open, toggle}: {order: Profile["orders"][number]; open: boolean; toggle: () => void}) {
  return <>
    <tr onClick={toggle} className={"expandable " + (o.items.length ? "" : "static")}>
      <td dir="ltr">{nf.format(o.id)}</td><td>{dayLabel(o.day)}</td><td>{o.gateway}</td>
      <td><span className={"status " + toneClass(o.status)}>{statuses[o.status] ?? o.status}</span></td>
      <td>{nf.format(o.items.length)}</td>
      <td><b>{money.format(Number(o.gross))}</b> <small>{unit(o.currency)}</small>{o.coupons > 0 && <small className="chip">کد تخفیف</small>}</td>
      <td>{o.items.length > 0 && <button className="text-btn" aria-expanded={open} aria-label={open ? "بستن اقلام" : "نمایش اقلام"}>{open ? "▲" : "▼"}</button>}</td>
    </tr>
    {open && <tr className="items-row"><td colSpan={7}><ul className="goods">
      {o.items.map((item, i) => <li key={i}>
        {item.image ? <img src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => (e.currentTarget.style.display = "none")}/> : <span className="thumb" aria-hidden="true">🛍</span>}
        <span dir="auto">{item.name}</span>
        {[item.color, item.size].filter(Boolean).length > 0 && <small dir="auto">{[item.color, item.size].filter(Boolean).join(" · ")}</small>}
        <b>{nf.format(item.qty)} عدد</b><span>{money.format(Number(item.total))}</span></li>)}</ul></td></tr>}
  </>;
}

export function Profiles({data, focus, messaging, refreshMessaging, compose}: {data: PeopleData; focus: string | null; messaging: Messaging | null; refreshMessaging: () => void; compose: (a: Audience, code?: string) => void}) {
  const profiles = useMemo(() => buildProfiles(data), [data]);
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState<Segment | "all">("all");
  const [selected, setSelected] = useState<string | null>(focus);
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus && focus) { setSeenFocus(focus); setSelected(focus); }
  const [limit, setLimit] = useState(30);
  const analysis = useMemo(() => new Map(profiles.map(p => [p.key, analyze(p, data.asOf)])), [profiles, data.asOf]);
  const list = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("fa");
    return profiles.filter(p => (segment === "all" || analysis.get(p.key)?.segment === segment) && (!q || `${p.name} ${p.phone} ${p.city}`.toLocaleLowerCase("fa").includes(q)))
      .sort((a, b) => b.spent - a.spent || b.paid.length - a.paid.length);
  }, [profiles, query, segment, analysis]);
  const current = profiles.find(p => p.key === selected) ?? list[0];
  const exportList = () => download("leads.csv", [
    ["نام", "نام خانوادگی", "موبایل", "شهر", "دسته", "خرید موفق", "مجموع خرید (تومان)", "آخرین خرید"],
    ...list.map(p => [p.first, p.last, p.phone, p.city, segments[analysis.get(p.key)!.segment], p.paid.length, p.spent, p.lastPaidDay]),
  ]);
  return <div className="profiles">
    <div className="ov-head"><div><h1>لیدهای خریدار</h1>
      <p className="muted">هر کسی که سفارش ثبت کرده، یک پروفایل با تاریخچه، علاقه‌مندی‌ها و تحلیل رفتار دارد.</p></div>
      <div className="head-actions"><small className="muted">{nf.format(list.length)} از {nf.format(profiles.length)} لید</small><button className="secondary" onClick={exportList}>خروجی CSV فهرست</button>
      <button disabled={!list.length || !messaging} onClick={() => compose({label: segment === "all" ? "همهٔ لیدها" : segments[segment], people: list}, segment === "all" ? undefined : defaultTemplate(messaging?.templates ?? [], segment).code ?? undefined)}>ارسال پیام به این دسته ({nf.format(list.length)} نفر)</button></div></div>
    <div className="profile-layout">
      <aside className="lead-list card">
        <label>جست‌وجوی نام یا شماره<input type="search" value={query} placeholder="مثلاً ۰۹۱۲ یا رضایی" onChange={e => { setQuery(e.target.value); }}/></label>
        <div className="chips scroll" role="group" aria-label="دستهٔ لید">
          {[["all", "همه"], ...order.map(s => [s, segments[s]] as [string, string])].map(([v, t]) =>
            <button key={v} className="chip" aria-pressed={segment === v} onClick={() => { setSegment(v as Segment | "all"); setLimit(30); }}>{t}</button>)}
        </div>
        <ul>{list.slice(0, limit).map(p => { const a = analysis.get(p.key)!; return <li key={p.key}>
          <button className="lead" aria-current={current?.key === p.key ? "true" : undefined} onClick={() => setSelected(p.key)}>
            <span className="avatar small" aria-hidden="true">{initials(p.name)}</span>
            <span className="lead-main"><b>{p.name || "بدون نام"}</b><small dir="auto">{p.phone} {p.city && "· " + p.city}</small></span>
            <span className="lead-side"><b>{compactMoney(p.spent)}</b><i className={"seg-dot " + a.segment}/></span></button></li>; })}
          {!list.length && <li><p className="empty">لیدی با این شرایط پیدا نشد.</p></li>}
        </ul>
        {list.length > limit && <button className="secondary more" onClick={() => setLimit(limit + 30)}>نمایش بیشتر ({nf.format(list.length - limit)} باقی‌مانده)</button>}
      </aside>
      {current ? <ProfileView key={current.key} profile={current} asOf={data.asOf} date={dayLabel(data.asOf)} messaging={messaging} refreshMessaging={refreshMessaging} compose={compose}/> : <p className="empty">لیدی انتخاب نشده است.</p>}
    </div>
  </div>;
}

