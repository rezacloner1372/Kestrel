import {rolldown} from "rolldown";
import {readFile,readdir,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {resolve,dirname} from "node:path";

const web=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const folder=resolve(web,"../../raw/2026-09-28/orders");
const records=[];
for(const file of (await readdir(folder)).filter(f=>/^page-\d+\.json$/.test(f)).sort()){
  records.push(...JSON.parse(await readFile(resolve(folder,file),"utf8")));
}
const people=new Map();
const zone=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tehran",year:"numeric",month:"2-digit",day:"2-digit"});
const rows=records.sort((a,b)=>a.id-b.id).map(r=>{
  const key=r.customer_id?"account:"+r.customer_id:r.billing?.phone?"guest:"+r.billing.phone:"order:"+r.id;
  if(!people.has(key))people.set(key,people.size+1);
  return {id:r.id,person:people.get(key),day:zone.format(new Date(r.date_created_gmt+"Z")),currency:r.currency,status:r.status,
    gateway:r.payment_method_title||r.payment_method||"نامشخص",gross:Number(r.total),paid:Boolean(r.date_paid_gmt)||["processing","completed","refunded"].includes(r.status),
    refund:(r.refunds??[]).reduce((sum,x)=>sum+Math.abs(Number(x.total)),0)};
});
const bundle=await rolldown({input:resolve(web,"preview/entry.tsx"),platform:"browser",transform:{define:{"process.env.NODE_ENV":JSON.stringify("production")}},jsx:"react-jsx"});
const result=await bundle.generate({format:"iife",minify:true});
await bundle.close();
const esc=data=>data.replace(/</g,"\\u003c");
const css=await readFile(resolve(web,"src/app/globals.css"),"utf8");
const html='<!doctype html><html dir="rtl" lang="fa"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مرکز گزارش Kestrel</title><style>'+css+'</style><div id="root"></div><script type="application/json" id="snapshot">'+esc(JSON.stringify({asOf:"2026-09-28",snapshot:true,rows}))+'</script><script>'+result.output[0].code.replace(/<\/script/gi,"<\\/script")+'</script></html>';
await writeFile(resolve(web,"../pink-dashboard-local.html"),html);
console.log("Built preview with",rows.length,"orders.");
