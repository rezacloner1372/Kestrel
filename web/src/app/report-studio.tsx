"use client";
import {useEffect,useId,useMemo,useState} from "react";
import {analyze,defaults,normalize,offset,statuses,views,type Dataset,type Fact,type Filters,type View} from "./report-model";
import {DateInput} from "./date-input";

const fmt=(n:number)=>n.toLocaleString("fa-IR",{maximumFractionDigits:2});
const cal=new Intl.DateTimeFormat("fa-IR",{year:"numeric",month:"short",day:"numeric",timeZone:"UTC"});
const dayLabel=(s:string)=>cal.format(new Date(s+"T12:00:00Z"));
const money=(s:string)=>({IRT:"تومان",IRR:"ریال",IRHT:"هزار تومان"}[s]??s);
type Widget="trend"|"gateway"|"detail";
const labels:Record<Widget,string>={trend:"تاریخچه",gateway:"ترکیب پرداخت",detail:"جدول جزئیات"};
type Layout={order:Widget[];hidden:Widget[]};
const initial:Layout={order:["trend","gateway","detail"],hidden:[]};
function readLayout(key:string):Layout {
  try{const x=JSON.parse(localStorage.getItem(key)??"null");
    if(x && Array.isArray(x.order)&&x.order.length===3&&new Set(x.order).size===3&&x.order.every((v:string)=>Object.hasOwn(labels,v))&&Array.isArray(x.hidden))return x;
  }catch{}
  return initial;
}

