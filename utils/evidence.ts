import type {ActionItem,DataRow,ProcessDay,SearchTermRow,RefundRow,ReviewRow} from '../types';
export function speed(days:ProcessDay[],end:string,span:number) {
  const from=Date.parse(end)-(span-1)*86400000;
  const series=days.filter(d=>Date.parse(d.date)>=from&&d.date<=end);
  if(series.length!==span || new Set(series.map(d=>d.date)).size!==span ||
    series.some(d=>d.sessions_status==='cost_only'||!Number.isFinite(d.sales_quantity)))return null;
  return series.reduce((s,d)=>s+d.sales_quantity,0)/span;
}
export function matchedTerms(terms:SearchTermRow[],r:DataRow,from:string,to:string){
  return terms.filter(t=>r.child_asin && t.advertised_asin?.toUpperCase()===r.child_asin.toUpperCase() &&
    (t.sid&&r.sid?String(t.sid)===String(r.sid):t.shop_name&&t.shop_name===r.shop_name&&t.country===r.country)&&
    (!t.country||t.country===r.country)&&t.date>=from&&t.date<=to&&t.currency?.toUpperCase()===(r.currency||'USD'))
    .sort((a,b)=>b.spend-a.spend);
}
export function experience(r:DataRow,refunds:RefundRow[],reviews:ReviewRow[],from:string,to:string){
  const matches=(t:ReviewRow|RefundRow)=>r.child_asin&&r.country&&t.asin===r.child_asin&&t.country===r.country&&
      t.date>=from&&t.date<=to;
  const reasons=new Map<string,number>();
  const items=refunds.filter(matches);
  for(const item of items) {
    const reason=item.reason||'未注明';
    reasons.set(reason,(reasons.get(reason)||0)+item.quantity);
  }
  const unique=new Map<string,ReviewRow>();
  for(const row of reviews.filter(matches)){
    const id=row.review_link||JSON.stringify([row.date,row.title,row.rating,row.content]);
    unique.set(id,row);
  }
  return {items,reasons:[...reasons].sort((a,b)=>b[1]-a[1]),reviews:[...unique.values()].sort((a,b)=>a.rating-b.rating)};
}
export type Limits={budget?:number;minimum?:number};
export type Journal={limits?:Record<string,Limits>;stage?:string; launch?:string; budget?:number; minimum?:number; eta?:string; lead?:number;
  entries:{day:string;kind:string;note:string;expires?:string}[]};
export const periodKey=(start:string,end:string,version:string)=>JSON.stringify([start,end,version]);
export function periodJournal(j:Journal,start:string,end:string,version:string):Journal{
  const limits=j.limits?.[periodKey(start,end,version)];
  return {...j,budget:limits?.budget,minimum:limits?.minimum};
}
export function readJournal(key:string):Journal {
  try{
    const j=JSON.parse(localStorage.getItem('telos-journal-v1:'+key)||'null');
    if(Array.isArray(j?.entries))return j;
  }catch{}
  return {entries:[]};
}
export function checkpoint(b:ActionItem['baseline'],current:{start:string;days:number;corrected:boolean;source:string;present:boolean}) {
  if(!b)return '原记录没有可比基线';
  if(!current.present)return '本期缺商品记录';
  if(b.source!==current.source||b.corrected!==current.corrected)return '数据来源或毛利口径不同';
  if(!b.days||current.days!==b.days)return '需要相同天数的完整数据';
  if(current.start<=b.end)return '请切换到基线之后的复查区间';
  return '';
}
export function firstBreak(days:ProcessDay[],start="") {
  const sorted=days.slice().sort((a,b)=>a.date.localeCompare(b.date));
  const complete=(r:ProcessDay)=>r.sessions_status==='reported'&&r.sessions>0&&r.order_quantity!=null;
  for(const row of sorted){
    if(row.date<start)continue;
    const prior=sorted.find(r=>Date.parse(r.date)===Date.parse(row.date)-7*86400000);
    if(!prior||!complete(prior)||!complete(row)||prior.sessions<60||row.sessions<60||prior.order_quantity<5)continue;
    const a=prior.order_quantity/prior.sessions,b=row.order_quantity/row.sessions;
    if(a-b>=.02 && b<=.7*a)return {date:row.date,baseline:prior.date,a,b};
  }
  return null;
}

export function launchEvidence(days:ProcessDay[],launch:string,end:string){
  if(!launch||launch>end)return null;
  const scope=days.filter(d=>d.date>=launch&&d.date<=end).sort((a,b)=>a.date.localeCompare(b.date));
  if(scope.length!==(Date.parse(end)-Date.parse(launch))/86400000+1||
    scope.some((d,i)=>Date.parse(d.date)!==Date.parse(launch)+i*86400000||!Number.isFinite(d.sales_quantity)))return null;
  const spend=scope.every(d=>!d.ads_missing&&Number.isFinite(d.ad_spend))?scope.reduce((v,d)=>v+d.ad_spend,0):null;
  return {units:scope.reduce((v,d)=>v+d.sales_quantity,0),first:scope.find(d=>d.sales_quantity>0)?.date,spend};
}
