import type {Diagnosis} from './signals';
import type {InventoryRow, RefundRow, ReviewRow} from '../types';
import {experience,speed} from './evidence';

export type Sources={inventory?:InventoryRow[]; refunds?:RefundRow[]; reviews?:ReviewRow[]};
function index<T extends {country?:string;asin:string}>(rows:T[]) {
    const grouped=new Map<string,T[]>();
    for (const r of rows) {
        if(!r.country||!r.asin)continue;
        const k=JSON.stringify([r.country,r.asin]);
        if(!grouped.has(k))grouped.set(k,[]);
        grouped.get(k).push(r);
    }
    return (key:string)=>grouped.get(key)??[];
}
export function productFacts({inventory=[],refunds=[],reviews=[]}:Sources,start:string,end:string,stockDate?:string){
    const stock=index(inventory),returns=index(refunds),comments=index(reviews);
    return (p:Diagnosis)=>{
        const r=p.row;
        const id=JSON.stringify([r.country,r.child_asin]);
        const preceding=p.previousRows.flatMap(row=>row.sessions_status==='cost_only'||row.traffic_conflict?
            []:row.processDays??(row.granularity==='day'?[row]:[]));
        const history=p.conflict?[]:[...preceding,...p.days];
        const weekly=speed(history,end,7),monthly=speed(history,end,28);
        const pooled=!!r.stockPools?.length;
        const qty=p.now.samples&&!r.stock_missing&&r.fba_sellable_qty>=0?r.fba_sellable_qty:null;
        const cover=(rate:number|null)=>!pooled&&qty!=null&&rate>0?qty/rate:null;
        const warehouses=stockDate&&r.shop_name&&r.shop_name!=='Unknown'?
            stock(id).filter(t=>t.shop_name===r.shop_name):[];
        const total=(fn:(t:InventoryRow)=>number)=>{
            const numbers=warehouses.map(fn);
            return !pooled&&numbers.length&&numbers.every(Number.isFinite)?numbers.reduce((a,b)=>a+b,0):null;
        };
        const {items,reasons,reviews:unique}=experience(r,returns(id),comments(id),start,end);
        const rated=unique.filter(t=>t.rating>=1&&t.rating<=5);
        return {
            qty,weekly,monthly,cover7:cover(weekly),cover28:cover(monthly),pooled,
            shipped:total(t=>t.fba_inbound_shipped_qty),receiving:total(t=>t.fba_inbound_receiving_qty),
            aged:total(t=>t.age_181_270_cost+t.age_271_330_cost+t.age_331_365_cost+t.age_365_plus_cost),
            units:items.length&&items.every(t=>Number.isFinite(t.quantity))?items.reduce((v,t)=>v+t.quantity,0):null,
            reason:reasons[0]?.[0],rated:rated.length||null,low:rated.length?rated.filter(t=>t.rating<=3).length:null,
        };
    };
}
