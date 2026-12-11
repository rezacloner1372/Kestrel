"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import {PRODUCT, useBrand} from "./brand";

const paths = {
  summary: "M3 3h7v7H3z M14 3h7v5h-7z M3 14h7v7H3z M14 12h7v9h-7z",
  sales:"M3 20h18 M5 16v-5 M10 16V6 M15 16v-7 M20 16V3",
  brand:"M12 3a9 9 0 1 0 9 9 M12 3v3 M12 14l6-6 M3 12h3 M19 12h3 M12 21v-3",
  messaging:"M3 5h18v12H8l-5 4z M7 9h10 M7 13h6",
  profiles:"M15 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M5 21v-2a7 7 0 0 1 10-6 M17 16v6 M14 19h6",
  orders:"M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h6",
  customer:"M2 5h20v14H2z M6 10a2 2 0 1 1 4 0 2 2 0 1 1-4 0 M5 16q3-5 6 0 M14 10h5 M14 14h4",
  payments:"M3 5h18v14H3z M3 9h18 M6 15h4",
  buyers:"M3 20h18 M5 16v-5h4v5 M10 16V4h4v12 M15 16V8h4v8",
  loyal:"M12 20 4 12C-1 5 7 0 12 7c5-7 13-2 8 5z",
  intent:"m4 20 5-6 M8 4h12v12 M20 4 9 15",
  records: "M4 8h16l-2-5H6z M5 8v12h14V8 M9 20v-6h6v6",
  leads: "M4 5h16l-6 7v5l-4 3v-8z",
  seo: "M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M6 12l3-3 2 2 3-4",
  behavior: "M2 13h5l3-9 4 16 3-8h5",
  reports: "M5 3h10l4 4v14H5z M14 3v5h5 M8 16v-3 M12 16v-5 M16 16v-2",
  settings: "M3 7h6m4 0h8M3 17h11m4 0h3 M9 4v6h4V4z M14 14v6h4v-6z",
  users: "M15 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M4 21v-2a7.5 7.5 0 0 1 15 0v2",
  exit: "M10 4H4v16h6 M10 12h11m-4-4 4 4-4 4",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "m5 5 14 14 M19 5 5 19",
};
export type Tab = Exclude<keyof typeof paths, "exit" | "menu" | "close" | "close">;

export type NavItem = {id: Tab; title: string; admin?: boolean};
export const sections: {title: string; items: NavItem[]}[] = [
  {title: "داشبورد", items: [{id: "summary", title: "نمای کلی"}]},
  {title: "فروش", items: [
    {id: "sales", title: "تحلیل فروش"}, {id: "orders", title: "سفارش‌ها"}, {id: "payments", title: "روش‌های پرداخت"}]},
  {title: "مشتریان", items: [
    {id: "profiles", title: "لیدهای خریدار", admin: true}, {id: "buyers", title: "خریداران برتر", admin: true},
    {id: "loyal", title: "مشتریان وفادار", admin: true}, {id: "intent", title: "فرصت‌های خرید", admin: true},
    {id: "leads", title: "لیدهای درخواستی", admin: true}, {id: "messaging", title: "پیام‌رسانی", admin: true}]},
  {title: "فروشگاه", items: [
    {id: "records", title: "داده‌های فروشگاه", admin: true}, {id: "behavior", title: "رفتار خرید"}, {id: "seo", title: "سئو", admin: true}]},
  {title: "سیستم", items: [
    {id: "reports", title: "گزارش‌ها"}, {id: "brand", title: "نام و ظاهر", admin: true}, {id: "settings", title: "زمان‌بندی و اتصال"}, {id: "users", title: "کاربران", admin: true}]},
];

export function Icon({name}: {name: keyof typeof paths}) {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

export function Brand() {
  const brand = useBrand();
  return <div className="brand"><span className="brand-mark" aria-hidden="true">{brand.mark || PRODUCT[0]}</span>
    <span className="brand-text"><strong><bdi>{PRODUCT}</bdi> <small className="brand-crm">CRM</small></strong>
      {brand.name && <small className="brand-business">{brand.name}</small>}</span></div>;
}

export function Navigation({items, tab, choose, username, logout, search, role}: {
  items: {id: Tab; title: string; admin?: boolean}[]; tab: Tab; choose: (tab: Tab) => void;
  username: string; logout: () => void; search: (query: string) => void; role: string;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const desktop = window.matchMedia("(min-width:761px)");
    const closeOnDesktop = () => { if (desktop.matches && drawer.current?.open) drawer.current.close(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);
  const go = (id: Tab) => { choose(id); drawer.current?.close(); window.scrollTo(0, 0); };
  const groups = sections.map(group => ({...group, items: group.items.filter(item => items.some(i => i.id === item.id))})).filter(group => group.items.length);
  const list = (inDrawer?: boolean) => <nav aria-label={inDrawer ? "منوی پنل" : "منوی اصلی"} className={inDrawer ? "drawer-nav" : ""}>
    {groups.map(group => <div className="nav-group" key={group.title}>
      <small>{group.title}</small>
      {group.items.map(item => <button className="nav-item" key={item.id} aria-current={tab === item.id ? "page" : undefined} onClick={() => go(item.id)}>
        <Icon name={item.id}/><span>{item.title}</span></button>)}
    </div>)}
  </nav>;
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (query.trim()) { search(query.trim()); drawer.current?.close(); } };
  const account = <div className="account">
    <span className="avatar" aria-hidden="true">{username.slice(0, 2)}</span>
    <div><bdi>{username}</bdi><small>{role === "admin" ? "مدیر" : "مشاهده‌گر"}</small></div>
    <button className="nav-exit" onClick={logout}><Icon name="exit"/>خروج</button>
  </div>;
  return <>
    <aside className="sidebar"><Brand/>{list()}{account}</aside>
    <header className="mobile-head"><Brand/>
      <button ref={trigger} className="secondary icon-btn" aria-label="منو" onClick={() => drawer.current?.showModal()}><Icon name="menu"/></button>
    </header>
    <dialog className="drawer" ref={drawer} aria-label="منوی پنل" onClose={() => trigger.current?.focus()} onClick={event => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
      <div className="drawer-body">
        <div className="card-heading"><Brand/><button className="nav-exit" aria-label="بستن منو" onClick={() => drawer.current?.close()}><Icon name="close"/></button></div>
        <form className="topbar-search" onSubmit={submit}><Icon name="seo"/><input aria-label="جست‌وجو" placeholder="جست‌وجوی سفارش، مشتری یا محصول" value={query} onChange={e => setQuery(e.target.value)}/></form>
        {list(true)}{account}
      </div>
    </dialog>
    <div className="topbar">
      <form className="topbar-search" role="search" onSubmit={submit}><Icon name="seo"/>
        <input aria-label="جست‌وجو" placeholder="جست‌وجوی سفارش، مشتری یا محصول" value={query} onChange={e => setQuery(e.target.value)}/></form>
      {account}
    </div>
  </>;
}
