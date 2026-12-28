import {toQuery} from './viewUrl';
import {atParent} from '../utils/workbenchScope';
import {afterPaint} from '../utils/timings';
import { queue, ratio, type Diagnosis, type Signal } from '../utils/signals';
import React, { useMemo, useState } from 'react';
import { Copy, Check, X } from 'lucide-react';
import type { FilterState, TargetRow } from '../types';
import { resolveProductImage, type ProductImageLookup, formatDate } from '../utils';
import {ProductImageThumb} from './ProductImageThumb';
import { productList, trafficReady } from '../utils/workbench';
import './operating-desk.css';
import {ParentAlerts} from './ParentAlerts';
import Asin360Board from './Asin360Board';
import ManagementCockpit,{useCockpitControls} from './ManagementCockpit';
import {breakdown,type AnalysisData} from '../utils/contribution';
import type {InventoryRow, RefundRow, ReviewRow, SearchTermRow} from '../types';
import './contribution.css';
import ProductEvidence,{type EvidenceProps} from './ProductEvidence';
import {periodJournal,readJournal} from '../utils/evidence';
import {amount} from './ContributionBoard';
import {cashExact} from './DeskCharts';

function CopyAsin({asin}:{asin:string}) {
    const [state,setState]=useState<'done'|'manual'>();
    React.useEffect(()=>{
        if(!state)return;
        const timer=setTimeout(()=>setState(undefined),2500);
        return ()=>clearTimeout(timer);
    },[state]);
    if(!asin||['-','—','Unknown','__UNASSIGNED__'].includes(asin))return null;
    if(state==='manual')return <input className="cx-manual" readOnly value={asin} onFocus={e=>e.currentTarget.select()}
        aria-label="请手动复制 ASIN" ref={el=>{el?.focus();el?.select()}}/>;
    const label=state==='done'?'已复制 '+asin:'复制 ASIN '+asin;
    return <button type="button" className="cx-copy" title={label} aria-label={label} onClick={async e=>{
        e.stopPropagation();
        try{await navigator.clipboard.writeText(asin);setState('done')}catch{setState('manual')}
    }}>{state==='done'?<Check size={14}/>:<Copy size={14}/>}</button>;
}

type DeskProps = {
    historySource?:import('./CockpitTrend').HistorySource;
    firstScreen?:React.RefObject<boolean>;
    imageLookup?:ProductImageLookup;
    view:'manage'|'operate';
    data?:AnalysisData;
    corrected:boolean;source:string;inventory:InventoryRow[];reviews:ReviewRow[];refunds:RefundRow[];terms:SearchTermRow[];
    targets:TargetRow[]; filters:FilterState; scope?:import('./WorkbenchScope').WorkbenchScopeState;
    restoreScope:(scope:Partial<FilterState>)=>void;
    drill:(scope:Partial<FilterState>,detail?:boolean)=>void;
    reports?:React.ReactNode;scopeBar?:React.ReactNode;
    importTraffic:(file:File|null)=>Promise<string>;
    hasTraffic:boolean;
};
const pct=(x:number|null)=>x==null?'—':(x*100).toFixed(1)+'%';
const num=(x:number)=>x.toLocaleString('zh-CN');
const cash=(v:number|null)=>amount(v);
const score=(p:Diagnosis)=>p.stars?p.stars.toFixed(1)+' ★':'—';
const visits=(p:Diagnosis)=>trafficReady(p.now)?num(p.now.sessions):p.now.sessions?num(p.now.sessions)+' *':'待核';
const daysLeft=(p:Diagnosis)=>p.row.stockPools?.length?'多站共享':p.cover==null?'—':p.cover.toFixed(1)+' 天';
const label=(s:Signal)=>s.level===1?'优先':s.level===2?'关注':s.topic;
const rules=<details className="od-note"><summary>预警规则与数据口径</summary>
    <p>先按站点、父 ASIN 汇总全部子体，再判断父体整体结果。金额为美元。同站点、同店铺、同子 ASIN 计一次。</p>
    <p>父体亏损：合计毛利 ≤ −$20。父体毛利下降：较上期减少 ≥ $50。若某一个子体贡献了降幅的 60% 以上，记为单子体拖累；否则若过半在售子体同步下滑，记为多子体同步下滑。</p>
    <p>父体销售额或销量较上期减少 ≥ 30%，且前期销售额 ≥ $200 或销量 ≥ 20 件。父体访问减少 ≥ 30%（基期至少 100）。父体订单 CVR 相对下降 ≥ 30% 且至少降 2 个百分点（两期各 ≥ 60 次访问、基期 ≥ 5 单）。</p>
    <p>父体 ACOS ≥ 45% 且广告花费 ≥ $30。广告花费增加 ≥ 30% 且父体毛利下降。主力子体可售不足 14 天且占父体销售 ≥ 30%。</p>
    <p>父体毛利增长但仍有子体过程异常，或至少 2 个子体同时出现流量、广告、库存、评分或退款问题，也会列入关注。</p>
    <p>子体仍沿用原过程规则：花费 ≥ $15、点击 ≥ 15 且广告订单和广告销售均为零，或花费 ≥ $20 且 ACOS ≥ 45%，或花费 ≥ $30 且 TACOS ≥ 25%。访问、订单转化降幅 ≥ 30%。可售不足 14 天且销量 ≥ 5。退款金额 ≥ $30 且占销售额 ≥ 12%。</p>
