import type { AggregatedData, DataRow, TargetRow } from '../types';

import {productKey} from './workbench';

export const dimensions = { parent_asin: '父体', manager: '负责人', country: '站点', shop_name: '店铺', brand: '品牌', sub_category: '品类', child_asin: '子体' };
export type Dimension = keyof typeof dimensions;
export type Comparison = {
  label:string; daily:boolean; period:{start:Date;end:Date}; base:AggregatedData|null; rows:DataRow[];
};
export type AnalysisData = {
  grain?:import('../types').PeriodMode;
  mode?:import('../types').PeriodMode;
  basis?:{changed:number;ambiguous:number;unmatched:number;original:(r:DataRow)=>DataRow};
  current:AggregatedData; currentRows:DataRow[]; comparable:DataRow[]; yearRows:DataRow[];
  comparison:Comparison[]; stockDate?:string|null; dayCount:number; target:AggregatedData;
  elapsedTarget:AggregatedData|null; through:Date|null; hasCoverage:boolean;
};
export type Measure = 'gross_profit'|'sales_amount'|'sales_quantity'|'ad_spend';
export const measures = {gross_profit:'毛利额',sales_amount:'销售额',sales_quantity:'销量',ad_spend:'广告费'} as const;
type Entity = Pick<DataRow,'shop_name'|'country'|'child_asin'|'parent_asin'|'manager'|'brand'|'sub_category'>;
const clean = (s:string) => !s || ['Unknown','—','-','未知','未分配','__UNASSIGNED__'].includes(s.trim()) ? '' : s.trim();
export function identity(r:Entity, dimension:Dimension) {
  const v=clean(r[dimension]);
  if(dimension==='child_asin') return productKey(r);
  if(dimension==='parent_asin') return v || (clean(r.child_asin) ? '单品 · '+r.child_asin : '未分配');
  return v || '未分配';
}

export function change(actual:number|null, base:number|null, days=1, baseDays=1) {
  if(actual==null || base==null || !days || !baseDays || !Number.isFinite(actual+base)) return null;
  const before=base/baseDays, current=actual/days;
  return {delta:current-before,rate:before===0?null:(current-before)/Math.abs(before),before,current};
}
export function progress(value:number|null, plan:number|null) {
  return {gap:value==null || plan==null ? null : value-plan,
    rate:value==null || plan==null || plan<=0 ? null : value/plan};
}

export function planConflicts(plan:TargetRow[],key:Measure,from:string,to:string) {
  const field=(key+'_target') as keyof TargetRow;
  const groups=new Map<string,{label:string;children:Set<string>;parent:boolean;duplicate:boolean}>();
  for(const row of plan){
    if(row.month<from.slice(0,7)||row.month>to.slice(0,7)||!row[field])continue;
    const parent=clean(row.parent_asin),child=clean(row.child_asin);
    const id=JSON.stringify([row.month,row.country,row.shop_name,parent]);
    const g=groups.get(id)??{label:[row.month,row.country,row.shop_name,parent||'无父体'].join(' · '),children:new Set<string>(),parent:false,duplicate:false};
    const k=child||JSON.stringify([row.manager,row.brand,row.sub_category,row.product_name]);
    if(g.children.has(k))g.duplicate=true;
    if(!child&&parent)g.parent=true;
    g.children.add(k);
    groups.set(id,g);
  }
  return [...groups.values()].filter(g=>g.duplicate||g.parent&&[...g.children].some(k=>!k.startsWith('[')))
    .map(g=>g.label+(g.duplicate?' · 多行目标':' · 父子层级重叠'));
}
export function targetValue(plan:TargetRow[], key:Measure, from:string, to:string,original=false) {
  if(!from || !to || from>to || !plan.length) return null;
  const field = (key+'_target') as 'gross_profit_target'|'sales_amount_target'|'sales_quantity_target'|'ad_spend_target';
  const amounts=new Map<string,number>();
  if(!original && plan.length>1 && planConflicts(plan,key,from,to).length)return null;
  for(const row of plan){
    if(row.month<from.slice(0,7)||row.month>to.slice(0,7))continue;
    const v=row[field];
    if(!Number.isFinite(v))return null;
    amounts.set(row.month,(amounts.get(row.month)||0)+v);
  }
  let sum=0;
  for(let cursor=from;cursor<=to;){
    const month=cursor.slice(0,7), amount=amounts.get(month);
    if(amount==null)return null;
    const [y,m,d]=cursor.split('-').map(Number);
    const days=new Date(Date.UTC(y,m,0)).getUTCDate();
    const last=month===to.slice(0,7)?Number(to.slice(8)):days;
    sum+=amount*(last-d+1)/days;
    cursor=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10);
  }
  return sum;
}

