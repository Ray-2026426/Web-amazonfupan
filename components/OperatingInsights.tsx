import React,{useMemo} from 'react';
import type {InventoryRow} from '../types';
import {operatingTotals,orderCvr,trafficReady} from '../utils/workbench';
import {groupProfitDrivers,sumRows,type AnalysisData} from '../utils/contribution';
import {bands,stockHealth,stockSnapshot} from '../utils/stockDashboard';
import type {Group} from '../utils/cockpit';
import {format,pct} from './CockpitTrend';

const count=(v:number|null)=>v==null?'—':v.toLocaleString('zh-CN',{maximumFractionDigits:1});
const money=(v:number|null)=>format('sales_amount',v);
const ratio=(v:number|null,d:number|null)=>v!=null&&d>0?v/d:null;
const signed=(v:number)=>v>0?'+'+money(v):money(v);
const swatches=['#da6678','#eda44a','#23a691','#8194ce','#9872c9','#9ca4b2'];
function Distribution({title,values,labels,colors,unit}:{title:string;values:number[];labels:readonly string[];colors:string[];unit:string}){
    const total=values.reduce((s,v)=>s+v,0);
    return <div className="cp-distribution"><h3>{title}<small>{count(total)} {unit}</small></h3>
        <div className="cp-stack">{values.map((v,i)=>v>0?<i key={i} style={{width:v*100/total+'%',background:colors[i]}}
            title={labels[i]+' · '+count(v)+' · '+pct(v/total)}/>:null)}</div>
        <div>{labels.map((label,i)=><span key={label}><i style={{background:colors[i]}}/>{label}<b>{count(values[i])}</b></span>)}</div>
    </div>;
}
export function StockDashboard({data,inventory,inspect}:{data:AnalysisData;inventory:InventoryRow[];inspect:()=>void}){
    const health=useMemo(()=>stockHealth(data.currentRows,data.dayCount),[data]);
    const stock=useMemo(()=>data.stockDate&&inventory.length?stockSnapshot(inventory):null,[inventory,data.stockDate]);
    const coverage=health.cover!=null?count(health.cover)+' 天':'—';
    const facts=stock?[
        ['FBA 总库存',count(stock.total)],['可售',count(stock.sellable)],['实际在途',count(stock.shipped)],
        ['入库中',count(stock.receiving)],['不可售',count(stock.unsellable)],['超 180 天',count(stock.aged)]
    ]:[['业绩表可售',count(health.qty)],['动销覆盖',coverage],['不足 14 天',count(health.low)],['超 90 天或无销量',count(health.slow)]];
    const a=stock?.ages;
    return <section className="od-panel cp-stock">
        <header><div><h2>库存仪表盘</h2>
            <small>{stock?'库存快照 '+data.stockDate+' · 数量按件'+(stock.shared?' · 含 '+stock.shared+' 条共享仓记录，各站点不可相加':''):
                '业绩表末次记录 · 无匹配库存快照，在途和库龄暂不可用'}</small></div>
            <button className="od-link" onClick={inspect}>按分组看库存 →</button>
        </header>
        <div className="cp-facts">{facts.map(([label,v])=><div key={label}>{label}<b>{v}</b></div>)}</div>
        <div className="cp-stock-grid">
            {health.rated?<Distribution title="可售天数分布" values={health.counts} labels={bands} unit="个店铺子体" colors={swatches}/>:
                <small>{data.hasCoverage?'缺少可独立计算覆盖天数的商品':'区间覆盖不足，暂停计算可售天数'}</small>}
            {!!stock?.ageRows&&<Distribution title="库龄结构" values={[a[0],a[1]+a[2],a[3],a[4]+a[5]+a[6],a[7]]}
                labels={['30 天内','31–90 天','91–180 天','181–365 天','超过 365 天']} colors={['#22a992','#5e9adc','#8972da','#eda44a','#da6678']} unit="件"/>}
        </div>
        <small className="cp-caption">{stock?'库存合计含快照中无本期销售记录的商品。':''}可售天数按本期业绩商品的日均销量估算。{stock?'动销覆盖 '+coverage+'。':''}
            {!!health.pooled&&'共享仓 '+health.pooled+' 个店铺子体不分摊天数。'}
            {!!(health.unknown+health.unrated)&&'资料不足 '+(health.unknown+health.unrated)+' 个。'}
            {stock&&(stock.ageRows?'库龄有记录 '+stock.ageRows+' / '+inventory.length+' 行。':'未提供有效库龄。')}</small>
    </section>;
}

export function OperatingInsights({data,total}:{data:AnalysisData;total:Group}){
    const stats=total.stats;
    const {t,drivers,refund,spend}=useMemo(()=>{
        const rows=data.currentRows;
        const t=operatingTotals(rows);
        const drivers=groupProfitDrivers({current:rows,previous:data.comparison[0].rows,
            prior:stats.gross_profit.changes[0]},data.comparison[0].daily);
        const refund=rows.length&&rows.every(r=>Number.isFinite(r.refund_cost)&&!r.missing_fields?.includes('refund_cost'))?t.refunds:null;
        return {t,drivers,refund,spend:sumRows(rows,'ad_spend')};
    },[data,stats]);
    const revenue=stats.sales_amount.actual,units=stats.sales_quantity.actual;
    const orders=t.samples&&!t.noOrders?t.orders:null;
    const ads=t.samples&&!t.noAds;
    const metrics=[
        ['流量与转化',['访问量 (Sessions)',count(trafficReady(t)?t.sessions:null)],['订单量',count(orders)],['订单转化率',pct(orderCvr(t))],['客单价',money(ratio(revenue,orders))]],
        ['广告效率',['广告花费',money(spend)],['广告销售额',money(ads?t.adSales:null)],['ACOS',pct(ads?ratio(spend,t.adSales):null)],['CPC',money(ads?ratio(spend,t.clicks):null)]],
        ['单件与退款',['成交均价',money(ratio(revenue,units))],['单件毛利',money(ratio(stats.gross_profit.actual,units))],['退款金额',money(refund)],['退款占比',pct(ratio(refund,revenue))]]
    ] as const;
    const effects=drivers?[
        {name:'销量变化',n:drivers.volume},{name:'单件毛利变化',n:drivers.unit},{name:'仅成本记录',n:drivers.costOnly},
        {name:'无有效销量',n:drivers.unallocated},{name:'单边或归属差异',n:drivers.balance}
    ].filter(x=>x.n!=null&&Math.abs(x.n)>=.005):[];
    const peak=Math.max(.01,...effects.map(x=>Math.abs(x.n)));
    return <div className="cp-insights">
        <section className="od-panel cp-efficiency">
            {metrics.map(([title,...items])=><div key={title}><h3>{title}</h3>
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
