export type Fact = {id:number; person:number; phone?:string; day:string; currency:string; status:string; gateway:string; gross:number; paid:boolean; refund:number};
export type Dataset = {rows:Fact[]; asOf:string; snapshot:boolean};
export const views = {sales:"تحلیل فروش", payments:"روش‌های پرداخت", orders:"تاریخچهٔ سفارش‌ها", customer:"پروندهٔ مشتری", buyers:"خریداران برتر", loyal:"مشتریان وفادار", intent:"فرصت‌های خرید"} as const;
export type View = keyof typeof views;
export type Filters = {from:string;to:string;gateway:string;currency:string;phone:string;min:string;max:string;segment:string;status:string};
export type Member = {id:number; count:number; paid:number; amount:number; phone:string; last:string; loyal:boolean; intent:boolean};
export function offset(day:string,days:number) {
  const d=new Date(day+"T12:00:00Z");
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}
export function normalize(value:string){
  const n=value.replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[\s()-]/g,"");
  return n.replace(/^(?:\+98|0098|98)(?=9\d{9}$)/,"0").replace(/^(9\d{9})$/,"0$1");
}
export function defaults(asOf:string):Filters {
  return {from:offset(asOf,-29),to:asOf,gateway:"",currency:"IRT",phone:"",min:"",max:"",segment:"",status:""};
}
export const statuses:Record<string,string>={completed:"تکمیل‌شده",processing:"در حال پردازش",failed:"ناموفق",cancelled:"لغوشده",pending:"در انتظار پرداخت",refunded:"بازپرداخت‌شده","on-hold":"در انتظار بررسی"};
export function analyze(data:Dataset,f:Filters,view:View){
  const profiles=new Map<number,{paid:number;lastPaid:string;lastAttempt:string;attemptDay:string}>();
  const matches=new Set<number>();
  const phone=normalize(f.phone);
  const recent=offset(f.to,-13);
  for(const row of data.rows){
    if(row.day>f.to)continue;
    const p=profiles.get(row.person)??{paid:0,lastPaid:"",lastAttempt:"",attemptDay:""};
    const sequence=row.day+"/"+String(row.id).padStart(16,"0");
    if(row.paid){p.paid++;if(sequence>p.lastPaid)p.lastPaid=sequence}
    if(!row.paid && ["failed","pending","on-hold"].includes(row.status) && sequence>p.lastAttempt){p.lastAttempt=sequence;p.attemptDay=row.day}
    if(phone && normalize(row.phone??"")===phone)matches.add(row.person);
    profiles.set(row.person,p);
  }
  const members=new Map<number,Member>();
  const potential:Fact[]=[];
  for(const r of data.rows){
    if(r.day<f.from||r.day>f.to||r.currency!==f.currency||(f.gateway&&r.gateway!==f.gateway)||(f.status&&r.status!==f.status)||(phone&&!matches.has(r.person)))continue;
    const p=profiles.get(r.person)!;
    const loyal=p.paid>=2, intent=p.lastAttempt>p.lastPaid && p.attemptDay>=recent;
    if(((f.segment==="loyal"||view==="loyal")&&!loyal)||((f.segment==="intent"||view==="intent")&&!intent))continue;
    const m=members.get(r.person)??{id:r.person,count:0,paid:0,amount:0,phone:"",last:"",loyal,intent};
    m.count++;if(r.paid){m.paid++;m.amount+=r.gross}
    if(r.phone)m.phone=r.phone;
    if(r.day>m.last)m.last=r.day;
    members.set(m.id,m);potential.push(r);
  }
  for(const [id,m] of members)if(m.count<Number(f.min||0)||(f.max!==""&&m.count>Number(f.max))||(view==="buyers"&&m.paid===0))members.delete(id);
  const rows=potential.filter(r=>members.has(r.person));
  return {rows,members:[...members.values()].sort((a,b)=>b.paid-a.paid||b.amount-a.amount||a.id-b.id)};
}
