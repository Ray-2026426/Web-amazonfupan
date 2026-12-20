import type {DataRow} from '../types';
import type {TrendRow} from './cockpit';
import {identity,sumRows} from './contribution';
import {divide,parentParts} from './deskAnalysis';
import {productKey} from './workbench';
import {stockHealth} from './stockDashboard';

export const unassigned='未分配';
export function owners(manager:string){
    const names=[...new Set((manager||'').split(/[,，、;；/]+/).map(s=>s.trim())
        .filter(s=>s&&!/^(unknown|未归属|未分配|未知|__UNASSIGNED__|—|-)$/i.test(s)))];
    return names.length?names:[unassigned];
}
const listed=(r:DataRow)=>r.sessions_status!=='cost_only'&&r.child_asin&&!['-','—','Unknown','__UNASSIGNED__'].includes(r.child_asin);
export function teamAnalysis(rows:DataRow[],days:number){
    const portfolios=new Map<string,DataRow[]>(),latest=new Map<string,DataRow>();
    let sharedRows=0;
    for(const r of rows){
        const names=owners(r.manager);
        if(names.length>1)sharedRows++;
        if(listed(r)){
            const key=productKey(r);
            if(!latest.has(key)||latest.get(key).date<r.date)latest.set(key,r);
        }
        for(const name of names){
            if(!portfolios.has(name))portfolios.set(name,[]);
            portfolios.get(name).push(names.length===1?r:{...r,sales_amount:r.sales_amount/names.length,
                gross_profit:r.gross_profit/names.length,ad_spend:r.ad_spend/names.length,sales_quantity:r.sales_quantity/names.length});
        }
    }
    const revenue=sumRows(rows,'sales_amount');
    const people=[...portfolios].map(([name,items])=>{
        const products=items.filter(listed);
        const ids=new Set(products.map(productKey));
        const active=new Set(products.filter(r=>r.sales_quantity>0).map(productKey)).size;
        const parents=new Set(products.map(r=>JSON.stringify(parentParts(r)))).size;
        const sales=sumRows(items,'sales_amount'),profit=sumRows(items,'gross_profit'),spend=sumRows(items,'ad_spend');
        return {id:name,name,items,sales,profit,spend,parents,active,count:ids.size,
            stores:new Set(products.map(r=>JSON.stringify([r.country,r.sid||identity(r,'shop_name')]))).size,
            margin:divide(profit,sales),tacos:divide(spend,sales),share:divide(sales,revenue),rate:divide(active,ids.size),
            perSku:divide(sales,ids.size),profitPerSku:divide(profit,ids.size)};
    }).sort((a,b)=>(b.sales??-Infinity)-(a.sales??-Infinity));
    const assigned=people.filter(p=>p.name!==unassigned),selling=assigned.filter(p=>p.sales>0);
    const snapshot=[...latest.values()];
    const vacant=snapshot.filter(r=>owners(r.manager)[0]===unassigned),shared=snapshot.filter(r=>owners(r.manager).length>1);
    const unownedStock=stockHealth(vacant,days);
    return {people,assigned,selling,sharedRows,revenue,shared,vacant,unownedStock,count:snapshot.length,
        perPerson:revenue==null?null:divide(selling.reduce((s,p)=>s+p.sales,0),selling.length),
        topTwo:divide(selling.slice(0,2).reduce((s,p)=>s+p.sales,0),revenue)};
}

export function teamTrend(rows:TrendRow[]){
    const trend=new Map<string,Map<string,number>>(),missing=new Set<string>();
    for(const r of rows){
        if(!trend.has(r.date))trend.set(r.date,new Map());
        const sums=trend.get(r.date);
        if(!Number.isFinite(r.sales_amount)||r.missing_fields?.includes('sales_amount')){missing.add(r.date);continue}
        const names=owners(r.manager);
        for(const name of names)sums.set(name,(sums.get(name)||0)+r.sales_amount/names.length);
    }
    return [...trend].sort(([a],[b])=>a.localeCompare(b)).map(([date,values])=>({date,values,missing:missing.has(date)}));
}
