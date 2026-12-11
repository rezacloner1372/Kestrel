"use client";

import {useState} from "react";
import {api} from "./client";
import {BrandContext, businessName, PRODUCT, themeStyle, type Brand} from "./brand";

const presets = ["#b8336a", "#8d2452", "#7a4fd0", "#2f6fb5", "#1d8f83", "#d98a2b", "#c9503f", "#243b5e"];

/** Business name, logo mark and colours; shown in the panel and used in messages. */
export function CustomizationTab({brand, saved}: {brand: Brand; saved: (b: Brand) => void}) {
  const [form, setForm] = useState<Brand>(brand);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Brand>(key: K, value: Brand[K]) => setForm(f => ({...f, [key]: value}));
  async function save() {
    setBusy(true); setMessage("");
    try { await api("settings/brand", "PUT", form); saved(form); setMessage("ذخیره شد"); }
    catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="customization">
    {message && <p className="notice" role="status">{message}</p>}
    <div className="ov-row wide">
      <form className="card" onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="card-heading"><h3>نام و نشان</h3><small className="muted">در عنوان پنل و متن پیام‌ها به‌کار می‌رود</small></div>
        <div className="controls">
          <label>نام کسب‌وکار<input required maxLength={40} value={form.name} onChange={e => set("name", e.target.value)} placeholder="مثلاً فروشگاه-sample"/></label>
          <label>توضیح کوتاه (اختیاری)<input maxLength={80} value={form.tagline} onChange={e => set("tagline", e.target.value)} placeholder="مثلاً فروشگاه آنلاین پوشاک"/></label>
          <label>حرف یا نشان کنار نام (تا ۳ نویسه)<input maxLength={3} value={form.mark} onChange={e => set("mark", e.target.value)} placeholder={PRODUCT[0]}/></label>
          <label>رنگ اصلی<input type="color" value={form.color} onChange={e => set("color", e.target.value)}/></label>
          <label>رنگ تأکیدی (نمودارها)<input type="color" value={form.accent} onChange={e => set("accent", e.target.value)}/></label>
        </div>
        <div className="pairs-list" style={{marginTop: 10}}>{presets.map(c => <button type="button" key={c} className="swatch" style={{background: c}} aria-label={`رنگ ${c}`} onClick={() => set("color", c)}/>)}</div>
      </form>
      <aside className="card" style={themeStyle(form)}>
        <h3>پیش‌نمایش</h3>
        <BrandContext.Provider value={form}>
          <div style={{display: "grid", gap: 14, justifyItems: "start", padding: "14px 0"}}>
            <div className="brand"><span className="brand-mark" aria-hidden="true">{form.mark || PRODUCT[0]}</span>
              <span className="brand-text"><strong><bdi>{PRODUCT}</bdi> <small className="brand-crm">CRM</small></strong><small className="brand-business">{form.name || "نام کسب‌وکار"}</small></span></div>
            <p style={{margin: 0}}>پیام نمونه: <span style={{color: "var(--berry-ink)", fontWeight: 600}}>{businessName(form)}</span> عزیز، خوش آمدی.</p>
            <button type="button" onClick={() => {}}>دکمهٔ نمونه</button>
          </div>
        </BrandContext.Provider>
      </aside>
    </div>
    <div className="head-actions"><button disabled={busy} onClick={save}>ذخیرهٔ تنظیمات ظاهر</button>
      <small className="muted">نام «{PRODUCT}» نام خود این نرم‌افزار است و در کد تعریف شده است؛ نام کسب‌وکار شما از همین‌جا تنظیم می‌شود.</small></div>
  </div>;
}
