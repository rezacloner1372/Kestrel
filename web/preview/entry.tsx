import {createRoot} from "react-dom/client";
import {useState} from "react";
import {Brand,Icon} from "../src/app/navigation";
import {ReportStudio} from "../src/app/report-studio";
import {normalize,views,type Dataset,type View} from "../src/app/report-model";

const original:Dataset=JSON.parse(document.getElementById("snapshot")!.textContent!);

function Preview(){
  const [view,setView]=useState<View>("sales"),[open,setOpen]=useState(false);
  const [data,setData]=useState(original),[notice,setNotice]=useState("");
  async function localPhones(files:FileList|null){
    if(!files)return;
    try{
      const phoneByOrder=new Map<number,string>();
      for(const file of Array.from(files)){
        const orders=JSON.parse(await file.text());
        if(!Array.isArray(orders))throw Error();
        for(const row of orders){
          if(!("status" in row)||!("payment_method" in row))throw Error();
          const phone=normalize(String(row.billing?.phone??""));
          if(phone)phoneByOrder.set(row.id,phone);
        }
      }
      const rows=data.rows.map(r=>phoneByOrder.has(r.id)?{...r,phone:phoneByOrder.get(r.id)}:r);
      setData({...data,rows});setNotice(rows.filter(r=>r.phone).length.toLocaleString("fa-IR")+" سفارش با شمارهٔ محلی در دسترس است.");
    }catch{setNotice("فایل JSON سفارش‌ها را انتخاب کن.")}
  }
  const nav=<nav aria-label="داشبوردها">{Object.entries(views).map(([v,t])=><button key={v} className="nav-item" aria-current={view===v?"page":undefined} onClick={()=>{setView(v as View);setOpen(false);window.scrollTo(0,0)}}><Icon name={v==="sales"?"summary":v as Exclude<View,"sales">}/>{t}</button>)}</nav>;
  return <main className="workspace"><aside className="sidebar"><Brand/>{nav}</aside>
    <div className="mobile-head"><Brand/><button className="secondary" aria-expanded={open} onClick={()=>setOpen(!open)}>منو</button></div>
    {open&&<div className="preview-nav">{nav}</div>}
    <section className="section"><div className="page-title"><h1>{views[view]}</h1></div>
      <ReportStudio data={data} view={view} admin={data.rows.some(r=>r.phone)} offline={!data.rows.some(r=>r.phone)}/>
      <details className="local-phone"><summary>فعال‌کردن جست‌وجوی موبایل در پیش‌نمایش</summary>
      <label>فایل‌های page-*.json پوشهٔ raw/2026-09-28/orders را انتخاب کن. شماره‌ها فقط در حافظهٔ همین صفحه خوانده می‌شوند.
      <input type="file" accept=".json" multiple onChange={e=>void localPhones(e.target.files)}/></label>
      <small role="status">{notice}</small></details>
    </section></main>;
}
createRoot(document.getElementById("root")!).render(<Preview/>);
