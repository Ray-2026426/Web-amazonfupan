import type {DataRow, TargetRow, PeriodMode} from '../types';
import {formatDate, type ScopedRow} from '../utils';
import {breakdown, identity, comparisonAt, sumRows, targetValue, planConflicts, measures,
    type AnalysisData, type Measure} from './contribution';

export const indicators = {
    sales_amount:'销售额', sales_quantity:'销量', gross_profit:'毛利额', gross_margin:'毛利率', ad_share:'广告占比'
};
export type Indicator = keyof typeof indicators;
export const keys = Object.keys(indicators) as Indicator[];
export const lenses = {
    overall:'整体', brand:'品牌', category:'二级类目', shop:'店铺', manager:'负责人', categorySite:'二级类目 × 站点', siteParent:'站点 × 父体'
};
export type Lens = keyof typeof lenses|'variant';
const axes = {
    overall:['country'], brand:['brand'], category:['sub_category'], shop:['shop_name'], manager:['manager'],
    categorySite:['sub_category','country'], siteParent:['country','parent_asin']
} as const;
export type TrendRow = ScopedRow & Pick<DataRow,Measure|'missing_fields'|'granularity'|'fba_international_fee'>;
export const isRatio = (k:Indicator)=> k==='gross_margin'||k==='ad_share';
const fields = Object.keys(measures) as Measure[];
type Values = Record<Indicator,number|null>;
function values(read:(k:Measure)=>number|null):Values {
    const sales = read('sales_amount'), profit = read('gross_profit'), ads = read('ad_spend');
    return {
        sales_amount:sales, sales_quantity:read('sales_quantity'), gross_profit:profit,
        gross_margin:sales>0 && profit!=null ? profit/sales : null,
        ad_share:sales>0 && ads!=null ? ads/sales : null
    };
}
const actuals = (rows:TrendRow[])=>values(k=>sumRows(rows,k));
function plans(rows:TargetRow[],start:string,end:string) {
    return values(k=>targetValue(rows,k,start,end,true));
}
export function attainment(k:Indicator, actual:number|null, target:number|null) {
    if (actual==null || !(target>0)) return null;
    if (k==='ad_share') return actual>0 ? target/actual : null;
    return actual/target;
}

type Bucket = {
    id:string; parts:string[]; name:string; current:DataRow[]; bases:DataRow[][]; targets:TargetRow[];
};
const bucket = (parts:string[],count:number):Bucket=>({
    id:JSON.stringify(parts),parts,name:parts.join(' · '),current:[],bases:Array.from({length:count},()=>[]),targets:[]
});
const partsFor = (row:TrendRow|TargetRow,lens:keyof typeof lenses)=>axes[lens].map(by=>identity(row,by));
export const inGroup = (row:TrendRow,lens:keyof typeof lenses,id:string)=>!id||JSON.stringify(partsFor(row,lens))===id;
const knownAsin = (value?:string) => {
    const text = (value || '').trim();
    return text && !['Unknown','—','-','未知','未分配'].includes(text) ? text : '';
};
/** 分组分析只在父体、子体列表取商品图；父体没有独立主图时，后续用代表子体图。 */
export function cockpitImage(group:{current:DataRow[];bases:DataRow[][]}, lens:Lens) {
    if (lens !== 'variant' && lens !== 'siteParent') return null;
    const row = group.current.find(r => r.sessions_status !== 'cost_only') || group.current.at(-1)
        || group.bases.find(rows => rows.length)?.at(-1);
    if (!row) return null;
    const child = knownAsin(row.child_asin), parent = knownAsin(row.parent_asin);
    const asin = lens === 'variant' ? child : (parent && parent !== child ? parent : child || parent);
    return asin ? {asin, name: row.product_name} : null;
}

