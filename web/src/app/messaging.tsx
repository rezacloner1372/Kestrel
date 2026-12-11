"use client";

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {api, businessName, download, nf, stamp} from "./client";
import {rank, type Profile, type Segment} from "./customer-model";

export type Template = {id: number; code: string | null; title: string; body: string};
export type Pattern = {id: number; title: string; text: string; vars: string[]};
export type Settings = {
  sms: {username: string; sender: string; mode: "simple" | "pattern"; patterns: Pattern[] | null; has_password: boolean};
  bale: {username: string; has_token: boolean; business: boolean; has_safir: boolean; safir_bot_id: string; safir_templates: SafirTemplate[] | null}; eita: {username: string; has_token: boolean};
  test: {phone: string; bale_chat: string; eita_chat: string}; env_key: boolean;
  credit: number | null; credit_error?: string;
};
export type Messaging = {
  channels: Record<string, {configured: boolean; hint: string; subscribed: number; opted_out: number}>;
  templates: Template[]; contacts: Contact[]; weekly_cap: number; test_target: boolean;
  mode: "simple" | "pattern"; patterns: Pattern[] | null; delivered: number;
  bale_routes: string[] | null; safir_templates: SafirTemplate[] | null;
  campaigns: {id: number; channel: string; label: string; recipients: number; created_by: string; created_at: string; sent: number; delivered?: number; failed: number; waiting: number}[];
  history: {id: number; campaign: number | null; channel: string; person: string; label: string; status: string; error: string; delivery: string; pattern: number; created_by: string; created_at: string; sent_at: string | null}[];
};
export type Audience = {label: string; people: Profile[]};

export const channelNames: Record<string, string> = {sms: "پیامک (ملی پیامک)", bale: "بله", eita: "ایتا"};
export const variables: [string, string][] = [["{name}", "نام مشتری"], ["{category}", "دستهٔ محبوب"], ["{orders}", "تعداد خرید موفق"], ["{city}", "شهر"], ["{brand}", "نام کسب‌وکار"]];

export function renderTemplate(body: string, p: Profile) {
  const map: Record<string, string> = {"{name}": p.first || p.name || "مشتری", "{category}": rank(p.categories)[0]?.[0] ?? "فروشگاه", "{orders}": nf.format(p.paid.length), "{city}": p.city || "شهر", "{brand}": businessName()};
  return body.replace(/\{name\}|\{category\}|\{orders\}|\{city\}|\{brand\}/g, v => map[v] ?? v);
}

/** The template that fits a lead's situation; the admin can always pick another. */
export function defaultTemplate(templates: Template[], segment: Segment) {
  const code: Record<Segment, string> = {loyal: "loyal", new: "second-buy", repeat: "second-buy", risk: "win-back", "one-time": "win-back", churned: "win-back", unpaid: "failed"};
  return templates.find(t => t.code === code[segment]) ?? templates[0];
}

type SafirTemplate = {id: string; title: string; fields: string[]};
type Contact = {person: string; channel: string; address?: string; opted_out: boolean; blocked?: boolean};
type Button = {text: string; url: string};

function reachable(p: Profile, channel: string, route: string, contacts: Map<string, Contact>) {
  const c = contacts.get(p.key + ":" + channel);
  if (c?.opted_out || c?.blocked) return false;
  if (channel === "sms" || route === "safir") return /^09\d{9}$/.test(p.phone);
  return !!c?.address;
}

const boldRule = /(\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^)\s]+\))/g;
/** Bale formats messages with its own Markdown: single asterisks, single underscores, and [text](url). */
function renderRich(text: string) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^)\s]+\))/g);
  return parts.map((part, i) => {
    const m = /^(\*|_)(.+)\1$/.exec(part) || /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (!m) return part;
    if (m[1] === "*") return <strong key={i}>{m[2]}</strong>;
    if (m[1] === "_") return <em key={i}>{m[2]}</em>;
    return <a key={i} href={m[2]} target="_blank" rel="noreferrer">{m[1]}</a>;
  });
}
/** SMS has no formatting, so Bale-style markup is reduced to plain words. */
function toPlain(text: string) {
  return text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)").replace(/(^|[\s،؛:!؟»«])\*([^*\n]+)\*(?=$|[\s،؛:!؟.«»])/g, "$1$2").replace(/(^|[\s،؛:!؟»«])_([^_\n]+)_(?=$|[\s،؛:!؟.«»])/g, "$1$2");
}