function Trend({rows,from,to,unit}:{rows:Fact[];from:string;to:string;unit:string}){
  const [metric,setMetric]=useState("revenue"),[step,setStep]=useState("day"),[hover,setHover]=useState<number|null>(null);
  const gid=useId();
  const series=useMemo(()=>{
    const daily=new Map<string,number>();
    for(const r of rows)daily.set(r.day,(daily.get(r.day)??0)+(metric==="revenue"?(r.paid?r.gross:0):1));
    const buckets=new Map<string,number>();
    for(let d=from,i=0;d<=to;d=offset(d,1),i++){
      const key=step==="month"?d.slice(0,7)+"-01":step==="week"?offset(d,-(i%7)):d;
      buckets.set(key,(buckets.get(key)??0)+(daily.get(d)??0));
    }
    return [...buckets].map(([day,value])=>({day,value}));
  },[rows,from,to,step,metric]);
  const max=Math.max(1,...series.map(p=>p.value)),W=640,H=175;
  const x=(i:number)=>10+(W-20)*i/Math.max(1,series.length-1);
  const y=(v:number)=>H-12-(H-28)*v/max;
  const path=series.map((p,i)=>(i?"L":"M")+x(i)+" "+y(p.value)).join(" ");
  const point=hover===null?null:series[Math.min(hover,series.length-1)];
  return <article className="studio-card trend-widget"><div className="widget-title"><h3>تاریخچهٔ {metric==="revenue"?"فروش":"سفارش‌ها"}</h3>
    <select aria-label="فاصلهٔ نقاط نمودار" value={step} onChange={e=>{setStep(e.target.value);setHover(null)}}><option value="day">روزانه</option><option value="week">هفت‌روزه</option><option value="month">ماه میلادی</option></select></div>
    <div className="chart-options">{[["revenue","فروش"],["orders","تعداد سفارش"]].map(([v,t])=><button key={v} aria-pressed={metric===v} onClick={()=>setMetric(v)}>{t}</button>)}</div>
    <div className="chart-value">{point?dayLabel(point.day)+" · "+fmt(point.value):"بیشترین مقدار دوره · "+fmt(max===1&&!series.some(p=>p.value)?0:Math.max(...series.map(p=>p.value)))} {metric==="revenue"?money(unit):"سفارش"}</div>
    <svg role="img" aria-label="نمودار تغییرات در بازهٔ انتخابی" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerLeave={()=>setHover(null)} onPointerMove={e=>{const box=e.currentTarget.getBoundingClientRect();const index=Math.round((e.clientX-box.left)/box.width*(series.length-1));setHover(Math.max(0,Math.min(series.length-1,index)));}}>
      <defs><linearGradient id={gid} x2="0" y2="1"><stop stopColor="var(--berry-light)" stopOpacity=".33"/><stop offset="100%" stopColor="var(--berry-light)" stopOpacity=".02"/></linearGradient></defs>
      {[0,.25,.5,.75,1].map(t=><line key={t} x1="0" x2={W} y1={y(max*t)} y2={y(max*t)} stroke="#e6e5f1" strokeDasharray="4 5"/>)}
      {!!path&&<><path d={path+` L${x(series.length-1)} ${H} L10 ${H} Z`} fill={`url(#${gid})`}/><path d={path} fill="none" stroke="var(--berry)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/></>}
      {point&&hover!==null&&<circle cx={x(Math.min(hover,series.length-1))} cy={y(point.value)} r="5" fill="var(--berry-ink)" stroke="white" strokeWidth="2"/>}
    </svg>
    <div className="axis" dir="ltr"><bdi>{dayLabel(from)}</bdi><bdi>{dayLabel(to)}</bdi></div>
    <details><summary>مقادیر نمودار</summary><div className="table-wrap"><table><thead><tr><th>ابتدای دوره</th><th>مقدار</th></tr></thead><tbody>{series.map(p=><tr key={p.day}><td>{dayLabel(p.day)}</td><td>{fmt(p.value)}</td></tr>)}</tbody></table></div></details>
  </article>;
}

export function ReportStudio({data,view,admin,identity="local",offline=false,messageAction}:{data:Dataset;view:View;admin:boolean;identity?:string;offline?:boolean;messageAction?:(people:number[])=>void}){
  const base=useMemo(()=>({...defaults(data.asOf),currency:data.rows.some(r=>r.currency==="IRT")?"IRT":data.rows[0]?.currency??"IRT"}),[data.asOf,data.rows]);
  const [f,setF]=useState<Filters>(base),[tools,setTools]=useState(false),[page,setPage]=useState(0);
  const [settings,setSettings]=useState<Record<string,Layout>>({});
  const [sort,setSort]=useState<"paid"|"amount"|"count">("paid");
  const [targetValue,setTargetValue]=useState("");
  const [targetStore,setTargetStore]=useState<Record<string,number>>({});
  const targetKey=["kestrel.target",identity,f.currency,f.from,f.to].join(".");
  useEffect(()=>{
    const timer=setTimeout(()=>{try{const saved=Number(localStorage.getItem(targetKey));setTargetStore(p=>({...p,[targetKey]:saved>0?saved:0}));setTargetValue(saved>0?String(saved):"")}catch{}},0);
    return ()=>clearTimeout(timer);
  },[targetKey]);
  const key="kestrel.layout.v1."+identity+"."+view;
  useEffect(()=>{
    const t=setTimeout(()=>setSettings(previous=>({...previous,[key]:readLayout(key)})),0);
    return ()=>clearTimeout(t);
  },[key]);
  const layout=settings[key]??initial;
  function save(next:Layout){setSettings(p=>({...p,[key]:next}));try{localStorage.setItem(key,JSON.stringify(next))}catch{}}
  function change<K extends keyof Filters>(k:K,v:Filters[K]){setF(prev=>({...prev,[k]:v}));setPage(0)}
  const invalid=!f.from||!f.to||f.from>f.to||(f.min!==""&&f.max!==""&&Number(f.min)>Number(f.max))||
    f.from<"2000-01-01"||f.to>"2100-12-31";
  const {rows,members}=useMemo(()=>invalid?{rows:[],members:[]}:analyze(data,f,view),[data,f,view,invalid]);
  const gateways=new Map<string,{count:number;paid:number;gross:number}>();
  let gross=0,paid=0,refund=0;
  for(const r of rows){const g=gateways.get(r.gateway)??{count:0,paid:0,gross:0};g.count++;if(r.paid){g.paid++;g.gross+=r.gross;gross+=r.gross;paid++}refund+=r.refund;gateways.set(r.gateway,g)}
  const byGate=[...gateways].sort((a,b)=>b[1].count-a[1].count);
  const currencies=[...new Set(data.rows.map(r=>r.currency))].sort();
  const gateOptions=[...new Set(data.rows.map(r=>r.gateway))].sort();
  const pageCount=(view==="orders"||view==="customer")?rows.length:members.length;
  const effectivePage=Math.min(page,Math.max(0,Math.ceil(pageCount/15)-1));
  function preset(days:number){setF(prev=>({...prev,from:days?offset(data.asOf,1-days):data.rows.reduce((d,r)=>r.day<d?r.day:d,data.asOf),to:data.asOf}));setPage(0)}
  const ranked=[...members].sort((a,b)=>b[sort]-a[sort]||b.paid-a.paid||a.id-b.id);
  const target=targetStore[targetKey]??0;
  const isOrderList=view==="orders"||view==="customer";
  const sortedOrders=isOrderList?[...rows].sort((a,b)=>b.day.localeCompare(a.day)||b.id-a.id):[];
  const isAudience=view==="buyers"||view==="loyal"||view==="intent";
  const score=[
    ["فروش پرداخت‌شده",fmt(gross),money(f.currency),"↗"],
    ["سفارش‌های بازه",fmt(rows.length),"سفارش","▤"],
    [isAudience?"مشتریان انتخاب‌شده":"خریداران پرداخت‌کرده",fmt(isAudience?members.length:members.filter(m=>m.paid>0).length),"نفر","♧"],
    ["نرخ پرداخت موفق",fmt(rows.length?paid*100/rows.length:0)+"٪",fmt(paid)+" سفارش پرداخت‌شده","◎"],
  ];
  const earliest = data.rows.reduce((day, r) => r.day < day ? r.day : day, data.asOf);
  const quick = (v: number) => v > 0 ? f.to === data.asOf && offset(f.from, v - 1) === f.to : f.to === data.asOf && f.from === earliest;
  return <div className="report-studio">
    <div className="studio-meta"><span>{data.snapshot?"دادهٔ محلی":"آخرین داده‌های همگام‌شده"} · {dayLabel(data.asOf)}</span><button className="secondary" aria-expanded={tools} onClick={()=>setTools(!tools)}>☷　چیدمان ویجت‌ها</button></div>
    {tools&&<div className="layout-editor">{view==="sales"&&<form className="goal-form" onSubmit={e=>{e.preventDefault();const n=Number(targetValue);if(!Number.isFinite(n)||n<0)return;setTargetStore(p=>({...p,[targetKey]:n}));try{localStorage.setItem(targetKey,String(n))}catch{}}}>
      <label>هدف فروش این بازه · {money(f.currency)}<input type="number" min="0" step="any" value={targetValue} onChange={e=>setTargetValue(e.target.value)}/></label><button>ذخیرهٔ هدف</button></form>}{layout.order.map((id,i)=><div key={id}><label className="check"><input type="checkbox" checked={!layout.hidden.includes(id)} onChange={()=>save({...layout,hidden:layout.hidden.includes(id)?layout.hidden.filter(x=>x!==id):[...layout.hidden,id]})}/>{labels[id]}</label>
    <button className="secondary" disabled={!i} onClick={()=>{const order=[...layout.order];[order[i],order[i-1]]=[order[i-1],order[i]];save({...layout,order})}}>جلوتر</button></div>)}</div>}
    <section className="filter-panel"><div className="widget-title"><h3>فیلترهای گزارش</h3><button className="text-btn" onClick={()=>{setF(base);setPage(0)}}>بازنشانی همه</button></div>
      <div className="filter-grid main-filters">
        <div className="range-block">
          <span className="date-label">بازهٔ سریع</span>
          <div className="range-picks">{[[7,"۷ روز"],[30,"۳۰ روز"],[90,"۹۰ روز"],[0,"کل تاریخچه"]].map(([v,t])=><button key={v} aria-pressed={quick(Number(v))} onClick={()=>preset(Number(v))}>{t}</button>)}</div>
        </div>
        <div className="range-pair">
        <DateInput label="از تاریخ" value={f.from} max={f.to} onChange={v=>change("from",v)}/>
      <DateInput label="تا تاریخ" value={f.to} min={f.from} onChange={v=>change("to",v)}/>
        </div>
      <label>روش پرداخت<select value={f.gateway} onChange={e=>change("gateway",e.target.value)}><option value="">همهٔ روش‌ها</option>{gateOptions.map(g=><option key={g}>{g}</option>)}</select></label>
      </div>
      <details className="more-filters" open={view==="customer"||undefined}><summary>فیلترهای مشتری و سفارش {Object.values({a:f.min,b:f.max,c:f.phone,d:f.segment,e:f.status}).filter(Boolean).length||""}</summary><div className="filter-grid">
      {admin&&<label>شماره تلفن دقیق<input type="tel" dir="ltr" value={f.phone} onChange={e=>change("phone",e.target.value)} placeholder="09…"/></label>}
      <label>حداقل تعداد سفارش<input type="number" min="0" value={f.min} onChange={e=>change("min",e.target.value)}/></label>
      <label>حداکثر تعداد سفارش<input type="number" min="0" value={f.max} onChange={e=>change("max",e.target.value)}/></label>
      <label>گروه مشتری<select value={f.segment} onChange={e=>change("segment",e.target.value)}><option value="">همهٔ مشتریان</option><option value="loyal">وفادار</option><option value="intent">در معرض خرید</option></select></label>
      <label>وضعیت سفارش<select value={f.status} onChange={e=>change("status",e.target.value)}><option value="">همهٔ وضعیت‌ها</option>{Object.entries(statuses).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label></div>
      <small>تعداد سفارش برای هر مشتری بعد از اعمال بازه و روش پرداخت محاسبه می‌شود.</small></details>
    </section>
    {invalid?<p role="alert" className="alert">بازهٔ تاریخ یا حدود تعداد سفارش را اصلاح کن.</p>:<>
      {(view==="loyal"||f.segment==="loyal")&&<p className="definition">وفادار یعنی مشتری با حداقل دو خرید پرداخت‌شده تا پایان بازه.</p>}
      {(view==="intent"||f.segment==="intent")&&<p className="definition">فرصت خرید یعنی تلاش پرداختِ ناموفق یا در انتظار در ۱۴ روز منتهی به پایان بازه، بدون خرید موفق بعدی.</p>}
      <div className="scoreboard">{score.map(([title,value,unit,icon],i)=><article key={title} className={"score tone-"+i}><span aria-hidden="true" className="score-icon">{icon}</span><h3>{title}</h3><strong>{value}</strong><small>{unit}</small></article>)}</div>
      {view==="sales"&&target>0&&<div className="goal-progress"><strong>تحقق هدف فروش</strong><progress value={Math.min(gross,target)} max={target}/><span>{fmt(100*gross/target)}٪ از {fmt(target)} {money(f.currency)}</span></div>}
      {!rows.length&&<p className="empty" role="status">هیچ سفارشی با این فیلترها پیدا نشد.</p>}
      <div className="studio-widgets">{layout.order.filter(w=>!layout.hidden.includes(w)).map(w=>{
        if(w==="trend")return <Trend key={w} rows={rows} from={f.from} to={f.to} unit={f.currency}/>;
        if(w==="gateway"&&isAudience)return <article key={w} className="studio-card gateway-widget"><h3>{view==="intent"?"آخرین تلاش‌های خرید":"پرتکرارترین خریداران"}</h3>
        {(view==="intent"?[...members].sort((a,b)=>b.last.localeCompare(a.last)):members).slice(0,5).map((m,i)=><div className={"gateway-item g"+i%4} key={m.id}><div><span>{admin&&m.phone?<bdi>{m.phone}</bdi>:"مشتری "+fmt(m.id)}</span><b>{view==="intent"?dayLabel(m.last):fmt(m.paid)+" خرید"}</b></div>
        <div className="meter"><i style={{width:100*(view==="intent"?m.count:m.paid)/Math.max(1,...members.map(x=>view==="intent"?x.count:x.paid))+"%"}}/></div></div>)}</article>;
        if(w==="gateway")return <article key={w} className="studio-card gateway-widget"><h3>سهم روش‌های پرداخت</h3>{byGate.map(([name,g],i)=><div className={"gateway-item g"+i%4} key={name}><div><span>{name}</span><b>{fmt(Math.round(100*g.count/rows.length))}٪</b></div><div className="meter"><i style={{width:100*g.count/rows.length+"%"}}/></div></div>)}<small>بر اساس تعداد سفارش در بازه</small></article>;
        return <article key={w} className="studio-card detail-widget"><div className="widget-title"><h3>{isAudience||isOrderList?views[view]:"جزئیات پرداخت"}</h3><small>{isAudience?fmt(members.length)+" مشتری":"بازپرداخت · "+fmt(refund)+" "+money(f.currency)}</small>
        {isAudience&&messageAction&&<button className="secondary" onClick={()=>messageAction(members.map(m=>m.id))}>ارسال پیام به این گروه</button>}
        {isAudience&&<label>ترتیب نمایش<select value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setPage(0)}}><option value="paid">بیشترین تعداد خرید</option><option value="count">بیشترین تعداد سفارش</option><option value="amount">بیشترین مبلغ خرید</option></select></label>}</div>
        <div className="table-wrap"><table>{isOrderList?<><thead><tr><th>سفارش</th><th>تاریخ</th><th>مشتری</th><th>روش پرداخت</th><th>وضعیت</th><th>مبلغ سفارش</th></tr></thead><tbody>{sortedOrders.slice(effectivePage*15,effectivePage*15+15).map(r=><tr key={r.id}><td>{fmt(r.id)}</td><td>{dayLabel(r.day)}</td><td><bdi>{admin&&r.phone?r.phone:fmt(r.person)}</bdi></td><td>{r.gateway}</td><td>{statuses[r.status]??r.status}</td><td>{fmt(r.gross)}</td></tr>)}</tbody></>:isAudience?<><thead><tr><th>رتبه</th><th>مشتری</th><th>تعداد سفارش</th><th>خرید موفق</th><th>مبلغ خرید</th><th>آخرین سفارش</th></tr></thead><tbody>{ranked.slice(effectivePage*15,effectivePage*15+15).map((m,i)=><tr key={m.id}><td>{fmt(effectivePage*15+i+1)}</td><td><bdi>{admin&&m.phone?normalize(m.phone):"مشتری "+fmt(m.id)}</bdi></td><td>{fmt(m.count)}</td><td>{fmt(m.paid)}</td><td>{fmt(m.amount)}</td><td>{dayLabel(m.last)}</td></tr>)}</tbody></>:<><thead><tr><th>درگاه</th><th>سفارش</th><th>پرداخت موفق</th><th>فروش · {money(f.currency)}</th></tr></thead><tbody>{byGate.map(([name,g])=><tr key={name}><td>{name}</td><td>{fmt(g.count)}</td><td>{fmt(g.paid)}</td><td>{fmt(g.gross)}</td></tr>)}</tbody></>}</table></div>
        {(isAudience||isOrderList)&&pageCount>15&&<div className="actions"><button disabled={!effectivePage} onClick={()=>setPage(effectivePage-1)}>قبلی</button><small>{fmt(effectivePage+1)} از {fmt(Math.ceil(pageCount/15))}</small><button disabled={15*(effectivePage+1)>=pageCount} onClick={()=>setPage(effectivePage+1)}>بعدی</button></div>}
        </article>;
      })}</div>
      {offline&&<small>پیش‌نمایش محلی با شناسهٔ ناشناس مشتریان. جست‌وجوی موبایل در پنل مدیر در دسترس است.</small>}
    </>}
  </div>;
}