function summarize(group:Bucket,data:AnalysisData,start:string,finish:string) {
    const end=data.through?formatDate(data.through):'';
    const actual=actuals(group.current), bases=group.bases.map(actuals);
    const targets=group.parts.includes('未分配')?[]:group.targets;
    // 驾驶台与同一范围的全局筛选一致，冲突时明确标记暂算，贡献明细仍执行严格校验。
    const conflicts=[...new Set(fields.flatMap(k=>planConflicts(targets,k,start,finish)))];
    const full=plans(targets,start,finish);
    const pace=end===finish?full:plans(targets,start,end);
    const stats=Object.fromEntries(keys.map(k=>{
        const changes=data.comparison.map((c,i)=>{
            if (!data.hasCoverage) return null;
            // 比率始终基于各期的合计，归档回退日均仅适用于数量和金额。
            const v=comparisonAt(actual[k],bases[i][k],isRatio(k)?{...c,daily:false}:c,data.dayCount);
            return v && {...v,display:isRatio(k)?v.delta:v.rate};
        });
        return [k,{actual:actual[k],full:full[k],pace:pace[k],changes}];
    })) as Record<Indicator,{actual:number|null;full:number|null;pace:number|null;
        changes:({delta:number;rate:number|null;display:number|null;before:number;current:number}|null)[]}>;
    return {...group,stats,conflicts};
}
export type Group = ReturnType<typeof summarize>;
export function cockpit(data:AnalysisData,targets:TargetRow[],start:string,finish:string,lens:Lens) {
    const all={...bucket([],data.comparison.length),current:data.currentRows,bases:data.comparison.map(c=>c.rows),targets};
    const total=summarize(all,data,start,finish);
    if(lens==='variant'){
        const children=breakdown(data,targets,'child_asin','sales_amount',start,finish);
        return {total,groups:children.map(g=>summarize({
            id:g.id,name:g.name,parts:[g.name],current:g.current,bases:[g.previous,g.annual],targets:g.plans
        },data,start,finish))};
    }
    const dimension=lens;
    const groups=new Map<string,Bucket>();
    function collect(r:DataRow|TargetRow){
        const parts=partsFor(r,dimension), id=JSON.stringify(parts);
        if (!groups.has(id)) groups.set(id,bucket(parts,data.comparison.length));
        return groups.get(id)!;
    }
    for(const row of data.currentRows) collect(row).current.push(row);
    data.comparison.forEach((c,i)=>{for(const r of c.rows) collect(r).bases[i].push(r)});
    for(const t of targets) collect(t).targets.push(t);
    return {
        total,
        groups:[...groups.values()].map(g=>summarize(g,data,start,finish)),
    };
}

const iso = (n:number)=>new Date(n).toISOString().slice(0,10);
export const shift = (date:string,days:number)=>iso(Date.parse(date)+days*86400000);
export function trendWindow(data:AnalysisData, start:string,cloud:boolean) {
    const end=data.through?formatDate(data.through):'';
    const grain=data.currentRows.some(r=>r.granularity==='month')?'month':data.grain||data.currentRows[0]?.granularity||'month';
    const single=grain==='month'?start.slice(0,7)===end.slice(0,7):grain==='week'?end<=shift(start,6):start===end;
    if (single && end && cloud) return {from:start===end?shift(end,-13):start,end,grain:'day' as const,extra:true};
    if (single && end && grain!=='day') {
        const [y,m]=start.split('-').map(Number);
        const from=grain==='month'?iso(Date.UTC(y,m-6,1)):shift(start,-49);
        return {from,end,grain,extra:true};
    }
    return {from:start,end,grain,extra:false};
}

export function series(rows:TrendRow[],targets:TargetRow[],from:string,to:string,grain:PeriodMode,key:Indicator) {
    const bins=new Map<string,TrendRow[]>();
    const dateKey=(d:string)=>grain==='month'?d.slice(0,7):grain==='week'?shift(d,-new Date(d).getUTCDay()):d;
    const cache=new Map<string,TrendRow[]>();
    for (const r of rows) {
        if (r.date<from || r.date>to) continue;
        if (!cache.has(r.date)) {
            const k=dateKey(r.date);
            if (!bins.has(k)) bins.set(k,[]);
            cache.set(r.date,bins.get(k)!);
        }
        cache.get(r.date)!.push(r);
    }
    const result:{from:string;to:string;actual:number|null;target:number|null}[]=[];
    // 没有该期记录时保留断点。首尾不足一周或一月时仅分摊实际覆盖的天数。
    for (let cursor=from;cursor && cursor<=to;) {
        const k=dateKey(cursor);
        const [y,m]=cursor.split('-').map(Number);
        const next=grain==='month'?iso(Date.UTC(y,m,1)):grain==='week'?shift(k,7):shift(cursor,1);
        const last=next>to?to:shift(next,-1);
        const actual=actuals(bins.get(k)||[])[key];
        const target=plans(targets,cursor,last)[key];
        result.push({from:cursor,to:last,actual,target});
        cursor=next;
    }
    return result;
}
export type Point = ReturnType<typeof series>[number];
