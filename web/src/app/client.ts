export const nf = new Intl.NumberFormat("fa-IR");
export const money = new Intl.NumberFormat("fa-IR", {maximumFractionDigits: 0});
export const compact = new Intl.NumberFormat("fa-IR", {notation: "compact", maximumFractionDigits: 1});
export const statuses: Record<string, string> = {
  completed: "تکمیل‌شده", processing: "در حال پردازش", pending: "در انتظار پرداخت", "on-hold": "در انتظار بررسی",
  failed: "ناموفق", cancelled: "لغوشده", refunded: "بازپرداخت‌شده",
};
export const units: Record<string, string> = {IRT: "تومان", IRR: "ریال", IRHT: "هزار تومان"};

const dateTime = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tehran"});
const calendar = new Intl.DateTimeFormat("fa-IR", {year: "numeric", month: "short", day: "numeric", timeZone: "UTC"});

export function stamp(value: string | null | undefined) {
  return value ? dateTime.format(new Date(value)) : "—";
}
export function dayLabel(day: string) {
  return calendar.format(new Date(day + "T12:00:00Z"));
}
export function unit(code: string) {
  return units[code] ?? code;
}
export function offset(day: string, days: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000);
}
export function fullName(first?: string | null, last?: string | null) {
  return [first?.trim(), last?.trim()].filter(Boolean).join(" ");
}
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letter = (part: string) => (/[a-z]/i.test(part[0]) ? part[0].toUpperCase() : part[0]) ?? "";
  return parts.length ? letter(parts[0]) + (parts.length > 1 ? letter(parts[parts.length - 1]) : "") : "؟";
}

export async function api<T>(path: string, method = "GET", data?: object): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: {"Content-Type": "application/json", "X-Kestrel-CRM": "1"},
    body: data ? JSON.stringify(data) : undefined,
    cache: "no-store",
  });
  const result = await res.json().catch(() => null);
  if (!res.ok) throw new Error(result?.error ?? "اتصال به سرور پنل برقرار نشد");
  return result as T;
}

export function download(name: string, rows: (string | number)[][]) {
  const quote = (v: string | number) => `"${String(v).replace(/"/g, "\"\"")}"`;
  const body = "﻿" + rows.map(r => r.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([body], {type: "text/csv;charset=utf-8"}));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toBars(pairs: [string, number][]) {
  return pairs.map(([label, value]) => ({label, value}));
}

// The business name is edited in the admin panel and used inside message templates.
let business = "";
export function setBusiness(name: string) { business = name; }
export function businessName() { return business; }
