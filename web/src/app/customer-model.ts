import {daysBetween, offset} from "./client";

export type Item = {product: number; name: string; qty: number; total: string; image?: string; color?: string; size?: string};
export type PersonOrder = {
  id: number; person: string; first: string; last: string; phone?: string; city: string; day: string;
  currency: string; status: string; gateway: string; gross: string; paid: boolean; refund: string; coupons: number; items: Item[];
};
export type PeopleData = {asOf: string; snapshot: boolean; products: {id: number; name: string; categories: string[]}[]; rows: PersonOrder[]};

export type Segment = "loyal" | "new" | "repeat" | "risk" | "one-time" | "churned" | "unpaid";
export type Profile = {
  key: string; first: string; last: string; name: string; phone: string; city: string;
  orders: PersonOrder[]; paid: PersonOrder[]; spent: number; items: number; units: number;
  firstDay: string; lastDay: string; lastPaidDay: string; failed: number; cancelled: number; coupons: number;
  gateways: Record<string, number>; sizes: Record<string, number>; colors: Record<string, number>;
  categories: Record<string, number>; products: {name: string; image?: string; qty: number; total: number}[];
};
export type Analysis = {
  segment: Segment; score: number; aov: number; gap: number; recency: number; basket: number;
  failRate: number; topGateway: string; nextWindow: string; unitPrice: number;
  insights: {tone: "good" | "warn" | "info"; text: string}[]; actions: string[];
};

export const segments: Record<Segment, string> = {
  loyal: "مشتری وفادار", new: "مشتری جدید", repeat: "خریدار تکراری", risk: "در خطر ریزش",
  "one-time": "خریدار یک‌باره", churned: "رهاشده", unpaid: "بدون خرید موفق",
};

export function buildProfiles(data: PeopleData): Profile[] {
  const profiles = new Map<string, Profile>();
  for (const order of data.rows) {
    const p = profiles.get(order.person) ?? {
      key: order.person, first: "", last: "", name: "", phone: "", city: "", orders: [], paid: [], spent: 0,
      items: 0, units: 0, firstDay: order.day, lastDay: order.day, lastPaidDay: "", failed: 0, cancelled: 0, coupons: 0,
      gateways: {}, sizes: {}, colors: {}, categories: {}, products: [],
    } satisfies Profile as Profile;
    profiles.set(order.person, p);
    p.orders.push(order);
    if (order.first && !p.first) p.first = order.first;
    if (order.last && !p.last) p.last = order.last;
    p.phone ||= order.phone ?? "";
    p.city ||= order.city;
    if (order.day < p.firstDay) p.firstDay = order.day;
    if (order.day > p.lastDay) p.lastDay = order.day;
    if (order.status === "failed") p.failed++;
    if (order.status === "cancelled") p.cancelled++;
    p.coupons += order.coupons;
    if (!order.paid || order.currency !== "IRT") continue;
    p.paid.push(order);
    if (order.day > p.lastPaidDay) p.lastPaidDay = order.day;
    p.spent += Number(order.gross);
    p.gateways[order.gateway] = (p.gateways[order.gateway] ?? 0) + 1;
    for (const item of order.items) {
      p.items += 1; p.units += item.qty;
      if (item.size) p.sizes[item.size] = (p.sizes[item.size] ?? 0) + item.qty;
      if (item.color) p.colors[item.color] = (p.colors[item.color] ?? 0) + item.qty;
      const categories = data.products.find(x => x.id === item.product)?.categories.filter(Boolean) ?? [];
      if (categories.length) for (const c of categories) p.categories[c] = (p.categories[c] ?? 0) + item.qty;
      else p.categories["سایر"] = (p.categories["سایر"] ?? 0) + item.qty;
      const known = p.products.find(x => x.name === item.name);
      if (known) { known.qty += item.qty; known.total += Number(item.total); }
      else p.products.push({name: item.name, image: item.image, qty: item.qty, total: Number(item.total)});
    }
  }
  const list = [...profiles.values()];
  for (const p of list) {
    p.name = [p.first, p.last].filter(Boolean).join(" ");
    p.orders.sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
  }
  return list;
}

export const rank = (record: Record<string, number>) => Object.entries(record).sort((a, b) => b[1] - a[1]).map(([label, value]): [string, number] => [label, value]);

