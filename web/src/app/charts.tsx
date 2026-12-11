"use client";

import { useEffect, useRef, useState } from "react";
import { nf } from "./client";

/** Live pixel width of a container, so chart text never stretches. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const measure = () => setWidth(ref.current?.clientWidth ?? 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export const palette = ["var(--berry)", "#7a4fd0", "#e08a2b", "#1d8f83", "#2f6fb5", "#c9573f", "#5b8a2d", "#9a6b3c"];

export function smooth(points: {x: number; y: number}[]) {
  if (points.length < 2) return "";
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], cx = (a.x + b.x) / 2;
    d += ` C${cx} ${a.y} ${cx} ${b.y} ${b.x} ${b.y}`;
  }
  return d;
}

export type Point = {label: string; value: number; bars?: number};

/** Revenue line with an optional order-count bar series and a hover tooltip. */
export function TrendChart({series, color = "var(--berry)", barColor = "var(--accent, #7a4fd0)", format = nf.format, barFormat = nf.format, height = 240}: {
  series: Point[]; color?: string; barColor?: string; format?: (n: number) => string; barFormat?: (n: number) => string; height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(240, width), H = height, pad = {top: 14, bottom: 26, start: 8, end: 8};
  const max = Math.max(1, ...series.map(p => p.value));
  const x = (i: number) => pad.start + (W - pad.start - pad.end) * (series.length > 1 ? i / (series.length - 1) : 0.5);
  const y = (v: number) => H - pad.bottom - (H - pad.top - pad.bottom) * (v / max);
  const points = series.map((p, i) => ({x: x(i), y: y(p.value)}));
  const line = smooth(points);
  const active = hover === null ? null : series[hover];
  const every = Math.max(1, Math.ceil(series.length / (W < 420 ? 4 : 7)));
  return <div className="chart" ref={ref}>
    {active && <div className="chart-tip" role="status" style={{left: `min(calc(100% - 150px), ${x(hover ?? 0)}px)`}}>
      <small>{active.label}</small><b>{format(active.value)}</b>{active.bars != null && <span>{barFormat(active.bars)} سفارش</span>}
    </div>}
    <svg width={W} height={H} style={{direction:"ltr"}} onPointerLeave={() => setHover(null)}
      onPointerMove={e => {
        const box = e.currentTarget.getBoundingClientRect();
        const i = Math.round((e.clientX - box.left - pad.start) / (W - pad.start - pad.end) * (series.length - 1));
        setHover(Math.max(0, Math.min(series.length - 1, i)));
      }}>
      <defs>
        <linearGradient id="trend-fill" x2="0" y2="1"><stop style={{stopColor: color}} stopOpacity=".28"/><stop offset="100%" style={{stopColor: color}} stopOpacity=".02"/></linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map(t => <g key={t}>
        <line x1={pad.start} x2={W - pad.end} y1={y(max * t)} y2={y(max * t)} stroke="#e6e2ea" strokeDasharray="3 6"/>
        <text x={W - 2} y={y(max * t) - 4} textAnchor="end" className="chart-tick">{format(Math.round(max * t))}</text>
      </g>)}
      {series.map((p, i) => p.bars ? <rect key={i} x={x(i) - Math.min(14, (W - 16) / series.length / 2)} y={y(p.bars * max / Math.max(1, ...series.map(q => q.bars ?? 0)))} width={Math.min(28, (W - 16) / series.length - 2)} height={H - pad.bottom - y(p.bars * max / Math.max(1, ...series.map(q => q.bars ?? 0)))} rx="3" style={{fill: barColor}} opacity={hover === null || hover === i ? ".22" : ".08"}/> : null)}
      {line && <>
        <path d={`${line} L${x(series.length - 1)} ${H - pad.bottom} L${x(0)} ${H - pad.bottom} Z`} fill="url(#trend-fill)"/>
        <path d={line} fill="none" style={{stroke: color}} strokeWidth="2.6" strokeLinecap="round"/>
        {points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={hover === i ? 5 : 2.6} style={{fill: hover === i ? color : "#fff", stroke: color}} strokeWidth="2"/>)}
      </>}
      {series.map((p, i) => i % every === 0 || i === series.length - 1 ? <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="chart-tick">{p.label}</text> : null)}
    </svg>
  </div>;
}

/** Ring chart drawn with conic-gradient so it stays crisp at any size. */
export function Donut({slices, center, caption}: {slices: {label: string; value: number; color: string}[]; center: string; caption?: string}) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  const spans: {color: string; from: number; to: number}[] = [];
  let sum = 0;
  for (const s of slices) {
    const from = 360 * sum / Math.max(1, total);
    sum += s.value;
    spans.push({color: s.color, from, to: 360 * sum / Math.max(1, total)});
  }
  const stops = slices.flatMap((s, i) => s.value > 0 ? [`${spans[i].color} ${spans[i].from}% ${spans[i].to}%`] : []);
  return <div className="donut-box">
    <div className="donut" style={{background: stops.length ? `conic-gradient(${stops.join(",")})` : "var(--track)"}}>
      <div className="donut-hole"><b>{center}</b>{caption && <small>{caption}</small>}</div>
    </div>
    <ul className="legend">{slices.map((s, i) => <li key={s.label}>
      <i style={{background: s.color || palette[i % palette.length]}}/><span>{s.label}</span>
      <b>{nf.format(total ? Math.round(100 * s.value / total) : 0)}٪</b></li>)}</ul>
  </div>;
}

export function HBars({items, format = nf.format}: {items: {label: string; value: number; color?: string}[]; format?: (n: number) => string}) {
  const max = Math.max(1, ...items.map(i => i.value));
  return <div className="hbars">{items.map((item, i) => <div className="hbar" key={item.label}>
    <div><span>{item.label}</span><b>{format(item.value)}</b></div>
    <div className="track"><i style={{width: 100 * item.value / max + "%", background: item.color ?? palette[i % palette.length]}}/></div>
  </div>)}</div>;
}

/** Columns on a common baseline; each column carries its own caption. */
export function Columns({items, format = nf.format, color = "var(--berry)"}: {items: {label: string; value: number}[]; format?: (n: number) => string; color?: string}) {
  const max = Math.max(1, ...items.map(i => i.value));
  return <div className="columns" role="img" aria-label="نمودار ستونی">{items.map((item, i) => <div className="column" key={item.label} title={`${item.label}: ${format(item.value)}`}>
    <small>{format(item.value)}</small>
    <div className="column-bar" style={{height: 12 + 108 * item.value / max, background: item.value === max && max > 0 ? color : `${color}66`}}/>
    <span>{item.label}</span>
  </div>)}</div>;
}
