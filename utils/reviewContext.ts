import type {InventoryRow,TargetRow} from '../types';
import {breakdown,measures,profitDrivers,progress,summaryRows,type AnalysisData,type Dimension,type Measure} from './contribution';
import {productList} from './workbench';
import {diagnose} from './signals';
import {formatDate} from '../utils';

type Context = {data: AnalysisData & {invRows:InventoryRow[]}; targets:TargetRow[];start:string;finish:string;version:string};
const fields=Object.keys(measures) as Measure[];
const name=(v?:string)=>v?.slice(0,80);
const round=(_key:string,value:unknown)=>typeof value==='number'?Number(value.toFixed(6)):value;

// Only aggregate, whitelisted values enter the advisor. No order, buyer, journal or action payloads.
export function reviewContext({data,targets,start,finish,version}:Context) {
    if(!data?.currentRows.length)return '本期缺少业绩记录，请先核对数据范围。';
    const end=data.through?formatDate(data.through):'';
    const summary=summaryRows(data,targets,start,finish,end);
    const group=(by:Dimension)=>breakdown(data,targets,by,'gross_profit',start,end);
    const rank=(by:Dimension,limit:number)=>group(by).filter(g=>g.current.length).map(g=>{
        const sales=g.current.reduce((v,r)=>v+r.sales_amount,0);
        const spend=g.current.reduce((v,r)=>v+r.ad_spend,0);
        return [name(g.name),sales,g.actual,sales>0&&g.actual!=null?g.actual/sales:null,spend,g.plan,g.gap,g.rate,g.prior?.delta,g.annualChange?.delta,g.status];
    }).sort((a,b)=>Number(b[1])-Number(a[1])).slice(0,limit);
    const products=group('child_asin').filter(g=>g.current.length);
    const drops=products.filter(g=>g.prior?.delta<0).sort((a,b)=>a.prior.delta-b.prior.delta).slice(0,5);
    const leaders=products.sort((a,b)=>b.current.reduce((v,r)=>v+r.sales_amount,0)-a.current.reduce((v,r)=>v+r.sales_amount,0)).slice(0,50);
    const evidence=[...new Set([...drops,...leaders])].map(g=>{
        const p=productList(g.current,data.comparison[0].daily?[]:g.previous)[0];
        const d=diagnose(p,data.dayCount,end);
        const b=profitDrivers(p.currentRows,p.previousRows);
        return [p.row.country,name(p.row.shop_name),p.row.child_asin,p.row.parent_asin,name(p.row.product_name),name(p.row.manager),
            p.now.revenue,p.now.units,g.actual,g.plan,g.gap,g.rate,g.prior?.delta,g.annualChange?.delta,
            b?.bridge?.volume,b?.bridge?.unit,b?.costOnly,p.now.spend,d.acos,d.cvr,p.now.refunds,d.eligibility];
    });
    const aged=data.stockDate?data.invRows.map(r=>[r.asin,name(r.shop_name),name(r.product_name),
        r.age_181_270_cost+r.age_271_330_cost+r.age_331_365_cost+r.age_365_plus_cost])
        .filter(r=>Number(r[3])>0).sort((a,b)=>Number(b[3])-Number(a[3])).slice(0,10):[];
    return JSON.stringify({
        口径:version,对比归属:data.basis?'按当前归属':'比较期未重排',规则版本:'2026.12',开始:start,截止:end,周期结束:finish,覆盖完整:data.hasCoverage,
        对照:data.comparison.map(c=>[c.label,formatDate(c.period.start),formatDate(c.period.end),!c.base?'缺基期':c.daily?'日均':'合计']),
        指标:fields.map(k=>{
            const r=summary[k],{gap,rate}=progress(r.actual,r.expected);
            return {指标:measures[k],实际:r.actual,周期目标:r.total,序时应达:r.expected,序时差额:gap,序时达成:rate,
                原表待核组数:r.conflicts.length,环比:r.changes[0],同比:r.changes[1]};
        }),
        分组列:'名称,销售额,毛利,毛利率,广告费,应达毛利,差额,达成率,环比额,同比额,状态',
        按销售额排序:{负责人:rank('manager',20),站点:rank('country',20),品牌:rank('brand',20),品类:rank('sub_category',20),父体:rank('parent_asin',15)},
        单品列:'站点,店铺,子体,父体,品名,负责人,销售额,销量,毛利,应达毛利,差额,达成率,环比额,同比额,销量影响,单件毛利影响,仅成本变化,广告费,ACOS,订单CVR,退款成本,转化样本',
        毛利环比降额前五及销售前五十去重:evidence,降额入选数:drops.length,
        库存快照:data.stockDate,超180天库龄成本前十行_商品店铺品名金额:aged,
    },round);
}
