import type { DataRow, PeriodMode, ProcessDay } from '../types';

type Visit = ProcessDay & Pick<DataRow,'date'|'shop_name'|'country'|'child_asin'|'sales_quantity'|'sessions'|'sessions_status'|'page_views'|'bsr_category'|'bsr_rank'|'sub_rank_category'|'sub_rank'|'rank_date'>;
export type TrafficPack = { source:'lingxing-mcp'; rows:Visit[] };
const identity = (r: Visit) => JSON.stringify([r.shop_name,r.country,r.child_asin]);
const calendar = (s:string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const step = (date:string,days:number) => new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);

export function trafficIndex(pack:TrafficPack) {
    if(pack?.source!=='lingxing-mcp'||!Array.isArray(pack.rows)||!pack.rows.length||pack.rows.length>250000) throw Error('需要领星 MCP 日明细补数文件');
    const map=new Map<string,Map<string,Visit>>();
    for(const [i,r] of pack.rows.entries()){
        if(!r || !calendar(r.date) || [r.shop_name,r.country,r.child_asin].some(v=>typeof v!=='string'||!v.trim()) ||
            [r.sessions,r.sales_quantity].some(v=>!Number.isSafeInteger(v)||v<0) ||
            [r.page_views,r.bsr_rank,r.sub_rank,r.order_quantity,r.review_count,r.impressions,r.clicks,r.ad_orders].some(v=>v!=null&&(!Number.isSafeInteger(v)||v<0)) ||
            (r.ads_missing!=null && typeof r.ads_missing!=='boolean') ||
            [r.rating,r.ad_spend,r.ad_sales].some(v=>v!=null&&(!Number.isFinite(v)||v<0)) || (r.rating??0)>5 ||
            [r.bsr_category,r.sub_rank_category].some(v=>v!=null&&typeof v!=='string') ||
            (r.rank_date && r.rank_date!==r.date) || !['pending','missing','reported'].includes(r.sessions_status)){
            throw Error('第 '+(i+1)+' 行数据无效');
        }
        const key=identity(r);
        if(!map.has(key))map.set(key,new Map());
        if(map.get(key).has(r.date))throw Error('第 '+(i+1)+' 行店铺、站点、ASIN 和日期重复');
        map.get(key).set(r.date,r);
    }
    return map;
}

// 仅更新完整覆盖且销量一致的区间。不同周期不拆分、不外推，成交和成本保留原值。
export function enrichTraffic(rows:DataRow[], index:ReturnType<typeof trafficIndex> | null, mode:PeriodMode, cutoff:string) {
    if(!index || !calendar(cutoff))return rows;
    const starts=new Set<string>();
    for(const days of index.values())for(const date of days.keys())starts.add(date);
    return rows.map(row=>{
        if(!starts.has(row.date))return row;
        const daily=index.get(identity(row));
        if(!daily || !daily.has(row.date) || row.date>cutoff || row.sessions_status==='cost_only')return row;
        const granularity=row.granularity||mode;
        const d=new Date(row.date+'T00:00:00Z');
        const naturalEnd=granularity==='day'?row.date:granularity==='week'?step(row.date,6):
            new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).toISOString().slice(0,10);
        const end=naturalEnd<cutoff?naturalEnd:cutoff;
        let sessions=0, units=0, views=0, complete=true, reported=true, viewsComplete=true;
        let first:Visit|undefined, last:Visit|undefined, firstSub:Visit|undefined, lastSub:Visit|undefined;
        const days:ProcessDay[]=[];
        for(let day=row.date;day<=end;day=step(day,1)){
            const r=daily.get(day);
            if(!r)return row;
            days.push(r);
            sessions+=r.sessions; units+=r.sales_quantity;
            reported &&= r.sessions_status!=='missing';
            complete &&= r.sessions_status==='reported' && !(r.sales_quantity>0 && !r.sessions);
            views+=r.page_views??0;viewsComplete &&=r.page_views!=null;
            if(r.bsr_rank){first??=r;last=r;}
            if(r.sub_rank){firstSub??=r;lastSub=r;}
        }
        if(units!==row.sales_quantity)return {...row,traffic_conflict:true};
        const result:DataRow={...row,traffic_source:'lingxing-mcp',processDays:days};
        if(row.order_quantity==null && days.every(r=>r.order_quantity!=null))
            result.order_quantity=days.reduce((s,r)=>s+r.order_quantity!,0);
        const snapshot=days[days.length-1];
        if(!row.rating && snapshot.rating){
            result.rating=snapshot.rating;
            result.review_count=snapshot.review_count??0;
        }
        if(reported){result.sessions=sessions;result.sessions_status=complete?'reported':'pending';}
        else if(!row.sessions)result.sessions_status='pending';
        if(viewsComplete)result.page_views=views;
        if(last){
            result.bsr_category=last.bsr_category;result.bsr_rank=last.bsr_rank;
            result.rank_date=last.date;
            result.rank_change=first!==last && first.bsr_rank && last.bsr_rank && first.bsr_category && first.bsr_category===last.bsr_category ? first.bsr_rank-last.bsr_rank:undefined;
        }
        if(lastSub){
            result.sub_rank_category=lastSub.sub_rank_category;result.sub_rank=lastSub.sub_rank;
            result.sub_rank_date=lastSub.date;
            result.sub_rank_change=firstSub!==lastSub && firstSub.sub_rank_category && firstSub.sub_rank_category===lastSub.sub_rank_category ? firstSub.sub_rank-lastSub.sub_rank:undefined;
        }
        return result;
    });
}