export function Composer({audience, data, defaultCode, onDone, onClose}: {
  audience: Audience; data: Messaging; defaultCode?: string; onDone: () => void; onClose: () => void;
}) {
  const contacts = useMemo(() => new Map(data.contacts.map(c => [c.person + ":" + c.channel, c])), [data.contacts]);
  const [channel, setChannel] = useState("sms");
  const routes: string[] = channel === "bale" ? data.bale_routes ?? [] : [""];
  const [routeValue, setRoute] = useState("");
  const route = channel === "bale" ? routeValue || routes[0] : "";
  const [templateId, setTemplateId] = useState<number | "">(data.templates.find(t => t.code === defaultCode)?.id ?? "");
  const [body, setBody] = useState(() => data.templates.find(t => t.code === defaultCode)?.body ?? "");
  const [patternId, setPatternId] = useState<number | "">(data.patterns?.[0]?.id ?? "");
  const [image, setImage] = useState(""), [buttons, setButtons] = useState<Button[]>([]), [buttonText, setButtonText] = useState(""), [buttonUrl, setButtonUrl] = useState("");
  const [secure, setSecure] = useState(false);
  const [safirId, setSafirId] = useState("");
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({});
  const textArea = useRef<HTMLTextAreaElement>(null);
  const [label, setLabel] = useState(audience.label);
  const [review, setReview] = useState<Record<string, number> | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const first = audience.people[0];
  const state = data.channels[channel];
  const patternMode = channel === "sms" && data.mode === "pattern";
  const pattern = patternMode ? data.patterns?.find(p => p.id === patternId) : undefined;
  const safir = route === "safir" && safirId ? (data.safir_templates ?? []).find(t => t.id === safirId) : undefined;
  const rich = channel !== "sms";
  const joined = audience.people.filter(p => reachable(p, channel, route, contacts)).length;
  const maxLength = channel === "sms" ? 620 : 4096;
  const smsPages = channel === "sms" && !pattern ? Math.ceil((toPlain(body).length + 6) / 70) : 0;

  function pickChannel(id: string) { setChannel(id); setRoute(""); setSafirId(""); setReview(null); }
  function pickTemplate(id: number | "") {
    setTemplateId(id);
    setBody(data.templates.find(t => t.id === id)?.body ?? "");
    setReview(null);
  }
  /** Wrap the selected text in a Bale-style marker. */
  function wrap(before: string, after: string) {
    const el = textArea.current;
    if (!el) return;
    const {selectionStart: s, selectionEnd: e} = el;
    const selected = body.slice(s, e) || "متن";
    const next = body.slice(0, s) + before + selected + after + body.slice(e);
    setBody(next); setReview(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + before.length, s + before.length + selected.length); });
  }
  const addLink = () => wrap("[", "](https://)");
  const fieldValues = (p: Profile) => Object.fromEntries((safir?.fields ?? []).map(f => [f, (fieldMap[f] ?? "").startsWith("var:") ? renderTemplate("{" + fieldMap[f].slice(4) + "}", p) : (fieldMap[f] ?? "").slice(5)]));
  const values = (p: Profile) => (pattern?.vars ?? []).map(v => v.startsWith("var:") ? renderTemplate("{" + v.slice(4) + "}", p) : v.slice(5));
  const textFor = (p: Profile) => channel === "sms" ? toPlain(renderTemplate(body, p)) : renderTemplate(body, p);
  const previewOf = (p: Profile) => pattern ? pattern.vars.reduce((text, v, i) => text.replaceAll("{" + i + "}", values(p)[i]), pattern.text) : textFor(p);
  async function submit(confirm: boolean) {
    setBusy(true); setMessage("");
    try {
      const result = await api<Record<string, number>>("messaging/send", "POST", {channel, label, confirm, route, pattern: pattern?.id ?? 0,
        extra: {image, buttons, secure: route === "safir" && secure, template: safir?.id ?? ""},
        recipients: audience.people.map(p => ({person: p.key, text: textFor(p), vars: values(p), fields: fieldValues(p)}))});
      if (!confirm) { setReview(result); return; }
      onDone(); onClose();
      setMessage(`برای ${nf.format(result.accepted)} نفر در صف ارسال قرار گرفت`);
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  const fieldsReady = !safir || safir.fields.every(f => fieldMap[f]);
  const ready = (patternMode ? !!pattern : route === "safir" && (data.safir_templates ?? []).length > 0 ? !!safir && fieldsReady : body.trim()) && state?.configured && audience.people.length > 0 && (channel !== "bale" || routes.length > 0);
  const routeNames: Record<string, string> = {bot: "ربات بله (فقط مشتریانی که ربات را شروع کرده‌اند)", safir: "سفیر — با شماره موبایل، بدون نیاز به عضویت مشتری"};

  return <div className="modal" role="dialog" aria-modal="true" aria-label="ارسال پیام" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="modal-card">
      <div className="card-heading"><div><h3>ارسال پیام</h3><small className="muted">{audience.label} · {nf.format(audience.people.length)} گیرنده</small></div>
        <button className="nav-exit" aria-label="بستن" onClick={onClose}>✕</button></div>
      {message && <p className="alert" role="alert">{message}</p>}
      <div className="composer-grid">
        <div className="composer-form">
          <label>کانال ارسال<select value={channel} onChange={e => pickChannel(e.target.value)}>
            {Object.entries(channelNames).map(([id, title]) => <option key={id} value={id}>{title}{data.channels[id]?.configured ? "" : " (تنظیم‌نشده)"}</option>)}</select>
          </label>
          {channel === "bale" && <label>روش ارسال در بله<select value={route} onChange={e => { setRoute(e.target.value); setSafirId(""); setReview(null); }}>
            {!routes.length && <option value="">بله تنظیم نشده است</option>}
            {routes.map(r => <option key={r} value={r}>{routeNames[r]}</option>)}</select></label>}
          {!state?.configured || (channel === "bale" && !routes.length) ? <p className="notice">این کانال هنوز تنظیم نشده است. از تب «پیام‌رسانی» تنظیمش کن.</p>
            : <p className="muted">{state.hint} · {nf.format(joined)} از {nf.format(audience.people.length)} نفر در این روش در دسترس‌اند
              {route === "bot" && <> · بقیه باید با «لینک عضویت» ربات را شروع کنند</>}</p>}
          {patternMode ? <>
          <p className="notice">ارسال با الگوی تأییدشده در ملی پیامک («{pattern ? pattern.title : "الگو انتخاب نشده"}»). متن الگو ثابت است و فقط مقدار متغیرها برای هر مشتری عوض می‌شود.</p>
          <label>الگوی پیامک<select value={patternId} onChange={e => { setPatternId(e.target.value ? Number(e.target.value) : ""); setReview(null); }}>
            {!data.patterns?.length && <option value="">الگویی ثبت نشده است — از تب «پیام‌رسانی» ثبت کن</option>}
            {(data.patterns ?? []).map(p => <option key={p.id} value={p.id}>{p.title} · کد {p.id}</option>)}</select>
          </label>
          <p className="muted">{pattern ? pattern.text : "از تب «پیام‌رسانی» یک الگو ثبت کن و منتظر تأیید ملی پیامک بمان."}</p>
          </> : route === "safir" && (data.safir_templates ?? []).length > 0 ? <>
          <p className="notice">قالب سفیر متنی است که در پنل کسب‌وکار بله ساخته و تأیید شده است.</p>
          <label>قالب سفیر<select value={safirId} onChange={e => { setSafirId(e.target.value); setFieldMap({}); setReview(null); }}>
            <option value="">متن دلخواه (بدون قالب)</option>
            {(data.safir_templates ?? []).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
          </label>
          {safir && safir.fields.map(f => <label key={f}>مقدار «{f}»<select value={fieldMap[f] ?? ""} onChange={e => { setFieldMap(m => ({...m, [f]: e.target.value})); setReview(null); }}>
            <option value="">انتخاب کن</option>{varOptions.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>)}
          </> : <>
          <label>قالب پیام<select value={templateId} onChange={e => pickTemplate(e.target.value ? Number(e.target.value) : "")}>
            <option value="">بدون قالب (متن دلخواه)</option>
            {data.templates.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
          </label>
          <label>متن پیام<textarea ref={textArea} rows={5} maxLength={maxLength} value={body} onChange={e => { setBody(e.target.value); setReview(null); }}/>
            <small className="muted">{nf.format(channel === "sms" ? toPlain(body).length : body.length)} نویسه از {nf.format(maxLength)}{smsPages ? ` · حدود ${nf.format(smsPages)} پیامک` : ""}{channel === "sms" ? " · «لغو۱۱» به‌طور خودکار اضافه می‌شود" : ""}</small></label>
          <div className="pairs-list">
            {variables.map(([v, t]) => <button type="button" key={v} className="chip" title={t} onClick={() => setBody(b => b + v)}>{v}</button>)}
            {rich && <>
              <button type="button" className="chip" title="برجسته" onClick={() => wrap(" *", "* ")}>برجسته</button>
              <button type="button" className="chip" title="کج" onClick={() => wrap(" _", "_ ")}>کج</button>
              <button type="button" className="chip" title="لینک" onClick={addLink}>لینک</button>
            </>}
          </div>
          </>}
          {rich && <>
            <label>نشانی تصویر (اختیاری)<input dir="ltr" type="url" placeholder="https://…" maxLength={500} value={image} onChange={e => { setImage(e.target.value); setReview(null); }}/></label>
            {buttons.map((b, i) => <div className="pairs-list" key={i}><span className="chip">🔗 {b.text}</span><button type="button" className="text-btn" onClick={() => setButtons(buttons.filter((_, j) => j !== i))}>حذف دکمه</button></div>)}
            {buttons.length < 3 && <div className="button-row">
              <input placeholder="عنوان دکمه" maxLength={40} value={buttonText} onChange={e => setButtonText(e.target.value)}/>
              <input dir="ltr" placeholder="https://…" value={buttonUrl} onChange={e => setButtonUrl(e.target.value)}/>
              <button type="button" className="secondary" disabled={!buttonText || !/^https?:\/\//.test(buttonUrl)} onClick={() => { setButtons([...buttons, {text: buttonText, url: buttonUrl}]); setButtonText(""); setButtonUrl(""); setReview(null); }}>افزودن دکمه</button>
            </div>}
            {route === "bot" && <small className="muted">دکمهٔ «لغو دریافت پیام» به‌طور خودکار زیر هر پیام ربات می‌آید.</small>}
            {route === "safir" && <label className="check"><input type="checkbox" checked={secure} onChange={e => { setSecure(e.target.checked); setReview(null); }}/> پیام رمزدار (گیرنده باید رمز را وارد کند)</label>}
          </>}
          <label>برچسب این ارسال (برای تاریخچه)<input value={label} maxLength={100} onChange={e => setLabel(e.target.value)}/></label>
        </div>
        <aside className="composer-preview">
          <h4>پیش‌نمایش</h4>
          {first ? <div className="bubble">
            <small>{[first.first, first.last].join(" ") || "مشتری"} · {first.phone}</small>
            {image && /^(https?:\/\/)/.test(image) && <img src={image} alt="" style={{maxHeight: 110, borderRadius: 10}} onError={e => (e.currentTarget.style.display = "none")}/>}
            <p style={{whiteSpace: "pre-wrap"}}>{pattern || safir ? previewOf(first) : rich ? renderRich(renderTemplate(body, first)) || "متن پیام اینجا دیده می‌شود." : renderTemplate(body, first) || "متن پیام اینجا دیده می‌شود."}{channel === "sms" && body && !body.includes("لغو۱۱") ? "\nلغو۱۱" : ""}</p>
            {!!buttons.length && <div className="pairs-list">{buttons.map(b => <span className="chip key" key={b.url}>{b.text}</span>)}{route === "bot" && <span className="chip key">لغو دریافت پیام</span>}</div>}
          </div> : <p className="empty">گیرنده‌ای انتخاب نشده است.</p>}
          {safir && <small className="muted">متن قالب در پنل بله است و اینجا فقط مقدارها پر می‌شوند: {safir.fields.map(f => f + " = " + fieldValues(first)[f]).join(" · ")}</small>}
          {review && <dl className="details review">
            <div><dt>در صف قرار می‌گیرد</dt><dd>{nf.format(review.accepted ?? 0)} نفر</dd></div>
            <div><dt>انصراف داده‌اند</dt><dd>{nf.format(review.opted_out ?? 0)}</dd></div>
            <div><dt>در این روش نشانی ندارند</dt><dd>{nf.format(review.no_address ?? 0)}</dd></div>
            <div><dt>سقف هفتگی ({nf.format(data.weekly_cap)} پیام)</dt><dd>{nf.format(review.over_cap ?? 0)}</dd></div>
          </dl>}
        </aside>
      </div>
      <div className="composer-actions">
        {!review ? <button disabled={!ready || busy} onClick={() => submit(false)}>بررسی گیرنده‌ها</button> : <>
          <label className="check"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)}/> می‌دانم این پیام برای {nf.format(review.accepted ?? 0)} نفر ارسال می‌شود</label>
          <button className="secondary" disabled={busy} onClick={() => setReview(null)}>ویرایش</button>
          <button disabled={!agreed || busy || !review.accepted} onClick={() => submit(true)}>تأیید و ارسال</button>
        </>}
      </div>
    </div>
  </div>;
}

export function LeadMessaging({profile, data, refresh}: {profile: Profile; data: Messaging; refresh: () => void}) {
  const [link, setLink] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  async function toggle(channel: string, optedOut: boolean) {
    try { await api("messaging/contact", "PUT", {person: profile.key, channel, opted_out: optedOut}); refresh(); }
    catch (e) { setNotice((e as Error).message); }
  }
  async function joinLink(channel: string) {
    try {
      const r = await api<{url: string}>(`messaging/link?person=${encodeURIComponent(profile.key)}&channel=${channel}`);
      await navigator.clipboard.writeText(r.url); setLink(s => ({...s, [channel]: r.url}));
      setNotice("لینک عضویت در «" + channelNames[channel] + "» کپی شد. وقتی مشتری آن را باز کند و Start را بزند، می‌توانی برایش پیام بفرستی.");
    } catch (e) { setNotice((e as Error).message); }
  }
  return <article className="card">
    <div className="card-heading"><h3>دریافت پیام در کانال‌ها</h3><small className="muted">حداکثر {nf.format(data.weekly_cap)} پیام در هفته برای هر مشتری</small></div>
    <div className="tiles channel-tiles">{(["sms", "bale", "eita"] as const).map(c => {
      const contact = data.contacts.find(x => x.person === profile.key && x.channel === c);
      const state = data.channels[c];
      const status = contact?.opted_out ? "انصراف داده" : c === "sms" ? (/^09\d{9}$/.test(profile.phone) ? "با شماره " + profile.phone : "بدون شماره") : contact?.address ? "عضو شده" : "عضو نشده";
      return <div className={"channel-tile " + (contact?.opted_out ? "out" : "")} key={c}>
        <b>{channelNames[c]}</b><small>{status}</small>
        <div className="channel-actions">
          {(c === "bale" || c === "eita") && !contact?.opted_out && state?.configured && <button className="text-btn" onClick={() => joinLink(c)}>لینک عضویت</button>}
          <button className="text-btn" disabled={!state?.configured} onClick={() => toggle(c, !contact?.opted_out)}>{contact?.opted_out ? "رفع انصراف" : "قطع پیام"}</button>
        </div></div>; })}</div>
    {notice && <p className="notice" role="status">{notice}</p>}
  </article>;
}

export function MessagingTab({data, refresh, open}: {data: Messaging; refresh: () => void; open: (audience: Audience, code?: string) => void}) {
  const [title, setTitle] = useState(""), [body, setBody] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true);
    try { await api("messaging/templates", "POST", {title, body}); setTitle(""); setBody(""); setMessage("قالب ذخیره شد"); refresh(); }
    catch (err) { setMessage((err as Error).message); } finally { setBusy(false); }
  }
  async function remove(id: number) {
    if (!confirm("این قالب حذف شود؟")) return;
    try { await api(`messaging/templates/${id}`, "DELETE"); refresh(); } catch (err) { setMessage((err as Error).message); }
  }
  async function test(channel: string) {
    setBusy(true); setMessage("");
    try { const r = await api<{reference: string}>("messaging/test", "POST", {channel}); setMessage("پیام آزمایشی ارسال شد" + (r.reference && r.reference !== "ok" ? " · شناسه " + r.reference : "")); refresh(); }
    catch (err) { setMessage((err as Error).message); } finally { setBusy(false); }
  }
  return <div className="messaging">
    <SettingsPanel data={data} refresh={refresh}/>
    {message && <p className="notice" role="status">{message}</p>}
    <div className="tiles channel-tiles">{(["sms", "bale", "eita"] as const).map(c => { const s = data.channels[c]; return <div className="channel-tile" key={c}>
      <b>{channelNames[c]}</b><small>{s.configured ? s.hint : "تنظیم‌نشده"}</small>
      {c !== "sms" && <small>عضو: {nf.format(s.subscribed)} · انصراف: {nf.format(s.opted_out)}</small>}
      {s.configured && <button className="secondary" disabled={busy || !data.test_target} onClick={() => test(c)}>پیام آزمایشی</button>}
      {s.configured && !data.test_target && <small>برای پیام آزمایشی، گیرندهٔ آزمایشی را در تنظیمات سرور ثبت کن.</small>}
    </div>; })}</div>

    <div className="ov-row wide">
      <article className="card">
        <div className="card-heading"><h3>قالب‌های پیام</h3><small className="muted">متغیرها: {variables.map(([v]) => v).join(" ")}</small></div>
        <ul className="template-list">{data.templates.map(t => <li key={t.id}>
          <div><b>{t.title}</b>{t.code && <small className="chip">پیش‌فرض</small>}<p>{t.body}</p></div>
          {!t.code && <button className="text-btn" onClick={() => remove(t.id)}>حذف</button>}</li>)}</ul>
      </article>
      <form className="card" onSubmit={add}>
        <h3>قالب جدید</h3>
        <div className="controls">
          <label>عنوان<input required maxLength={60} value={title} onChange={e => setTitle(e.target.value)}/></label>
          <label>متن<textarea required rows={4} maxLength={620} value={body} onChange={e => setBody(e.target.value)}/></label>
          <div className="pairs-list">{variables.map(([v]) => <button type="button" key={v} className="chip" onClick={() => setBody(b => b + v)}>{v}</button>)}</div>
          <button disabled={busy}>ذخیرهٔ قالب</button>
        </div>
      </form>
    </div>
    <article className="card">
      <div className="card-heading"><h3>ارسال‌های اخیر</h3><button className="secondary" onClick={() => download("messages.csv", [["برچسب","کانال","وضعیت","گیرنده","زمان","خطا"],
        ...data.history.map(h => [h.label, channelNames[h.channel] ?? h.channel, h.status, h.delivery, h.person, h.created_at, h.error])])}>خروجی CSV</button></div>
      {data.campaigns.length ? <div className="table-wrap"><table>
        <thead><tr><th>برچسب</th><th>کانال</th><th>گیرنده</th><th>ارسال‌شده</th><th>رسیده</th><th>در صف</th><th>ناموفق</th><th>زمان</th><th>فرستنده</th></tr></thead>
        <tbody>{data.campaigns.map(c => <tr key={c.id}><td>{c.label || "—"}</td><td>{channelNames[c.channel]}</td><td>{nf.format(c.recipients)}</td>
          <td><span className="status ok">{nf.format(c.sent)}</span></td><td>{nf.format(c.delivered ?? 0)}</td><td>{nf.format(c.waiting)}</td><td>{nf.format(c.failed)}</td><td>{stamp(c.created_at)}</td><td>{c.created_by}</td></tr>)}</tbody>
      </table></div> : <p className="empty">هنوز پیامی ارسال نشده است.</p>}
      {!!data.history.filter(h => h.status === "failed").length && <details className="history"><summary>پیام‌های ناموفق</summary>
        <ul>{data.history.filter(h => h.status === "failed").slice(0, 10).map(h => <li key={h.id}>{h.label || h.person} · {h.error}</li>)}</ul></details>}
    </article>
    <details className="history"><summary>۵۰ پیام آخر با وضعیت تحویل</summary>
      <div className="table-wrap"><table><thead><tr><th>برچسب</th><th>گیرنده</th><th>وضعیت</th><th>تحویل</th><th>زمان</th></tr></thead><tbody>
        {data.history.map(h => <tr key={h.id}><td>{h.label || "—"}</td><td dir="ltr">{h.person}</td><td>{h.status}</td><td>{h.delivery || "—"}</td><td>{stamp(h.created_at)}</td></tr>)}</tbody></table></div></details>
    <small className="muted">پیام‌ها بین ساعت ۸ تا ۲۲ به وقت تهران و حداکثر {nf.format(data.weekly_cap)} پیام در هفته برای هر مشتری ارسال می‌شوند. مشتریانی که انصراف داده‌اند کنار گذاشته می‌شوند.</small>
  </div>;
}


const varOptions: [string, string][] = [["var:name", "نام مشتری"], ["var:category", "دستهٔ محبوب"], ["var:orders", "تعداد خرید موفق"], ["var:city", "شهر"]];

/** Provider settings, credit, delivery status and Melli Payamak patterns. */
export function SettingsPanel({data, refresh}: {data: Messaging; refresh: () => void}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [forms, setForms] = useState<Record<string, Record<string, string | boolean>>>({});
  const [patternTitle, setPatternTitle] = useState(""), [patternText, setPatternText] = useState(""), [patternVars, setPatternVars] = useState<string[]>([]);
  const load = useCallback(() => api<Settings>("messaging/settings").then(setSettings).catch(e => setMessage((e as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  const fs = (channel: string, field: string) => { const v = forms[channel]?.[field]; return typeof v === "string" ? v : ""; };
  const set = (channel: string, field: string, value: string | boolean) => setForms(prev => ({...prev, [channel]: {...prev[channel], [field]: value}}));
  async function save(channel: string) {
    if (!settings) return;
    setBusy(true); setMessage("");
    const shown: Record<string, Record<string, string>> = {
      sms: {username: settings.sms.username, sender: settings.sms.sender, mode: settings.sms.mode},
      bale: {bot: settings.bale.username}, eita: {bot: settings.eita.username},
      test: {phone: settings.test.phone, bale_chat: settings.test.bale_chat, eita_chat: settings.test.eita_chat},
    };
    const payload: Record<string, unknown> = {...shown[channel], ...forms[channel]};
    if (channel === "bale") {
      payload.safir_templates = payload.safir_templates ? JSON.parse(String(payload.safir_templates)) : settings.bale.safir_templates ?? [];
      delete payload.safir_key_placeholder; delete payload.st_id; delete payload.st_title; delete payload.st_fields;
    }
    try { await api(`messaging/settings/${channel}`, "PUT", payload); setForms(prev => ({...prev, [channel]: {}})); setMessage("تنظیمات ذخیره شد"); await load(); refresh(); }
    catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  async function run(path: string, ok: string, body?: object) {
    setBusy(true); setMessage("");
    try { const r = await api<Record<string, number>>(path, "POST", body); setMessage(ok + (r.checked !== undefined ? " · " + nf.format(r.checked) + " پیام بررسی شد" : "")); await load(); refresh(); }
    catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  async function removePattern(id: number) {
    if (!confirm("این الگو از فهرست پنل حذف شود؟ (در ملی پیامک باقی می‌ماند)")) return;
    try { await api(`messaging/patterns/${id}`, "DELETE"); await load(); refresh(); } catch (e) { setMessage((e as Error).message); }
  }
  const places = [...patternText.matchAll(/\{(\d+)\}/g)].map(m => Number(m[1]));
  async function addPattern(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await run("messaging/patterns", "الگو در ملی پیامک ثبت شد و منتظر تأیید است", {title: patternTitle, text: patternText, vars: places.map(i => patternVars[i] ?? "")});
    setPatternTitle(""); setPatternText(""); setPatternVars([]);
  }
  if (!settings) return <p className="empty">{message || "در حال بارگذاری تنظیمات…"}</p>;
  const secretNote = <small className="muted">کلیدها رمزنگاری‌شده در پایگاه ذخیره می‌شوند{settings.env_key ? "." : "؛ برای کلید اختصاصی CRM_SETTINGS_KEY را در محیط تنظیم کن."}</small>;
  return <div className="settings-panel">
    {message && <p className="notice" role="status">{message}</p>}
    <div className="tiles channel-tiles settings-tiles">
      <form className="channel-tile" onSubmit={e => { e.preventDefault(); save("sms"); }}>
        <b>ملی پیامک</b>
        <label>نام کاربری<input dir="ltr" autoComplete="off" value={fs("sms", "username") || settings.sms.username} onChange={e => set("sms", "username", e.target.value)}/></label>
        <label>رمز عبور<input dir="ltr" type="password" autoComplete="new-password" placeholder={settings.sms.has_password ? "ثبت شده (خالی = بدون تغییر)" : ""} value={fs("sms", "password")} onChange={e => set("sms", "password", e.target.value)}/></label>
        <label>شمارهٔ فرستنده<input dir="ltr" value={fs("sms", "sender") || settings.sms.sender} onChange={e => set("sms", "sender", e.target.value)}/></label>
        <label>روش ارسال<select value={fs("sms", "mode") || settings.sms.mode} onChange={e => set("sms", "mode", e.target.value)}>
          <option value="simple">ساده (خط تبلیغاتی، با «لغو۱۱»)</option><option value="pattern">پترن (متن تأییدشده، برای پیام خدماتی)</option></select></label>
        {secretNote}
        <div className="channel-actions">
          <button disabled={busy}>ذخیره</button>
          <button type="button" className="secondary" disabled={busy || !data.channels.sms.configured} onClick={() => run("messaging/delivery", "وضعیت تحویل به‌روزرسانی شد")}>وضعیت تحویل</button>
        </div>
        <div className="credit">
          <small>اعتبار پیامکی</small>
          {settings.credit !== null ? <b>{nf.format(Math.round(settings.credit * 10) / 10)} پیامک</b> : <b className="muted">—</b>}
          <button type="button" className="text-btn" onClick={() => void load()}>به‌روزرسانی</button>
        </div>
        {settings.credit_error && <small className="muted">{settings.credit_error}</small>}
      </form>
      <form className="channel-tile" onSubmit={e => { e.preventDefault(); save("bale"); }}>
        <b>بله</b>
        <label>توکن ربات<input dir="ltr" autoComplete="off" placeholder={settings.bale.has_token ? "ثبت شده (خالی = بدون تغییر)" : ""} value={fs("bale", "token")} onChange={e => set("bale", "token", e.target.value)}/></label>
        <label>نام کاربری ربات (بدون @)<input dir="ltr" value={fs("bale", "bot") || settings.bale.username} onChange={e => set("bale", "bot", e.target.value)}/></label>
        <label className="check"><input type="checkbox" checked={forms.bale?.business !== undefined ? !!forms.bale.business : settings.bale.business} onChange={e => set("bale", "business", e.target.checked)}/> API کسب‌وکار برای ربات (سقف ارسال بالاتر؛ نیاز به شارژ حساب کسب‌وکار در بله دارد)</label>
        <details className="safir"><summary>سفیر (ارسال انبوه با شماره موبایل)</summary>
          <p className="muted">سفیر پیام را با شمارهٔ موبایل مشتری می‌فرستد؛ مشتری لازم نیست ربات را شروع کرده باشد. کلید دسترسی و شناسهٔ عددی بازو را از پنل کسب‌وکار بله بگیر.</p>
          <label>کلید دسترسی سفیر (api-access-key)<input dir="ltr" autoComplete="off" placeholder={settings.bale.has_safir ? "ثبت شده (خالی = بدون تغییر)" : ""} value={fs("bale", "safir_key")} onChange={e => set("bale", "safir_key", e.target.value)}/></label>
          <label>شناسهٔ عددی بازو (bot_id)<input dir="ltr" inputMode="numeric" placeholder={settings.bale.safir_bot_id ?? ""} value={fs("bale", "safir_bot_id")} onChange={e => set("bale", "safir_bot_id", e.target.value)}/></label>
          <h4>قالب‌های تأییدشدهٔ سفیر</h4>
          <ul className="template-list">{(settings.bale.safir_templates ?? []).map(t => <li key={t.id}><div><b>{t.title}</b><small className="chip">{t.id}</small><p>فیلدها: {t.fields.join("، ")}</p></div>
            <button type="button" className="text-btn" onClick={() => set("bale", "safir_templates", JSON.stringify((settings.bale.safir_templates ?? []).filter(x => x.id !== t.id)))}>حذف</button></li>)}</ul>
          <div className="button-row">
            <input placeholder="شناسهٔ قالب" value={fs("bale", "st_id")} onChange={e => set("bale", "st_id", e.target.value)}/>
            <input placeholder="عنوان" value={fs("bale", "st_title")} onChange={e => set("bale", "st_title", e.target.value)}/>
            <input placeholder="نام فیلدها با ،" value={fs("bale", "st_fields")} onChange={e => set("bale", "st_fields", e.target.value)}/>
            <button type="button" className="secondary" disabled={!fs("bale", "st_id") || !fs("bale", "st_title")} onClick={() => {
              const t = {id: fs("bale", "st_id").trim(), title: fs("bale", "st_title").trim(), fields: fs("bale", "st_fields").split(/[،,]/).map(f => f.trim()).filter(Boolean)};
              set("bale", "safir_templates", JSON.stringify([...(settings.bale.safir_templates ?? []).filter(x => x.id !== t.id), t]));
              set("bale", "st_id", ""); set("bale", "st_title", ""); set("bale", "st_fields", "");
            }}>افزودن قالب</button>
          </div>
          {fs("bale", "safir_templates") && <small className="muted">فهرست قالب‌ها با «ذخیره» ثبت می‌شود.</small>}
        </details>
        {secretNote}
        <button disabled={busy}>ذخیره</button>
      </form>
      <form className="channel-tile" onSubmit={e => { e.preventDefault(); save("eita"); }}>
        <b>ایتا</b>
        <label>توکن ربات<input dir="ltr" autoComplete="off" placeholder={settings.eita.has_token ? "ثبت شده (خالی = بدون تغییر)" : ""} value={fs("eita", "token")} onChange={e => set("eita", "token", e.target.value)}/></label>
        <label>نام کاربری ربات (بدون @)<input dir="ltr" value={fs("eita", "bot") || settings.eita.username} onChange={e => set("eita", "bot", e.target.value)}/></label>
        {secretNote}
        <button disabled={busy}>ذخیره</button>
      </form>
      <form className="channel-tile" onSubmit={e => { e.preventDefault(); save("test"); }}>
        <b>گیرندهٔ پیام آزمایشی</b>
        <label>موبایل<input dir="ltr" type="tel" value={fs("test", "phone") || settings.test.phone} onChange={e => set("test", "phone", e.target.value)}/></label>
        <label>شناسهٔ گفتگوی شما در بله<input dir="ltr" value={fs("test", "bale_chat") || settings.test.bale_chat} onChange={e => set("test", "bale_chat", e.target.value)}/></label>
        <label>شناسهٔ گفتگوی شما در ایتا<input dir="ltr" value={fs("test", "eita_chat") || settings.test.eita_chat} onChange={e => set("test", "eita_chat", e.target.value)}/></label>
        <button disabled={busy}>ذخیره</button>
      </form>
    </div>

    <article className="card">
      <div className="card-heading"><h3>الگوهای پیامک (پترن)</h3><small className="muted">متن با {`{0} {1} …`} نوشته می‌شود و بعد از تأیید کارشناسان ملی پیامک قابل ارسال است</small></div>
      <ul className="template-list">{(settings.sms.patterns ?? []).map(p => <li key={p.id}>
        <div><b>{p.title}</b><small className="chip">کد {p.id}</small><p>{p.text}</p>
          <small className="muted">متغیرها: {p.vars.map((v, i) => `{${i}}: ` + (v.startsWith("var:") ? varOptions.find(o => o[0] === v)?.[1] : v.slice(5))).join(" · ")}</small></div>
        <button type="button" className="text-btn" onClick={() => removePattern(p.id)}>حذف از فهرست</button></li>)}</ul>
      <form className="controls pattern-form" onSubmit={addPattern}>
        <h4>ثبت الگوی جدید در ملی پیامک</h4>
        <label>عنوان<input required maxLength={60} value={patternTitle} onChange={e => setPatternTitle(e.target.value)}/></label>
        <label>متن الگو<textarea required rows={3} value={patternText} onChange={e => setPatternText(e.target.value)} placeholder="سلام {0} عزیز، سفارش شما ثبت شد"/></label>
        {places.length > 0 && <div className="pairs-list">{places.map(i => <label key={i}>مقدار {"{" + i + "}"}<select value={patternVars[i] ?? ""} onChange={e => setPatternVars(v => ({...v, [i]: e.target.value}))}>
          <option value="">انتخاب کن</option>{varOptions.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>)}</div>}
        <p className="muted">ثبت الگو در پنل ملی پیامک انجام می‌شود و باید توسط کارشناسان تأیید شود؛ تا آن زمان ارسال با آن خطا می‌دهد.</p>
        <button disabled={busy || !data.channels.sms.configured || places.some(i => !patternVars[i])}>ثبت در ملی پیامک</button>
      </form>
    </article>
  </div>;
}