export function comparisonAt(actual:number|null, base:number|null, c:Comparison, days:number) {
  if(!c.base || days<=0)return null;
  const span=Math.round((c.period.end.getTime()-c.period.start.getTime())/86400000)+1;
  return change(actual,base,c.daily?days:1,c.daily?span:1);
}
type Bucket={id:string; name:string; current:DataRow[]; previous:DataRow[]; annual:DataRow[]; plans:TargetRow[]};
export const sumRows=(rows:Pick<DataRow,Measure|'missing_fields'>[],field:Measure)=>rows.length && rows.every(r=>Number.isFinite(r[field])&&!r.missing_fields?.includes(field))?rows.reduce((s,r)=>s+r[field],0):null;
export function summaryRows(data:AnalysisData,targets:TargetRow[],start:string,finish:string,end:string) {
  return Object.fromEntries((Object.keys(measures) as Measure[]).map(k=>{
    const actual=sumRows(data.currentRows,k);
    return [k,{actual,conflicts:planConflicts(targets,k,start,finish),
      total:targetValue(targets,k,start,finish,true),
      expected:data.hasCoverage?targetValue(targets,k,start,end,true):null,
      changes:data.comparison.map(c=>comparisonAt(actual,sumRows(c.rows,k),c,data.dayCount))
    }] as const;
  }));
}
export function breakdown(data:AnalysisData, targets:TargetRow[], by:Dimension, field:Measure, start:string, end:string, parent?:{by:Dimension;id:string}) {
  const buckets=new Map<string,Bucket>();
  const aliases=new Map<string,string|null>();
  const byName=(r:Entity)=>JSON.stringify([r.country,r.shop_name,r.child_asin]);
  function collect(r:Entity,plan=false) {
    if(parent && identity(r,parent.by)!==parent.id)return;
    if(by==='child_asin' && (!clean(r.child_asin)||!clean(r.shop_name)||!clean(r.country)))return;
    let id=identity(r,by);
    if(by==='child_asin'){
      const alias=byName(r);
      if(plan) id=aliases.get(alias)??id;
      else aliases.set(alias,aliases.has(alias)&&aliases.get(alias)!==id?null:id);
    }
    let b=buckets.get(id);
    if(!b){
      b={id,name:by==='child_asin'?r.child_asin:id,current:[],previous:[],annual:[],plans:[]};
      buckets.set(id,b);
    }
    return b;
  }
  for(const r of data.currentRows)collect(r)?.current.push(r);
  for(const r of data.comparison[0].rows)collect(r)?.previous.push(r);
  for(const r of data.comparison[1].rows)collect(r)?.annual.push(r);
  for(const t of targets)collect(t,true)?.plans.push(t);
  return [...buckets.values()].map(b=>{
    const actual=sumRows(b.current,field);
    const base=sumRows(b.previous,field),year=sumRows(b.annual,field);
    const plan=data.hasCoverage && b.id!=='未分配'?targetValue(b.plans,field,start,end):null;
    const prior=comparisonAt(actual,base,data.comparison[0],data.dayCount);
    const annual=comparisonAt(actual,year,data.comparison[1],data.dayCount);
    const row=b.current.at(-1)||b.previous.at(-1)||b.annual.at(-1);
    const conflict=plan==null&&b.plans.length>1&&planConflicts(b.plans,field,start,end).length>0;
    const status=conflict?'目标待核':actual==null?(base!=null?'本期缺记录':year!=null?'仅同比期':'仅目标'):
      b.current.every(r=>r.sessions_status==='cost_only')?'仅成本':
      b.current.every(r=>r.sales_quantity===0)?'零销量':base==null&&data.comparison[0].base?'上期缺记录':'';
    return {...b,row,actual,base,year,plan,prior,annualChange:annual,status,...progress(actual,plan)};
  });
}
export type Contribution=ReturnType<typeof breakdown>[number];
export function reconcile(groups:Contribution[], net:number|null) {
  let loss=0,gain=0,unmatched=0;
  for(const g of groups){
    if(!g.prior){if(g.actual!=null || g.base!=null)unmatched++;continue;}
    loss+=Math.min(0,g.prior.delta);gain+=Math.max(0,g.prior.delta);
  }
  return {loss,gain,unmatched,balance:net==null?null:net-loss-gain};
}

