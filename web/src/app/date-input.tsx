"use client";

import {useEffect, useState} from "react";

const persian = new Intl.DateTimeFormat("en-US-u-ca-persian", {timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit"});

const latin = (value: string) => value.replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632));

/** Gregorian yyyy-mm-dd → Solar (Shamsi) yyyy-mm-dd, using the browser's Persian calendar. */
export function toJalali(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const parts = persian.formatToParts(new Date(day + "T12:00:00Z"));
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Solar yyyy-mm-dd (any of - / . as separator) → Gregorian yyyy-mm-dd, or null when invalid. */
export function fromJalali(text: string): string | null {
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(latin(text).trim());
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Nowruz of this Solar year falls within a few days of 20 March; locate it, then count days from it.
  let nowruz = Date.UTC(year + 621, 2, 20);
  for (let i = 0; i < 6 && toJalali(iso(nowruz)) !== `${m[1]}-01-01`; i++) nowruz += 86400000;
  if (toJalali(iso(nowruz)) !== `${m[1]}-01-01`) return null;
  const daysBefore = month <= 7 ? (month - 1) * 31 : 186 + (month - 7) * 30;
  const target = nowruz + (daysBefore + day - 1) * 86400000;
  return toJalali(iso(target)) === `${m[1]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` ? iso(target) : null;
}

function iso(ms: number) {
  return new Date(ms + 12 * 3600000).toISOString().slice(0, 10);
}

const solarMonths = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const plain = new Intl.NumberFormat("fa-IR", {useGrouping: false});
const weekDays = ["ش", "ی", "د", "س", "چ", "پ", "ج"];

/** A Solar month grid; the week starts on Saturday as in Iran. */
const today = new Date().toISOString().slice(0, 10);

function SolarCalendar({value, onPick}: {value: string; onPick: (day: string) => void}) {
  const shown = value ? toJalali(value) : toJalali(today);
  const [year, month] = shown.split("-").map(Number);
  const [view, setView] = useState({year, month});
  const current = view.year === year && view.month === month ? view : {year, month};
  const days: (number | null)[] = [];
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthStart = fromJalali(`${current.year}-${pad(current.month)}-01`);
  const weekday = monthStart ? (new Date(monthStart + "T12:00:00Z").getUTCDay() + 1) % 7 : 0;
  const length = fromJalali(`${current.year}-${pad(current.month)}-31`) ? 31 : fromJalali(`${current.year}-${pad(current.month)}-30`) ? 30 : 29;
  for (let i = 0; i < weekday; i++) days.push(null);
  for (let d = 1; d <= length; d++) days.push(d);
  const shift = (delta: number) => {
    let y = current.year, m = current.month + delta;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setView({year: y, month: m});
  };
  const selected = toJalali(value);
  return <div className="solar-pop" role="dialog" aria-label="تقویم شمسی">
    <div className="solar-head">
      <button type="button" aria-label="ماه بعد" onClick={() => shift(1)}>›</button>
      <b>{solarMonths[current.month - 1]} {plain.format(current.year)}</b>
      <button type="button" aria-label="ماه قبل" onClick={() => shift(-1)}>‹</button>
    </div>
    <div className="solar-grid">
      {weekDays.map(d => <small key={d}>{d}</small>)}
      {days.map((d, i) => d === null ? <span key={"e" + i}/> : <button type="button" key={d}
        className={selected === `${current.year}-${pad(current.month)}-${pad(d)}` ? "today" : ""}
        onClick={() => onPick(fromJalali(`${current.year}-${pad(current.month)}-${pad(d)}`) ?? "")}>{plain.format(d)}</button>)}
    </div>
  </div>;
}

/** One date with two pickers that stay in sync: a Solar calendar and the Gregorian calendar. */
export function DateInput({label, value, onChange, min, max}: {
  label: string; value: string; onChange: (day: string) => void; min?: string; max?: string;
}) {
  const [text, setText] = useState(() => (value ? toJalali(value).replace(/-/g, "/") : ""));
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setText(value ? toJalali(value).replace(/-/g, "/") : "");
  }
  const [open, setOpen] = useState(false);
  const typed = fromJalali(text);
  const invalid = !!text && !typed;
  return <div className="date-field">
    <span className="date-label">{label}</span>
    <span className="dual-date">
      <span className="solar-field">
        <input dir="ltr" inputMode="numeric" placeholder={max ? toJalali(max).replace(/-/g, "/") : "1405/09/01"} aria-label={`${label} (شمسی)`}
          className={invalid ? "invalid" : ""} value={text} onFocus={() => setOpen(true)}
          onChange={e => { const next = e.target.value; const parsed = fromJalali(next); setText(next); if (parsed) onChange(parsed); }}/>
        <button type="button" className="cal-btn" aria-label={`تقویم شمسی ${label}`} aria-expanded={open} onClick={() => setOpen(!open)}>▦</button>
        {open && <>
          <span className="pop-backdrop" onClick={() => setOpen(false)}/>
          <SolarCalendar value={value} onPick={day => { if (day) onChange(day); setOpen(false); }}/>
        </>}
      </span>
      <input dir="ltr" type="date" aria-label={`${label} (میلادی)`} value={value} min={min} max={max} onChange={e => onChange(e.target.value)}/>
    </span>
    <span className="date-hints">{invalid ? <small className="invalid-hint">تاریخ را مثل 1405/09/01 وارد کن</small> : <><small>شمسی</small><small>میلادی</small></>}</span>
  </div>;
}