/** Rule-based reading of one buyer's orders. Every sentence is derived from stored orders only. */
export function analyze(p: Profile, asOf: string): Analysis {
  const paid = p.paid.length, spent = p.spent, attempts = p.orders.length;
  const aov = paid ? spent / paid : 0;
  const recency = p.lastPaidDay ? daysBetween(p.lastPaidDay, asOf) : null;
  const gaps: number[] = [];
  for (let i = 1; i < p.paid.length; i++) gaps.push(daysBetween(p.paid[i - 1].day, p.paid[i].day));
  const gap = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
  const failRate = attempts ? (p.failed + p.cancelled) / attempts : 0;
  const unitPrice = p.units ? spent / p.units : 0;
  const topGateway = p.paid.length ? rank(p.gateways)[0]?.[0] ?? "" : "";
  const instalments = Object.entries(p.gateways).filter(([g]) => g.includes("اقساطی")).reduce((s, [, n]) => s + n, 0);

  // Loyal buyers buy often or recently; the rest are sorted by how long ago they stopped.
  let segment: Segment = "unpaid";
  if (paid >= 3 || (paid >= 2 && recency !== null && recency <= 90)) segment = "loyal";
  else if (paid >= 2) segment = recency !== null && recency <= 150 ? "repeat" : recency !== null && recency <= 240 ? "risk" : "churned";
  else if (paid === 1 && recency !== null) segment = recency <= 45 ? "new" : recency <= 150 ? "one-time" : "churned";
  const r = recency ?? 400;
  const recencyScore = Math.max(0, 1 - r / 240), frequencyScore = Math.min(1, paid / 4), moneyScore = Math.min(1, spent / 6_000_000);
  const score = Math.round(100 * (0.3 * recencyScore + 0.3 * frequencyScore + 0.4 * moneyScore));
  const nextWindow = gap >= 7 && recency !== null ? offset(p.lastPaidDay, gap) : "";

  const insights: Analysis["insights"] = [];
  const actions: string[] = [];
  const n = (v: number) => Math.round(v).toLocaleString("fa-IR");
  if (!paid) {
    insights.push({tone: "warn", text: `${n(attempts)} سفارش ثبت کرده اما هیچ پرداخت موفقی ندارد.`});
    actions.push("تاکنون خریدی انجام نشده؛ دلیل شکست پرداخت را پیگیری کن.");
  } else {
    insights.push({tone: "good", text: `${n(paid)} خرید موفق با مجموع ${n(spent)} تومان؛ میانگین هر خرید ${n(aov)} تومان.`});
    if (recency !== null) insights.push({tone: recency <= gap + 20 || (recency <= 45 && paid === 1) ? "good" : "warn",
      text: `آخرین خرید ${n(recency)} روز پیش بوده${recency === 0 ? " است" : ""}.`});
    if (gaps.length) insights.push({tone: "info", text: `به‌طور میانگین هر ${n(gap)} روز یک بار خرید می‌کند.`});
    if (p.coupons) insights.push({tone: "info", text: `در ${n(p.coupons)} سفارش از کد تخفیف استفاده کرده است؛ به پیشنهاد تخفیف حساس است.`});
    if (instalments === paid && paid > 1) insights.push({tone: "info", text: "همهٔ خریدها را با پرداخت اقساطی انجام داده است."});
    const top = rank(p.categories)[0];
    if (top) insights.push({tone: "info", text: `بیشترین علاقه به «${top[0]}» دارد (${n(top[1])} عدد).`});
    const size = rank(p.sizes)[0];
    if (size && Object.keys(p.sizes).length === 1) insights.push({tone: "info", text: `همیشه سایز ${size[0]} را انتخاب کرده است.`});
    if (failRate >= 0.5 && attempts >= 2) insights.push({tone: "warn", text: `${Math.round(100 * failRate)}٪ سفارش‌هایش لغو یا ناموفق شده است.`});
    if (unitPrice >= 700_000) insights.push({tone: "info", text: "به محصولات گران‌تر گرایش دارد."});
  }
  switch (segment) {
    case "loyal": actions.push("برای معرفی محصولات جدید «" + (rank(p.categories)[0]?.[0] ?? "پرفروش") + "» به این مشتری اولویت بده.", "پیشنهاد ویژهٔ مشتری وفادار ارائه کن."); break;
    case "new": actions.push("با یک پیام تشکر و پیشنهاد مناسب تاریخ خرید بعدی او را به خرید دوم هدایت کن."); break;
    case "repeat": actions.push("برای تبدیل‌شدن به مشتری وفادار، محصولات مکمل دستهٔ محبوبش را معرفی کن."); break;
    case "risk": case "churned": actions.push("با یک تخفیف یا اعلام موجودی محصول موردعلاقه دوباره فعالش کن."); break;
    case "one-time": actions.push("از تاریخچهٔ سبدش بفهم چه چیزی کم بوده و با پیشنهاد مکمل دوباره ارتباط بگیر."); break;
  }
  if (nextWindow && nextWindow >= offset(asOf, -5) && nextWindow <= offset(asOf, 14)) actions.push("طبق الگوی خریدش، پنجرهٔ خرید بعدی نزدیک است؛ همین حالا یادآوری بفرست.");
  return {segment, score, aov, gap, recency: recency ?? -1, basket: p.units && paid ? p.units / paid : 0, failRate, topGateway, nextWindow, unitPrice, insights: insights.slice(0, 5), actions: actions.slice(0, 3)};
}

export type Summary = {totals: {currency: string; orders: number; paid: number; failed: number; cancelled: number; gross: string; refunds: string}[]; gateways: (Summary["totals"] & {gateway: string})[]};
