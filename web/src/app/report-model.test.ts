import {describe,expect,it} from "vitest";
import {analyze,defaults,normalize,type Dataset,type Fact} from "./report-model";

const base:Fact={id:1,person:1,day:"2026-09-10",phone:"09120000000",paid:true,status:"completed",gross:100,refund:0,gateway:"A",currency:"IRT"};
const data:Dataset={asOf:"2026-09-28",snapshot:true,rows:[base,
  {...base,id:2,day:"2026-09-27",gateway:"B"},{...base,id:3,day:"2026-09-28",person:2,phone:"",status:"failed",paid:false},
  {...base,id:4,day:"2026-10-01",person:2,phone:"",paid:true}]};
describe("interactive report cohorts",()=>{
  it("uses the inclusive end date and prior purchase history for loyalty",()=>{
    const result=analyze(data,{...defaults(data.asOf),from:"2026-09-27",gateway:"B"},"loyal");
    expect(result.rows.map(x=>x.id)).toEqual([2]);
  });
  it("combines counts, exact phone and payment filters",()=>{
    const f={...defaults(data.asOf),phone:"+۹۸۹۱۲۰۰۰۰۰۰۰",min:"2"};
    expect(normalize(f.phone)).toBe("09120000000");
    expect(analyze(data,f,"buyers").rows).toHaveLength(2);
    expect(analyze(data,{...f,gateway:"B"},"buyers").rows).toHaveLength(0);
  });
  it("recognizes attempts as of the selected date and suppresses recovered purchases",()=>{
    expect(analyze(data,defaults(data.asOf),"intent").members.map(m=>m.id)).toEqual([2]);
    expect(analyze(data,defaults("2026-10-01"),"intent").members).toHaveLength(0);
  });
});
