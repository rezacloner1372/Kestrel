"use client";

import { normalize } from "./report-model";
import {DateInput} from "./date-input";
import { FormEvent, useCallback, useEffect, useState } from "react";

type SEOImport = {id:number; source:string; filename:string; count:number; sample:Record<string,string>[]|null};
type Lead = {id:number; phone:string; purpose:string; source:string; variation_id:number|null; consent:boolean; stage:string};

const sources:Record<string,string> = {search_console:"عملکرد سرچ کنسول",gsc_coverage:"ایندکس سرچ کنسول",mizfa:"میزفا"};
const purposes:Record<string,string> = {restock:"اطلاع موجودی",size_help:"کمک انتخاب سایز",marketing:"بازاریابی"};
const stages:Record<string,string> = {new:"جدید",contacted:"پیگیری‌شده",closed:"بسته"};

async function request<T>(route:string, method="GET", body?:FormData|object):Promise<T> {
  const headers:Record<string,string>={"X-Kestrel-CRM":"1"};
  if (!(body instanceof FormData)) headers["Content-Type"]="application/json";
  const res=await fetch(`/api/${route}`,{method,headers,cache:"no-store",body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>null);
  if (!res.ok) throw new Error(data?.error ?? "ارتباط با پنل ناموفق بود");
  return data as T;
}

export function SEOTab() {
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[selection,setSelection]=useState("");
  
  const params=new URLSearchParams({from,to,source:selection});
  const route=`seo?${params}`;

  const [files,setFiles]=useState<SEOImport[]>([]);
  const [message,setMessage]=useState("");
  const refresh=useCallback(()=>request<SEOImport[]>(route).then(setFiles).catch(e=>setMessage(e.message)),[route]);
  useEffect(()=>{void refresh()},[refresh]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    try {
      const result=await request<{count:number}>("seo","POST",new FormData(form));
      setMessage(`${result.count.toLocaleString("fa-IR")} ردیف وارد شد`);
      form.reset();
      await refresh();
    } catch (e) {setMessage((e as Error).message);}
  }
  return <><div className="toolbar report-controls"><DateInput label="از تاریخ" value={from} max={to} onChange={setFrom}/><DateInput label="تا تاریخ" value={to} min={from} onChange={setTo}/>
    <label>منبع فایل<select value={selection} onChange={e=>setSelection(e.target.value)}><option value="">همه</option>{Object.entries(sources).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label></div><form className="toolbar" onSubmit={submit}>
    <label>منبع<select name="source">{Object.entries(sources).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label>فایل CSV<input name="csv" type="file" accept=".csv,text/csv" required/></label><button>ورود فایل</button>
  </form>
  {message && <p role="status">{message}</p>}
  {files.map(file=>{
    const columns=Object.keys(file.sample?.[0] ?? {});
    return <details className="card history" key={file.id}>
      <summary>{sources[file.source]} · <bdi>{file.filename}</bdi> · {file.count.toLocaleString("fa-IR")} ردیف</summary>
      {!!columns.length && <div className="table-wrap"><table><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
      <tbody>{file.sample?.map((row,i)=><tr key={i}>{columns.map(c=><td key={c}>{row[c]}</td>)}</tr>)}</tbody></table></div>}
    </details>;
  })}</>;
}

export function LeadsTab() {
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[selection,setSelection]=useState("");
  const [phone,setPhone]=useState("");
  const params=new URLSearchParams({from,to,stage:selection,phone:normalize(phone)});
  const route=`leads?${params}`;

  const [leads,setLeads]=useState<Lead[]>([]);
  const [purpose,setPurpose]=useState("restock");
  const [message,setMessage]=useState("");
  const refresh=useCallback(()=>request<Lead[]>(route).then(setLeads).catch(e=>setMessage(e.message)),[route]);
  useEffect(()=>{void refresh()},[refresh]);
  async function add(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget, values=new FormData(form);
    const variation=values.get("variation");
    try {
      await request("leads","POST",{phone:values.get("phone"),source:values.get("source"),purpose,variation_id:variation?Number(variation):null,consent:values.get("consent")==="on"});
      form.reset();
      setMessage("درخواست ثبت شد");
      await refresh();
    } catch (e) {setMessage((e as Error).message);}
  }
  async function stage(id:number,next:string) {
    try {await request(`leads/${id}`,"PUT",{stage:next});await refresh();}
    catch (e) {setMessage((e as Error).message);}
  }
  return <><div className="toolbar report-controls"><DateInput label="از تاریخ" value={from} max={to} onChange={setFrom}/><DateInput label="تا تاریخ" value={to} min={from} onChange={setTo}/>
    <label>وضعیت لید<select value={selection} onChange={e=>setSelection(e.target.value)}><option value="">همه</option>{Object.entries(stages).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label><label>موبایل<input type="tel" dir="ltr" value={phone} onChange={e=>setPhone(e.target.value)}/></label></div><form className="toolbar" onSubmit={add}>
    <label>موبایل<input name="phone" type="tel" dir="ltr" required/></label>
    <label>نوع درخواست<select value={purpose} onChange={e=>setPurpose(e.target.value)}>
      {Object.entries(purposes).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    <label>منبع درخواست<input name="source" placeholder="مثلاً تماس با فروشگاه" required/></label>
    {purpose==="restock" && <label>شناسهٔ تنوع<input name="variation" type="number" min={1} required/></label>}
    <label className="check"><input name="consent" type="checkbox" required={purpose==="marketing"}/> رضایت دریافت همین نوع پیام</label>
    <button>ثبت لید</button>
  </form>
  {message && <p role="status">{message}</p>}
  <div className="table-wrap"><table><thead><tr><th>موبایل</th><th>درخواست</th><th>منبع</th><th>تنوع</th><th>رضایت</th><th>وضعیت</th><th>اقدام</th></tr></thead>
  <tbody>{leads.map(l=><tr key={l.id}><td><bdi>{l.phone}</bdi></td><td>{purposes[l.purpose]}</td><td>{l.source}</td>
    <td>{l.variation_id ?? "—"}</td><td>{l.consent?"ثبت شده":"ثبت نشده"}</td><td>{stages[l.stage]}</td>
    <td className="actions">{l.stage==="new" && <button className="secondary" onClick={()=>stage(l.id,"contacted")}>ثبت پیگیری</button>}
      {l.stage!=="closed" && <button className="secondary" onClick={()=>stage(l.id,"closed")}>بستن</button>}</td></tr>)}</tbody></table></div></>;
}

const eventLabels:Record<string,string> = {
  view_item:"مشاهدهٔ محصول",select_size:"انتخاب سایز",add_to_cart:"افزودن به سبد",
  begin_checkout:"شروع پرداخت",purchase:"خرید",
};

export function BehaviorTab() {
  const [demo,setDemo]=useState(false);
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[selection,setSelection]=useState("");
  
  const params=new URLSearchParams({from,to,kind:selection});
  const route=`behavior?${params}`;

  const [rows,setRows]=useState<{kind:string;events:number;sessions:number}[]>([]);
  const [message,setMessage]=useState("");
  useEffect(()=>{
    void request<typeof rows>(route).then(setRows).catch(e=>setMessage(e.message));
  },[route]);
  const formatter=new Intl.NumberFormat("fa-IR");
  const sampleRows: typeof rows=[{kind:"view_item",events:4820,sessions:1310},{kind:"add_to_cart",events:640,sessions:388},{kind:"begin_checkout",events:410,sessions:262},{kind:"purchase",events:196,sessions:190}];
  return <><div className="toolbar report-controls"><DateInput label="از تاریخ" value={from} max={to} onChange={setFrom}/><DateInput label="تا تاریخ" value={to} min={from} onChange={setTo}/>
    <label>مرحلهٔ رفتار<select value={selection} onChange={e=>setSelection(e.target.value)}><option value="">همه</option>{Object.entries(eventLabels).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label></div>
    {message && <p className="alert" role="alert">{message}</p>}
    {!!rows.length ? <>
      <p className="muted">نشست‌های یکتا در هر مرحله</p>
      <div className="table-wrap"><table><thead><tr><th>مرحله</th><th>رویداد</th><th>نشست</th></tr></thead><tbody>
        {Object.entries(eventLabels).map(([id,label])=>{
          const row=rows.find(item=>item.kind===id);
          return <tr key={id}><td>{label}</td><td>{formatter.format(row?.events ?? 0)}</td><td>{formatter.format(row?.sessions ?? 0)}</td></tr>;
        })}
      </tbody></table></div>
    </> : <div className="empty inline">{demo && <p className="notice">دادهٔ نمایشی نمونه است، نه دادهٔ واقعی فروشگاه.</p>}
      {demo ? <div className="table-wrap"><table><thead><tr><th>مرحله</th><th>رویداد</th><th>نشست</th></tr></thead><tbody>
        {Object.entries(eventLabels).map(([id,label])=>{const row=sampleRows.find(item=>item.kind===id);
          return <tr key={id}><td>{label}</td><td>{formatter.format(row?.events ?? 0)}</td><td>{formatter.format(row?.sessions ?? 0)}</td></tr>;})}</tbody></table></div>
        : <p>هنوز رویدادی از فروشگاه دریافت نشده است.</p>}
      <button className="secondary" onClick={()=>setDemo(!demo)}>{demo?"پنهان‌کردن دادهٔ نمونه":"نمایش دادهٔ نمونه"}</button></div>}
  </>;
}
