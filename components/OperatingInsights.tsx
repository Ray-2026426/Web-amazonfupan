import React,{useMemo} from 'react';
import {adMetrics} from '../utils/deskAnalysis';
import {groupProfitDrivers,sumRows,type AnalysisData} from '../utils/contribution';
import type {Group} from '../utils/cockpit';
import {format,pct} from './CockpitTrend';
import {cashExact} from './DeskCharts';

const count=(v:number|null)=>v==null?'—':v.toLocaleString('zh-CN',{maximumFractionDigits:1});
const money=(v:number|null)=>format('sales_amount',v);
const ratio=(v:number|null,d:number|null)=>v!=null&&d>0?v/d:null;
const signed=(v:number)=>v>0?'+'+money(v):money(v);
export function OperatingInsights({data,total,inspect}:{data:AnalysisData;total:Group;inspect:(page:'流量漏斗'|'广告效率')=>void}){
    const stats=total.stats;
    const {t,drivers,refund,spend}=useMemo(()=>{
        const rows=data.currentRows;
        const t=adMetrics(rows);
        const drivers=groupProfitDrivers({current:rows,previous:data.comparison[0].rows,
            prior:stats.gross_profit.changes[0]},data.comparison[0].daily);
        const refund=rows.length&&rows.every(r=>Number.isFinite(r.refund_cost)&&!r.missing_fields?.includes('refund_cost'))?rows.reduce((s,r)=>s+Math.abs(r.refund_cost),0):null;
        return {t,drivers,refund,spend:sumRows(rows,'ad_spend')};
    },[data,stats]);
    const revenue=stats.sales_amount.actual,units=stats.sales_quantity.actual;
    const metrics=[
        ['流量与转化',['访问量 (Sessions)',count(t.visits)],['有效样本订单',count(t.matchedOrders)],['订单转化率',pct(t.cvr)],['客单价',cashExact(ratio(revenue,t.orders))]],
        ['广告效率',['广告花费',money(spend)],['广告销售额',money(t.output)],['ACOS',pct(t.acos)],['CPC',cashExact(t.cpc)]],
        ['单件与退款',['成交均价',cashExact(ratio(revenue,units))],['单件毛利',cashExact(ratio(stats.gross_profit.actual,units))],['退款金额',money(refund)],['退款占比',pct(ratio(refund,revenue))]]
    ] as const;
    const effects=drivers?[
        {name:'销量变化',n:drivers.volume},{name:'单件毛利变化',n:drivers.unit},{name:'仅成本记录',n:drivers.costOnly},
        {name:'无有效销量',n:drivers.unallocated},{name:'单边或归属差异',n:drivers.balance}
    ].filter(x=>x.n!=null&&Math.abs(x.n)>=.005):[];
    const peak=Math.max(.01,...effects.map(x=>Math.abs(x.n)));
    return <div className="cp-insights">
        <section className="od-panel cp-efficiency">
            {metrics.map(([title,...items])=><div key={title}><h3>{title==='单件与退款'?title:<button className="od-link" onClick={e=>{
                    e.currentTarget.closest('.ds')?.scrollIntoView({block:'start'});
                    inspect(title==='流量与转化'?'流量漏斗':'广告效率');
                }}>{title} →</button>}</h3>
                {items.map(([label,value])=><span key={label}>{label}<b>{value}</b></span>)}</div>)}
        </section>
        {drivers&&<section className="od-panel cp-impact"><header><h2>毛利环比拆解</h2>
            <small>{drivers.comparable} 个可比子体 · {signed(stats.gross_profit.changes[0].delta)}</small></header>
            {effects.length?effects.map(({name,n})=><div key={name}><span>{name}</span>
                <span className="cp-axis"><i style={{width:Math.abs(n)*50/peak+'%',left:n>0?'50%':undefined,right:n<0?'50%':undefined,background:n>0?'var(--good)':'var(--bad)'}}/></span>
                <b className={n>0?'od-good':'od-bad'}>{signed(n)}</b></div>):<small className="cp-caption">环比无显著金额变化</small>}
        </section>}
    </div>;
}