</details>;

function Detail({p,period,close,drill,context,imageLookup}:{context:Omit<EvidenceProps,'p'>;
    p:Diagnosis;period:string;close:()=>void;drill:DeskProps['drill'];imageLookup?:ProductImageLookup;
}){
    const {row:r,now:n,trend,rank}=p;
    const metrics=[
        ['销售额',cash(n.revenue)],['毛利额',p.hasProfit?cash(n.profit):'—'],['毛利率',p.hasProfit?pct(ratio(n.profit,n.revenue)):'—'],['退款金额占比',pct(p.refund)],
        ['Sessions',visits(p)],['订单量',n.noOrders?'—':num(n.orders)],['订单 CVR',pct(p.cvr)],['可售天数',daysLeft(p)],
        ['广告花费',cash(n.spend)],['广告销售',p.ads?cash(n.adSales):'—'],['广告单',p.ads?num(n.adOrders):'—'],['广告 CVR',pct(p.adCvr)],
        ['ACOS',pct(p.acos)],['TACOS',pct(p.tacos)],['CTR',pct(p.ctr)],['CPC',cashExact(p.cpc)],
        ['评分',score(p)],['评论快照',r.review_count?num(r.review_count):'—'],['大类排名',rank?.bsr_rank?'#'+num(rank.bsr_rank):'—'],['小类排名',rank?.sub_rank?'#'+num(rank.sub_rank):'—']
    ];
    return <dialog className="od-detail" ref={showDialog} onCancel={close} aria-label="商品诊断">
        <header><div className="ds-name"><ProductImageThumb url={resolveProductImage(imageLookup,{asin:r.child_asin,productName:r.product_name})} asin={r.child_asin} label={r.product_name}/>
            <div><h2>{r.product_name||r.child_asin}</h2><small>{r.child_asin} <CopyAsin asin={r.child_asin}/> · {r.country} · {r.shop_name} · {r.manager}</small></div></div>
            <button className="od-close" aria-label="关闭商品诊断" onClick={close}><X size={18}/></button></header>
        <small>{period}</small>
        <div key={JSON.stringify([p.key,period,context.version])}><ProductEvidence p={p} {...context}/></div>
        {n.rows>0&&<details className="od-signal"><summary>全部指标</summary>
        <div className="od-facts">{metrics.map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
        </details>}
        {p.signals.map(s=><div key={s.title} className="od-signal">
            <div className="od-between"><strong><span className={'od-tag level'+s.level}>{label(s)}</span>{s.title}</strong>
            </div>
            <small>{s.evidence}</small><p>{s.next}</p><small>验收 · {s.check}</small>
        </div>)}
        {!p.signals.length&&<div className="od-signal">未触发当前规则</div>}
        {trend && <div className="od-signal"><strong>过程变化</strong><small>{trend.label} · {r.traffic_source?'领星 MCP':'日明细'}</small>
            <div className="od-scroll"><table><thead><tr><th>指标</th><th>前段</th><th>后段</th><th>逐日走势</th></tr></thead>
            <tbody>{(['sessions','order_quantity','impressions','clicks','ad_spend','ad_orders','rating'] as const).map((k,i)=>{
                const a=trend.a,b=trend.b;
                const series=trend.series.map(d=>d[k]);
                if(series.some(v=>v==null) || (i===6 && series.some(v=>!v)) || (i===0&&(!a.visits||!b.visits)) || (i>=2&&i<=5&&(!a.ads||!b.ads)))return null;
                const values=[a,b].map((t,j)=>[num(t.sessions),num(t.orders),num(t.impressions),num(t.clicks),cash(t.spend),num(t.adOrders),series[(j+1)*series.length/2-1]][i]);
                const max=Math.max(...series,1);
                return <tr key={k}><td>{['Sessions','订单','曝光','点击','广告费','广告单','期末评分'][i]}</td><td>{values[0]}</td><td>{values[1]}</td>
                    <td><div className="od-spark">{series.map((v,j)=><i key={j} style={{height:Math.max(v?2:0,24*v/max),opacity:j<series.length/2?.45:1}} title={trend.series[j].date+' · '+v}/>)}</div></td></tr>
            })}</tbody></table></div>
        </div>}
        {rank&&<small>大类 {rank.bsr_category||'—'} {rank.rank_date}　小类 {rank.sub_rank_category||'—'} {rank.sub_rank_date||rank.rank_date}</small>}
        <button className="od-link od-signal" onClick={()=>{close();drill({childAsins:[r.child_asin],countries:[r.country],shops:[r.shop_name]},true)}}>聚焦该商品并打开流量报表 →</button>
    </dialog>;
}

function showDialog(el:HTMLDialogElement|null){if(el&&!el.open)el.showModal()}

export default function OperatingDesk({historySource,firstScreen,source,corrected,inventory,reviews,refunds,terms,imageLookup,view,data,targets,filters,reports,scopeBar,scope,drill}:DeskProps) {
    const version=source+' · USD · '+(corrected?'毛利加回国际运费':'领星原始毛利');
    const cockpitControls=useCockpitControls();
    const [revision,invalidate]=React.useReducer(v=>v+1,0);
    const [detailId,setDetailId]=useState(()=>typeof window==='undefined'?'':new URLSearchParams(window.location.hash.slice(1)).get('item')||'');
    const [initialTab,setInitialTab]=useState('毛利');
    const openedAt = React.useRef<number|null>(null);
    React.useEffect(()=>{
        if(view==='manage' && data && firstScreen?.current)
            return afterPaint(source==='云端'?'cloud':'local',0,()=>{firstScreen.current=false},()=>firstScreen.current);
    },[view,!!data,source,firstScreen]);
    React.useEffect(()=>{
        if(detailId && openedAt.current !== null)
            return afterPaint('detail',openedAt.current,()=>{openedAt.current=null});
    },[detailId]);
    const setDetail=(p:Diagnosis|null,tab='毛利')=>{
        openedAt.current = p ? performance.now() : null;
        setInitialTab(tab);
        setDetailId(p?.key||'');
        if(!p&&location.hash.startsWith('#item=')&&location.protocol!=='file:')history.replaceState(history.state,'',location.pathname+location.search);
    };
    const end=data?.through?formatDate(data.through):filters.endDate;
    const period=filters.startDate+' 至 '+end;
    const needProducts=view!=='manage'||!!detailId||atParent(filters)||scope?.lens==='variant';
    const all=useMemo(()=>{
        if(!data||!needProducts)return [];
        let store=false;
        try{store=typeof window!=='undefined'&&!!window.localStorage}catch{}
        const prior=data.comparison[0];
        const span=data.hasCoverage&&prior.base&&!prior.daily
            ?Math.round((prior.period.end.getTime()-prior.period.start.getTime())/86400000)+1:undefined;
        return queue(productList(data.currentRows,data.comparable),data.dayCount,end,
          store?key=>periodJournal(readJournal(key),filters.startDate,end,version):undefined,span);
    },[data,end,revision,version,filters.startDate,needProducts]);
    const metrics=useMemo(()=>new Map(data&&(view==='operate'||detailId)?
        breakdown(data,targets,'child_asin','gross_profit',filters.startDate,end).map(g=>[g.id,g]):[]),
        [data,targets,filters.startDate,end,view,!!detailId]);
    const detail=detailId?all.find(p=>p.key===detailId):null;
    if(!data) return <>{scopeBar}</>;

    const compareLabels=data.comparison.map(c=>(c.daily?'日均':'')+c.label);
    return <div className="od">
        {data.basis&&<div className="od-alert" role="status">
            <b>按当前归属</b><span>对比期调整 {data.basis.changed} 个店铺商品 · {data.basis.ambiguous} 个归属不全或有冲突 · {data.basis.unmatched} 个缺本期映射。无法确认的字段保留原值。</span></div>}
        {detailId&&!detail&&<div className="od-alert" role="status">当前范围没有该商品的诊断记录，请核对日期和店铺。<button onClick={()=>setDetail(null)}>关闭</button></div>}
        {view==='manage'?<>
            <ManagementCockpit data={data} targets={targets} controls={cockpitControls} scopeBar={scopeBar} scope={scope} inventory={inventory}
                products={all} open={setDetail} imageLookup={imageLookup} filters={filters} corrected={corrected} source={historySource} reports={reports}/>
        </>:<>
            <div className="od-between"><small>{version} · {period}</small></div>
            {scopeBar}
            <Asin360Board rows={data.currentRows} grain={data.grain} start={filters.startDate} end={end} imageLookup={imageLookup} filters={filters}/>
            <ParentAlerts items={all} imageLookup={imageLookup} open={setDetail} />
            {rules}
        </>}
        {detail && <Detail imageLookup={imageLookup} context={{initialTab,viewQuery:data.mode?toQuery(data.mode,filters):undefined,metric:metrics.get(detail.key),compareLabels,onSave:invalidate,source,corrected,inventory,reviews,terms,refunds,start:filters.startDate,end,version,stockDate:data.stockDate}} p={detail} period={period} close={()=>setDetail(null)} drill={drill}/>}

    </div>;
}