const costs = {procurement_cost:'采购',first_mile_cost:'头程',fba_fee:'履约',platform_commission:'佣金',
  ad_spend:'广告',storage_fee:'仓储',refund_cost:'退款'} as const;
export function profitDrivers(now:DataRow[], previous:DataRow[]) {
  if(!now.length || !previous.length)return null;
  if([...now,...previous].some(r=>['gross_profit','sales_quantity'].some(k=>r.missing_fields?.includes(k))))return null;
  const part=(rows:DataRow[],field:keyof DataRow)=> rows.reduce((s,r)=>s+Number(r[field]??0),0);
  const active=(rows:DataRow[])=>rows.filter(r=>r.sessions_status!=='cost_only');
  const a=active(previous),b=active(now);
  const q0=part(a,'sales_quantity'),q1=part(b,'sales_quantity');
  const delta=part(now,'gross_profit')-part(previous,'gross_profit');
  const base=part(a,'gross_profit'),actual=part(b,'gross_profit');
  const costOnly=delta-(actual-base);
  if(q0<=0 || q1<=0)return {delta,costOnly,unallocated:actual-base,bridge:null};
  const u0=base/q0,u1=actual/q1;
  const volume=(q1-q0)*u0,unit=q1*(u1-u0);
  const effect=(field:keyof DataRow)=>q1*(part(b,field)/q1-part(a,field)/q0);
  const pieces=[{name:'成交均价',amount:effect('sales_amount')}];
  if([...a,...b].some(r=>r.missing_fields?.includes('sales_amount')))pieces.pop();
  for(const [field,name] of Object.entries(costs)){
    if([...a,...b].some(r=>!Number.isFinite(r[field])||r.missing_fields?.includes(field)||(field==='ad_spend'&&r.ads_missing)))continue;
    pieces.push({name,amount:-effect(field as keyof DataRow)});
  }
  const rest=unit-pieces.reduce((s,v)=>s+v.amount,0);
  pieces.push({name:'其他与口径差',amount:rest});
  return {delta,costOnly,unallocated:0,bridge:{q0,q1,u0,u1,volume,unit,pieces:pieces.sort((x,y)=>Math.abs(y.amount)-Math.abs(x.amount))}};
}

// Preserve each variant's own baseline when the sales mix changes.
export function groupProfitDrivers(group:Pick<Contribution,'current'|'previous'> & {prior:{delta:number}|null},daily:boolean) {
  if(daily || !group.prior)return null;
  const pairs=new Map<string,{now:DataRow[];before:DataRow[]}>();
  const add=(r:DataRow,side:'now'|'before')=>{
    if(!clean(r.child_asin)||!clean(r.country)||!(r.sid||clean(r.shop_name)))return;
    const id=productKey(r);
    if(!pairs.has(id))pairs.set(id,{now:[],before:[]});
    pairs.get(id)[side].push(r);
  };
  group.current.forEach(r=>add(r,'now'));
  group.previous.forEach(r=>add(r,'before'));
  let volume=0,unit=0,costOnly=0,comparable=0,unallocated=0,oneSided=0;
  for(const {now,before} of pairs.values()){
    const d=profitDrivers(now,before);
    if(!d){oneSided++;continue}
    costOnly+=d.costOnly;
    if(!d.bridge){unallocated+=d.unallocated;continue}
    comparable++;
    volume+=d.bridge.volume;
    unit+=d.bridge.unit;
  }
  const balance=group.prior.delta-volume-unit-costOnly-unallocated;
  return {volume:comparable?volume:null,unit:comparable?unit:null,costOnly,unallocated,balance,comparable,oneSided};
}

type Factors = {name:string;before:number;after:number}[];
export function substitute(factors:Factors) {
  if(!factors.length||factors.some(f=>!Number.isFinite(f.before)||!Number.isFinite(f.after)))return [];
  const product=(n:number)=>factors.reduce((v,f,i)=>v*(i<n?f.after:f.before),1);
  return factors.map((f,i)=>({...f,amount:product(i+1)-product(i)}));
}
export function orderBridge(before:{orders:number;sessions:number},after:{orders:number;sessions:number}){
  if(!(before.sessions>0 && after.sessions>0))return null;
  const volume=(after.sessions-before.sessions)*before.orders/before.sessions;
  return {volume,conversion:after.orders-before.orders-volume,delta:after.orders-before.orders};
}
