import {toQuery} from './viewUrl';
import {productFacts} from '../utils/productFacts';
import {afterPaint} from '../utils/timings';
import { matches, queue, ratio, topics, type Diagnosis, type Signal } from '../utils/signals';
import React, { useDeferredValue, useMemo, useState } from 'react';
import { Copy, Check, ArrowRight, CheckCircle2, ClipboardList, Upload, Download, Search, Package, ChevronRight, X, SlidersHorizontal } from 'lucide-react';
import type { ActionItem, BusinessIssue, DataRow, FilterState, TargetRow } from '../types';
import { resolveProductImage, amazonImageUrl, type ProductImageLookup, formatDate } from '../utils';
import { activeIssues, phase, productList, trafficReady, type TaskDraft } from '../utils/workbench';
import './operating-desk.css';
import ManagementCockpit,{useCockpitControls} from './ManagementCockpit';
import ContributionBoard from './ContributionBoard';
import {breakdown,type Contribution,type AnalysisData} from '../utils/contribution';
import type {InventoryRow, RefundRow, ReviewRow, SearchTermRow} from '../types';
import './contribution.css';
import ProductEvidence,{type EvidenceProps} from './ProductEvidence';
import {checkpoint,periodJournal,readJournal} from '../utils/evidence';
import {amount,AnalysisDownload} from './ContributionBoard';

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

function ProductPhoto({row,lookup}:{row:DataRow;lookup?:ProductImageLookup}){
    const primary=resolveProductImage(lookup,{asin:row.child_asin,productName:row.product_name});
    const backup=amazonImageUrl(row.child_asin);
    const [failed,setFailed]=useState<string[]>([]);
    const src=[primary,backup].find(url=>url && !failed.includes(url));
    return <span className="od-photo">{src?
        <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(old=>[...old,src])}/>:
        <Package size={22} aria-label="暂无商品图"/>}</span>;
}

type DeskProps = {
    historySource?:import('./CockpitTrend').HistorySource;
    firstScreen?:React.RefObject<boolean>;
    imageLookup?:ProductImageLookup;
    view:'manage'|'operate'|'tasks'|'diagnose';
    data?:AnalysisData;
    corrected:boolean;source:string;inventory:InventoryRow[];reviews:ReviewRow[];refunds:RefundRow[];terms:SearchTermRow[];
    targets:TargetRow[]; filters:FilterState; issues:BusinessIssue[]; actions:ActionItem[];
    restoreScope:(scope:Partial<FilterState>)=>void;
    drill:(scope:Partial<FilterState>,detail?:boolean)=>void;
    create:(draft:TaskDraft)=>void;
    update:(id:string,patch:Partial<ActionItem>)=>void;
    showTasks:(issueId?:string)=>void; taskFocus?:string;
    importTraffic:(file:File|null)=>Promise<string>;
    hasTraffic:boolean;
};
const summarize=(list:Diagnosis[])=>Object.fromEntries(['全部','预警','优先处理','盈利中预警',...topics].map(k=>[k,list.filter(p=>matches(p,k)).length]));
const pct=(x:number|null)=>x==null?'—':(x*100).toFixed(1)+'%';
const tone=(x:number|null)=>x==null?'':x<0?'od-bad':x>0?'od-good':'';
const num=(x:number)=>x.toLocaleString('zh-CN');
const decimal=(value:number|null)=>value==null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:2});
const movement=(value?:number)=>value==null?'':value===0?' 持平':(value>0?' ↑':' ↓')+num(Math.abs(value));
const tabNames=['全部','已逾期','待开始','进行中','待复盘','已复盘','搁置'];
function Records({actions,update,list,period,taskFocus,browse,current}:Pick<DeskProps,'actions'|'update'|'taskFocus'>&{list:Diagnosis[];period:string;browse:()=>void;current:{source:string;corrected:boolean;start:string;days:number}}) {
    const entries=useMemo(()=>{
        const byKey=new Map(list.map(p=>[p.key,p]));
        const legacy=new Map<string,Diagnosis|null>();
        for(const p of list){
            const k=JSON.stringify([p.row.country,p.row.shop_name,p.row.child_asin]);
            legacy.set(k,legacy.has(k)?null:p);
        }
        for(const [k,p] of legacy)if(p&&!byKey.has(k))byKey.set(k,p);
        return byKey;
    },[list]);
    const [tab,setTab]=useState('全部');
    const [owner,setOwner]=useState('');
    const today=formatDate(new Date());
    const [focus,setFocus]=useState(taskFocus);
    const selected=actions.filter(a=>(!focus||a.issueId===focus)&&(!owner || a.owner===owner));
    const visible=selected.filter(a=>tab==='全部'||phase(a,today)===tab)
        .sort((a,b)=>tabNames.indexOf(phase(a,today))-tabNames.indexOf(phase(b,today)) || a.dueDate.localeCompare(b.dueDate));
    return <section className="od-panel">
        <header><div><h2>行动清单</h2><small>所有周期 · 仅保存在本机浏览器</small></div>
            <select aria-label="按行动负责人筛选" value={owner} onChange={e=>setOwner(e.target.value)}>
                <option value="">全部负责人</option>{[...new Set(actions.map(a=>a.owner))].map(o=><option key={o}>{o}</option>)}
            </select>
        </header>
        {focus&&<button className="od-link od-note" onClick={()=>{setFocus(undefined);setTab('全部');setOwner('')}}>← 查看全部行动</button>}
        <div className="od-controls">{tabNames.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t} {selected.filter(a=>t==='全部'||phase(a,today)===t).length}</button>)}</div>
        {!visible.length && <div className="od-empty"><ClipboardList size={30}/><h3>暂无{tab==='全部'?'':tab}行动</h3>
            <small>在商品诊断中选择要跟进的问题，设定负责人和验收标准。</small>
            <button className="tl-primary" onClick={browse}>查看商品 <ArrowRight size={15}/></button></div>}
        {visible.map(a=><details key={a.id} open={!!focus} className="od-record">
            <summary><strong className={'od-tag '+(phase(a,today)==='已逾期'?'level1':'')}>{phase(a,today)}</strong>　{a.title}
                <small>{a.scope}　·　{a.owner}　·　截止 {a.dueDate}</small></summary>
            <form key={a.id+':'+a.status+':'+a.reviewedAt} onSubmit={e=>{
                e.preventDefault();
                const fd=new FormData(e.currentTarget);
                const value=(k:string)=>String(fd.get(k)||'').trim();
                const status=value('status') as ActionItem['status'];
                const resultType=status==='done' ? value('resultType') as ActionItem['resultType'] : undefined;
                const resultNote=value('resultNote');
                const history=[...(a.history||[])];
                const product=entries.get(a.productKey);
                const newReview=!!resultType&&!!resultNote&&(a.resultType!==resultType||a.resultNote!==resultNote);
                if(newReview)history.push({at:Date.now(),note:resultNote,conclusion:resultType,period,
                    evidence:product?snapshot(product):'缺少本期商品证据',source:current.source,corrected:current.corrected});
                update(a.id,{history,title:value('title'),owner:value('owner'),dueDate:value('dueDate'),status,acceptance:value('acceptance'),resultType:resultType||undefined,resultNote,reviewedAt:resultType&&resultNote?(newReview?Date.now():a.reviewedAt):undefined});
                e.currentTarget.closest('details')?.removeAttribute('open');
                setFocus(undefined);setOwner(''); setTab('全部');
            }}>
                <p>创建时 · {a.evidence}</p>
                {a.signalTitle&&<small>{period} · {a.signalTitle} · {entries.get(a.productKey)?.signals.find(s=>s.title===a.signalTitle)?.evidence||'未再触发或缺少数据'}</small>}
                {a.relatedSignals?.map(item=><div key={item.title}><b>{item.title}</b><small>创建时 · {item.evidence}</small>
                    <small>当前 · {entries.get(a.productKey)?.signals.find(s=>s.title===item.title)?.evidence||'未再触发或缺少数据'}</small></div>)}
                {a.baseline&&<div className="cx-spot">
                    <b>冻结基线 · {a.baseline.start} 至 {a.baseline.end}</b>
                    <small>{a.baseline.source} · {a.baseline.corrected?'毛利加回国际运费':'领星原始毛利'} · 规则 {a.baseline.version}</small>
                    {(()=>{const p=entries.get(a.productKey),b=a.baseline;
                        const reason=checkpoint(b,{...current,present:!!p?.now.rows});
                        return reason?<small>{reason}，暂停前后比较</small>:<div className="cx-bridge">
                            <span>毛利变化 <b>{amount(p.now.profit-b.profit,'gross_profit',true)}</b></span>
                            <span>销量变化 <b>{num(p.now.units-b.units)} 件</b></span>
                            <span>广告费变化 <b>{amount(p.now.spend-b.spend,'ad_spend',true)}</b></span>
                            <span>销售额变化 <b>{amount(p.now.revenue-b.revenue,'sales_amount',true)}</b></span>
                            <span>可售 <b>{b.stock??'—'} → {p.row.stock_missing||!p.now.samples?'—':p.row.fba_sellable_qty}</b></span>
                            <span>订单 CVR <b>{pct(b.cvr)} → {pct(p.cvr)}</b></span></div>})()}
                    {a.safeguard&&<small>保护条件 · {a.safeguard}</small>}
                </div>}
                {!!a.history?.length&&<details><summary>复盘记录 · {a.history.length}</summary>{a.history.map((h,i)=><p key={i}>{formatDate(new Date(h.at))} · {({effective:'有效',observe:'继续观察',insufficient:'证据不足',no_improvement:'未改善',false_alarm:'误报'})[h.conclusion]||h.conclusion} · {h.note}
                  {h.period&&<small>{h.source} · {h.corrected?'修正':'原始'} · {h.period} · {h.evidence}</small>}</p>)}</details>}
                {a.productKey&&<p>当前范围 · {period}<br/>{entries.has(a.productKey)?snapshot(entries.get(a.productKey)):'本期没有匹配商品'}
                    {a.signalTitle&&entries.has(a.productKey)&&<small>{entries.get(a.productKey).signals.find(s=>s.title===a.signalTitle)?.evidence||'当前未触发该规则，请复核周期与数据完整性。'}</small>}</p>}
                <label>行动<input required pattern=".*\S.*" name="title" defaultValue={a.title}/></label>
                <div className="od-form"><label>负责人<input required pattern=".*\S.*" name="owner" defaultValue={a.owner}/></label>
                <label>截止日期<input required type="date" name="dueDate" defaultValue={a.dueDate}/></label>
                <label>执行状态<select name="status" defaultValue={a.status}>
                    <option value="open">待开始 / 重开</option><option value="doing">进行中</option><option value="done">执行完成</option><option value="ignored">搁置</option>
                </select></label></div>
                <label>验收标准<input name="acceptance" defaultValue={a.acceptance} placeholder="指标、目标值和复核日期"/></label>
                {<label>复盘结论（执行完成后生效）<select name="resultType" defaultValue={a.resultType||''}>
                    <option value="">待复盘</option><option value="effective">有效</option><option value="no_improvement">未改善</option>
                    <option value="false_alarm">误报</option><option value="observe">继续观察</option><option value="insufficient">证据不足</option>
                </select></label>}
                <label>结果与下一步<textarea name="resultNote" defaultValue={a.resultNote} placeholder="记录验证数据和后续安排。执行完成后填入结论和结果即可归档。"/></label>
                <button className="od-primary">保存行动</button>
            </form>
        </details>)}
    </section>;
}

const cash=(v:number|null)=>amount(v);
const score=(p:Diagnosis)=>p.stars?p.stars.toFixed(1)+' ★':'—';
const visits=(p:Diagnosis)=>trafficReady(p.now)?num(p.now.sessions):p.now.sessions?num(p.now.sessions)+' *':'待核';
const daysLeft=(p:Diagnosis)=>p.row.stockPools?.length?'多站共享':p.cover==null?'—':p.cover.toFixed(1)+' 天';
const snapshot=(p:Diagnosis)=>!p.now.rows?'本期缺记录，未推算零销量':['转化样本 '+p.eligibility,'毛利 '+cash(p.now.profit),'广告 '+cash(p.now.spend),'ACOS '+pct(p.acos),'评分 '+score(p),'Sessions '+visits(p),'订单 CVR '+pct(p.cvr),'可售 '+daysLeft(p)].join(' · ');
const label=(s:Signal)=>s.level===1?'优先':s.level===2?'关注':s.topic;
const signalFor=(p:Diagnosis,filter:string)=>p.signals.find(s=>s.topic===filter||s.title===filter)||p.signals[0];
const rules=<details className="od-note"><summary>预警规则与数据口径</summary>
    <p>同站点、同店铺、同子 ASIN 计一次，可同时命中多个主题。优先级相同时按亏损、毛利降额、广告费及销售额的 10% 中最大值排序。金额为美元。</p>
    <p>规则版本 2026.12 · 新品和清仓按手工确认的预算与毛利底线复核，暂停通用 ACOS、TACOS 和亏损线，清仓停用补货提醒。组合预警按项目规则单独判断。</p>
    <p>商品初筛参考值可按品类复核。花费 ≥ $15、点击 ≥ 15 且广告订单和广告销售均为零，或花费 ≥ $20 且 ACOS ≥ 45%，或花费 ≥ $30 且 TACOS ≥ 25%。广告归因可能延迟。</p>
    <p>评分低于 4.2 或下降至少 0.1 星，至少 10 条评论，或有评论且销量 ≥ 10。评论数取业绩表最新快照，评分缺失时取领星期末快照，变体可能共享评论。</p>
    <p>访问、订单转化和广告转化降幅 ≥ 30%，CPC 涨幅 ≥ 30%。比较最近两段连续等长日明细，每段 3 至 7 天，低样本且有完整明细时延至 14 天。访问基期至少 100，订单转化两段各 ≥ 60 次访问、基期 ≥ 5 单且下降 ≥ 2 个百分点。订单减少至少 20 单且 CVR 下降至少 1.5 个百分点时另列待查。* 表示流量待核，停算订单 CVR。</p>
    <p>同类目期内排名数字增幅 ≥ 30%，大类至少退 500 名、小类至少退 10 名，销量 ≥ 5 或访问 ≥ 100。↑ 表示名次上升。可售不足 14 天且销量 ≥ 5，按区间日均销量估算，不含在途。</p>
    <p>退款金额 ≥ $30 且占销售额 ≥ 12%，亏损 ≥ $20 或可比期毛利减少 ≥ $50。退款可能来自早前订单。过程变化取领星日明细，区间结果取业绩表。两者提取时间不同，归因回补可能带来差异。</p>
</details>;

function Detail({p,period,close,follow,tracked,drill,context}:{context:Omit<EvidenceProps,'p'>;
    p:Diagnosis;period:string;close:()=>void;follow:(p:Diagnosis,s?:Signal)=>void;
    tracked:(p:Diagnosis,s?:Signal)=>ActionItem|undefined;drill:DeskProps['drill'];
}){
    const {row:r,now:n,trend,rank}=p;
    const metrics=[
        ['销售额',cash(n.revenue)],['毛利额',cash(n.profit)],['毛利率',pct(ratio(n.profit,n.revenue))],['退款金额占比',pct(p.refund)],
        ['Sessions',visits(p)],['订单量',n.noOrders?'—':num(n.orders)],['订单 CVR',pct(p.cvr)],['可售天数',daysLeft(p)],
        ['广告花费',cash(n.spend)],['广告销售',p.ads?cash(n.adSales):'—'],['广告单',p.ads?num(n.adOrders):'—'],['广告 CVR',pct(p.adCvr)],
        ['ACOS',pct(p.acos)],['TACOS',pct(p.tacos)],['CTR',pct(p.ctr)],['CPC',cash(p.cpc)],
        ['评分',score(p)],['评论快照',r.review_count?num(r.review_count):'—'],['大类排名',rank?.bsr_rank?'#'+num(rank.bsr_rank):'—'],['小类排名',rank?.sub_rank?'#'+num(rank.sub_rank):'—']
    ];
    return <dialog className="od-detail" ref={showDialog} onCancel={close} aria-label="商品诊断">
        <header><div><h2>{r.product_name||r.child_asin}</h2><small>{r.child_asin} <CopyAsin asin={r.child_asin}/> · {r.country} · {r.shop_name} · {r.manager}</small></div>
            <button className="od-close" aria-label="关闭商品诊断" onClick={close}><X size={18}/></button></header>
        <div className="od-between"><small>{period}</small>
            <button className="od-primary" onClick={()=>follow(p,p.signals[0])}>{tracked(p,p.signals[0])?'查看行动':'建立跟进'}</button></div>
        <div key={JSON.stringify([p.key,period,context.version])}><ProductEvidence p={p} {...context}/></div>
        {n.rows>0&&<details className="od-signal"><summary>全部指标</summary>
        <div className="od-facts">{metrics.map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
        </details>}
        {p.signals.map(s=><div key={s.title} className="od-signal">
            <div className="od-between"><strong><span className={'od-tag level'+s.level}>{label(s)}</span>{s.title}</strong>
                <button className="od-link" onClick={()=>follow(p,s)}>{tracked(p,s)?'查看行动':'创建行动'} →</button></div>
            <small>{s.evidence}</small><p>{s.next}</p><small>验收 · {s.check}</small>
        </div>)}
        {!p.signals.length&&<div className="od-between od-signal">未触发当前规则<button className="od-link" onClick={()=>follow(p)}>跟进 →</button></div>}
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

const saveList=(list:Diagnosis[],period:string,version:string,metrics:Map<string,Contribution>,data:AnalysisData)=>{
    const descriptors=data.comparison.flatMap(c=>[(c.daily?'日均':'')+c.label+'毛利变化 '+formatDate(c.period.start)+' 至 '+formatDate(c.period.end),c.label+'变化率']);
    const head=['期间','来源与口径','生成时间','转化样本','上期毛利','序时应达','序时达成','序时差额',...descriptors,'站点','店铺','负责人','父ASIN','ASIN','品名','预警','销售额','毛利额','广告费','广告销售','广告订单','曝光','点击','CTR','CPC','ACOS','TACOS','广告CVR','Sessions','流量状态','订单量','订单CVR','浏览量','评分','评论快照','大类','大类排名','小类','小类排名','大类排名日期','小类排名日期','排名来源','可售天数','退款金额占比','证据','建议','验收'];
    const generated=new Date().toISOString();
    const rows=list.map(p=>{
        const {row:r,now:n,rank,signals}=p;
        const g=metrics.get(p.key);
        return [period,version,generated,p.eligibility,p.prev.rows?p.prev.profit:null,g?.plan,g?.rate,g?.gap,g?.prior?.delta,g?.prior?.rate,g?.annualChange?.delta,g?.annualChange?.rate,r.country,r.shop_name,r.manager,r.parent_asin,r.child_asin,r.product_name,signals.map(s=>s.title).join(' / '),n.rows?n.revenue:null,g?.actual,n.rows?n.spend:null,
            ...[n.adSales,n.adOrders,n.impressions,n.clicks].map(v=>p.ads?v:null),pct(p.ctr),p.cpc,pct(p.acos),pct(p.tacos),pct(p.adCvr),
            n.samples?n.sessions:null,p.conflict?'销量不符，原表':trafficReady(n)?'可用':'待核',n.noOrders||!n.samples?null:n.orders,pct(p.cvr),n.noViews||!n.samples?null:n.views,
            p.stars,r.review_count||null,rank?.bsr_category,rank?.bsr_rank,rank?.sub_rank_category,rank?.sub_rank,rank?.rank_date,rank?.sub_rank_date||rank?.rank_date,
            rank?(rank.traffic_source?'领星 MCP':'业绩源'):'',p.cover,pct(p.refund),...(['evidence','next','check'] as const).map(k=>signals.map(s=>s.title+' · '+s[k]).join(' / '))];
    });

    const csv=[head,...rows].map(row=>row.map(v=>typeof v==='number'?v:'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const a=document.createElement('a'); a.download='TELOS-商品跟进.csv';
    a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};

type PersonalView={name:string;scope:Partial<FilterState>;query:string;risk:string;section:string;order:string};
const viewsKey='telos-product-views-v1';
function loadViews():PersonalView[]{
    try{
        const items=JSON.parse(localStorage.getItem(viewsKey)||'[]');
        if(Array.isArray(items))return items.filter(v=>v&&v.scope&&typeof v.name==='string'&&typeof v.query==='string');
    }catch{}
    return [];
}
export default function OperatingDesk({historySource,firstScreen,source,restoreScope,corrected,inventory,reviews,refunds,terms,imageLookup,view,data,targets,filters,actions,issues,drill,create,update,showTasks,taskFocus,importTraffic,hasTraffic}:DeskProps) {
    const version=source+' · USD · '+(corrected?'毛利加回国际运费':'领星原始毛利');
    const reportVersion=version+(data?.basis?' · 按当前归属':' · 按当时归属');
    const cockpitControls=useCockpitControls();
    const [grouped,setGrouped]=useState(false);
    const [saved,setSaved]=useState(loadViews);
    const [naming,setNaming]=useState(false);
    const [revision,invalidate]=React.useReducer(v=>v+1,0);
    const [query,setQuery]=useState('');
    const needle=useDeferredValue(query.trim().toLowerCase());
    const [risk,setRisk]=useState(view==='diagnose'?'预警':'全部');
    const [order,setOrder]=useState('优先处理');
    const [page,setPage]=useState(0);
    const [section,setSection]=useState(view==='diagnose'?'预警清单':'经营结果');
    const [error,setError]=useState('');
    const [draft,setDraft]=useState<TaskDraft|null>(null);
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
    React.useEffect(()=>{setPage(0)},[filters.startDate,filters.endDate]);
    React.useEffect(()=>{if(view!=='operate'&&view!=='manage'&&view!=='diagnose')setDetailId('')},[view]);
    const end=data?.through?formatDate(data.through):filters.endDate;
    const period=filters.startDate+' 至 '+end;
    const facts=useMemo(()=>['供给与库存','体验质量'].includes(section)
        ?productFacts({inventory,refunds,reviews},filters.startDate,end,data?.stockDate):null,
        [section,inventory,refunds,reviews,filters.startDate,end,data?.stockDate]);
    const all=useMemo(()=>{
        if(!data)return [];
        let store=false;
        try{store=typeof window!=='undefined'&&!!window.localStorage}catch{}
        return queue(productList(data.currentRows,data.comparable),data.dayCount,end,
          store?key=>periodJournal(readJournal(key),filters.startDate,end,version):undefined);
    },[data,end,revision,version,filters.startDate]);
    const metrics=useMemo(()=>new Map(data&&(view==='diagnose'||view==='operate'&&!grouped||detailId)?
        breakdown(data,targets,'child_asin','gross_profit',filters.startDate,end).map(g=>[g.id,g]):[]),
        [data,targets,filters.startDate,end,view,grouped,!!detailId]);
    const saveViews=(items:PersonalView[])=>{
        try{localStorage.setItem(viewsKey,JSON.stringify(items));setSaved(items);setError('');setNaming(false)}
        catch{setError('个人视图未保存，请检查本机存储空间')}
    };
    const detail=detailId?all.find(p=>p.key===detailId):null;
    const coverage=useMemo(()=>({
        conflicts:all.filter(p=>p.conflict).length,ranked:all.filter(p=>p.rank?.bsr_rank&&p.rank?.sub_rank).length,
        ready:all.filter(p=>trafficReady(p.now)).length,matched:all.filter(p=>p.row.traffic_source).length,
        rated:all.filter(p=>p.stars).length,
        adPending:all.filter(p=>p.trend && !(p.trend.a.ads&&p.trend.b.ads)).length,
    }),[all]);
    const trackedMap=useMemo(()=>activeIssues(actions),[actions]);
    const issueId=(p:Diagnosis,s?:Signal)=>JSON.stringify([p.key,s?.title||'商品跟进']);
    const tracked=(p:Diagnosis,s?:Signal)=>trackedMap.get(issueId(p,s));
    const search=useMemo(()=>needle?all.filter(p=>p.search.includes(needle)):all,[all,needle]);
    const portfolio=useMemo(()=>summarize(all),[all]);
    const counts=useMemo(()=>all===search?portfolio:summarize(search),[all,search,portfolio]);
    const options=useMemo(()=>Array.from(new Set(['全部','预警','优先处理','盈利中预警',...topics,...(risk?[risk]:[]),'亏损','全部无广告订单花费','毛利下降','流量待核','销量不符','低样本','可比较','单件亏损','库存紧张且放量','新品','成长','成熟','清仓','已标注','缺连续日明细','缺排名','已有排名','缺评分',...all.flatMap(p=>p.signals.map(s=>s.title))])),[all,risk]);
    const products=useMemo(()=>{
        const list=search.filter(p=>matches(p,risk));
        if(order==='优先处理' && risk!=='全部')list.sort((a,b)=>(signalFor(a,risk)?.level??4)-(signalFor(b,risk)?.level??4));
        if(order==='毛利减少') list.sort((a,b)=>(a.delta??Infinity)-(b.delta??Infinity));
        if(order==='毛利增加') list.sort((a,b)=>(b.delta??-Infinity)-(a.delta??-Infinity));
        if(order==='销售额') list.sort((a,b)=>b.now.revenue-a.now.revenue);
        if(order==='毛利最低') list.sort((a,b)=>a.now.profit-b.now.profit);
        if(order==='广告花费') list.sort((a,b)=>b.now.spend-a.now.spend);
        if(order==='ACOS') list.sort((a,b)=>(b.acos??-1)-(a.acos??-1));
        if(order==='评分最低') list.sort((a,b)=>(a.stars??9)-(b.stars??9));
        if(order==='可售天数') list.sort((a,b)=>(a.cover??Infinity)-(b.cover??Infinity));
        if(order==='Sessions') list.sort((a,b)=>(trafficReady(b.now)?b.now.sessions:-1)-(trafficReady(a.now)?a.now.sessions:-1));
        return list;
    },[search,risk,order]);
    if(view==='tasks') return <div className="od"><Records current={{source,corrected,start:filters.startDate,days:data?.dayCount||0}} browse={()=>drill({})} taskFocus={taskFocus} actions={actions} update={update} list={all} period={period}/></div>;
    if(!data) return null;

    const today=new Date();
    const overdue=actions.filter(a=>phase(a,formatDate(today))==='已逾期').length;
    const dueDate=formatDate(new Date(today.getFullYear(),today.getMonth(),today.getDate()+3));
    const open=(id:string,title:string,owner:string,scope:string,evidence:string,rule:string)=>{
        const key=JSON.stringify([id,period,Object.entries(filters).filter(([,v])=>Array.isArray(v)&&v.length).map(([k,v])=>[k,[...v].sort()]).sort()]);
        if(trackedMap.has(key)){showTasks(key);return;}
        setDraft({issueId:key,sourceRuleId:rule,title,owner:owner==='Unknown'?'':owner,scope:period+' · '+scope,evidence,dueDate,acceptance:''});
    };
    const follow=(p:Diagnosis,s?:Signal)=>{
        setDetail(null);
        if(tracked(p,s)){showTasks(tracked(p,s).issueId);return;}
        const r=p.row;
        setDraft({issueId:issueId(p,s),productKey:p.key,sourceRuleId:s?.topic||'商品',signalTitle:s?.title,
            relatedSignals:p.signals.filter(other=>other!==s&&!tracked(p,other)).map(({title,evidence})=>({title,evidence})),
            baseline:p.now.rows?{start:filters.startDate,end,days:data.dayCount,source,corrected,captured:Date.now(),version:'2026.12',
                profit:p.now.profit,revenue:p.now.revenue,units:p.now.units,spend:p.now.spend,cvr:p.cvr,stock:r.stock_missing||!p.now.samples?null:r.fba_sellable_qty}:undefined,
            safeguard:'同步核对销量、总毛利和可售状态',
            title:s?.next||'核实本期商品经营表现',owner:r.manager==='Unknown'?'':r.manager,
            scope:[period,r.country,r.shop_name,r.child_asin,r.product_name].join(' · '),
            evidence:(data.basis?'按当前归属 · ':'')+(s?s.title+' · '+s.evidence+' | ':'')+snapshot(p),dueDate,acceptance:s?.check||'下个完整等长周期复核毛利与销量'});
    };
    const {conflicts,ranked}=coverage;
    const isCards=section==='预警清单';
    const compareLabels=data.comparison.map(c=>(c.daily?'日均':'')+c.label);
    const columns=['商品 / 负责人','待查项',
                ...(section==='广告表现'?['广告费','广告销售','ACOS','TACOS','曝光 / 点击','CTR','CPC','广告单 / CVR']:
                   section==='流量与排名'?['Sessions / PV','订单 / CVR','大类排名','小类排名','较前段访问','每单件数','成交均价']:
                   section==='供给与库存'?['可售量','区间可售天数','7 日销 / 覆盖','28 日销 / 覆盖','已发在途','接收中','超 180 天成本']:
                   section==='体验质量'?['评分 / 变化','评论快照','退款金额 / 占比','退货件数','主要退货原因','低星 / 样本']:
                   ['销售额 / 销量','毛利额 / 毛利率','应达 / 达成','序时差额',...compareLabels,'广告费 / ACOS','评分','Sessions / CVR','可售天数']),'行动'];
    const pageSize=isCards?12:25;
    const pages=Math.ceil(products.length/pageSize);
    const index=Math.max(0,Math.min(page,pages-1));
    const visible=products.slice(index*pageSize,(index+1)*pageSize);
    const filter=(k:string,table=false)=>{
        setRisk(k);setPage(0);
        if(!isCards||table)setSection((k==='广告'||k==='全部无广告订单花费')?'广告表现':['流量','转化','排名'].includes(k)?'流量与排名':k==='库存'?'供给与库存':['评分','退款'].includes(k)?'体验质量':'经营结果');
    };
    const go=(k:string,scope:Partial<FilterState>={})=>{
        setGrouped(false);setQuery('');setOrder('优先处理');filter(k,true);drill(scope);
    };
    const cards=(items:Diagnosis[],active:string)=><div className="od-cards">{items.map(p=>{
        const s=signalFor(p,active);
        const {row:r,now:n}=p;
        return <article key={p.key}>
            <div className="od-between"><strong>{s&&<span className={'od-tag level'+s.level}>{label(s)}</span>}{s?.title||'未触发规则'}</strong>
                <button className="od-link" onClick={()=>setDetail(p)}>{p.signals.length>1?'另有 '+(p.signals.length-1)+' 项':'详情'}<ChevronRight size={14}/></button></div>
            <button className="od-product" title={r.product_name} onClick={()=>setDetail(p)}>
                <ProductPhoto row={r} lookup={imageLookup}/>
                <span><strong>{r.product_name||r.child_asin}</strong><small>{r.country} · {r.child_asin} · {r.manager}</small></span>
            </button>
            {n.rows?<div className="od-card-kpis"><span>毛利 <strong className={tone(n.profit)}>{cash(n.profit)}</strong></span><span>ACOS <strong>{pct(p.acos)}</strong></span>
                <span>评分 <strong>{score(p)}</strong></span><span>CVR <strong>{pct(p.cvr)}</strong></span></div>:<small>本期缺记录 · 上期毛利 {cash(p.prev.profit)}</small>}
            <div className="od-evidence">{s?.evidence||snapshot(p)}</div>
            <small>{p.stage||'阶段待核'} · 转化{p.eligibility} · 毛利环比 {amount(p.delta,'gross_profit',true)}</small>
            {s&&<p>{s.next}</p>}
            <div className="od-between"><small>{r.shop_name}</small><button className="od-link" onClick={()=>follow(p,s)}>{tracked(p,s)?'查看行动':'跟进'} →</button></div>
        </article>
    })}</div>;
    const boardProps={data,targets,products:all,open:setDetail,follow:(p:Diagnosis)=>follow(p,p.signals[0]),
        tracked:(p:Diagnosis)=>!!tracked(p,p.signals[0]),version:reportVersion};
    const queues=[['毛利下降',all.filter(p=>p.delta!=null&&p.delta<0).length,'毛利减少'],['库存',portfolio['库存'],'可售天数'],['数据',portfolio['数据'],'广告花费'],['机会',portfolio['机会'],'毛利增加'],['低样本',all.filter(p=>matches(p,'低样本')).length,'广告花费']] as const;
    return <div className="od">
        {data.basis&&<div className="od-alert" role="status">
            <b>按当前归属</b><span>对比期调整 {data.basis.changed} 个店铺商品 · {data.basis.ambiguous} 个归属不全或有冲突 · {data.basis.unmatched} 个缺本期映射。无法确认的字段保留原值。</span></div>}
        {detailId&&!detail&&<div className="od-alert" role="status">当前范围没有该商品的诊断记录，请核对日期和店铺。<button onClick={()=>setDetail(null)}>关闭</button></div>}
        {view==='manage'?<>
            <ManagementCockpit {...boardProps} controls={cockpitControls} filters={filters} corrected={corrected} source={historySource}/>
            <h3>全部筛选结果 · 预警与行动</h3>
            <div className="cx-queues od-panel">
                {queues.map(([name,count,sort])=><button key={name} onClick={()=>{go(name);setOrder(sort)}}>{name}<strong>{count}</strong><ChevronRight size={14}/></button>)}
                <button onClick={()=>showTasks()}>已逾期 <strong>{overdue}</strong><ChevronRight size={14}/></button>
            </div>
            {issues.filter(i=>i.severity!=='info').slice(0,3).map(i=><div className="od-alert" key={i.id}>
                <strong>{i.title}</strong><span>{i.evidence}</span><button className="od-link" onClick={()=>open(i.id,i.recommendation,filters.managers.join('、'),i.title,i.evidence,i.ruleId)}>跟进行动 →</button>
            </div>)}
            <details className="od-panel cx-top"><summary>本期毛利减少前五 · 含未触发预警的商品</summary>
                {all.filter(p=>p.delta<0).sort((a,b)=>a.delta-b.delta).slice(0,5).map(p=>
                    <button key={p.key} onClick={()=>setDetail(p)}><span>{p.row.child_asin} · {p.row.shop_name}<small>{p.row.manager} · {p.row.product_name}</small></span>
                    <span>{p.signals[0]?.title||'未触发规则'}<small>转化{p.eligibility}</small></span>
                    <b className="od-bad">{amount(p.delta,'gross_profit',true)}</b></button>)}
                {!all.some(p=>p.delta<0)&&<small>没有可比的下降记录</small>}
            </details>
            <div className="od-panel">{rules}</div>
        </>:<>
            {view==='operate'&&<div className="od-between"><div className="od-controls od-dims">
                <button aria-pressed={grouped} onClick={()=>setGrouped(true)}>按父体分析</button>
                <button aria-pressed={!grouped} onClick={()=>setGrouped(false)}>子体明细</button>
            </div><small>{version} · {period}</small></div>}
            {view==='operate'&&grouped?<ContributionBoard {...boardProps} start={filters.startDate} finish={filters.endDate}/>:<section className="od-panel od-operations">
            <header><div><h2>店铺商品 <span className="od-total">{num(all.length)}</span></h2><small>{period}　·　流量可用 {coverage.ready}　双排名 {ranked}　评分 {coverage.rated}　领星匹配 {coverage.matched}</small>
                {section==='体验质量'&&<small>按站点和 ASIN 匹配，可能跨店。低星为去重样本中的 1–3 星，缺样本留空。</small>}
                {section==='供给与库存' && <small>{data.stockDate?'库存快照 '+data.stockDate+' · 匹配 '+all.filter(p=>p.row.stockFromInventory).length+' / '+all.length+'，其余沿用业绩表':'库存取业绩表期末值'}</small>}</div>
                <div className="od-controls"><label className="od-file"><Upload size={14}/> 导入领星补数<input type="file" accept=".json" onChange={async e=>{
                    const file=e.target.files?.[0]; e.target.value='';if(!file)return;
                    try{setError(await importTraffic(file));}
                    catch(err){setError('补数失败，已保留原记录。'+String(err));}
                }}/></label>
                {hasTraffic && <button onClick={async()=>{try{setError(await importTraffic(null));}catch(err){setError(String(err))}}}>恢复原表</button>}
                <AnalysisDownload data={data} targets={targets} start={filters.startDate} end={end} version={reportVersion}
                    sources={{inventory,reviews,refunds}} scope={[section,risk,needle,order].filter(Boolean).join(' · ')} field="gross_profit" by="parent_asin" selection={products}/>
                <button className="od-primary" title="导出当前结果 CSV" onClick={()=>saveList(products,period,reportVersion,metrics,data)} disabled={!products.length}><Download size={14}/> CSV 明细</button></div></header>
            {(conflicts>0 || (coverage.adPending>0 && section==='广告表现')) && <div className="od-caution od-quality">
                {conflicts>0 && <button onClick={()=>{filter('销量不符');setQuery('')}}>{conflicts} 项销量与领星不符，保留原表 · 查看 →</button>}
                {coverage.adPending>0 && section==='广告表现' && <span>{coverage.adPending} 个商品日广告字段不完整，已暂停相关趋势判断</span>}
            </div>}
            {error&&<p className="od-note" role="status">{error}</p>}
            <div className="od-controls od-filters">
                <label className="od-search"><Search size={15}/><input value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="ASIN、品名、负责人、店铺" aria-label="搜索商品"/></label>
                <label className="od-field"><SlidersHorizontal size={14}/>更多筛选<select aria-label="筛选问题" value={risk} onChange={e=>filter(e.target.value)}>{options.map(k=><option key={k}>{k}</option>)}</select></label>
                <label className="od-field">排序<select aria-label="商品排序" value={order} onChange={e=>{setOrder(e.target.value);setPage(0)}}>{['优先处理','毛利减少','毛利增加','销售额','毛利最低','广告花费','ACOS','Sessions','评分最低','可售天数'].map(k=><option key={k}>{k}</option>)}</select></label>
                {!!saved.length&&<select aria-label="应用个人视图" value="" onChange={e=>{
                    const v=saved.find(x=>x.name===e.target.value);if(!v)return;
                    setQuery(v.query);setRisk(v.risk);setOrder(v.order);setSection(v.section==='口碑与库存'?'供给与库存':v.section);setPage(0);restoreScope(v.scope)
                }}><option value="">个人视图</option>{saved.map(v=><option key={v.name}>{v.name}</option>)}</select>}
                <button aria-expanded={naming} onClick={()=>setNaming(!naming)}>保存视图</button>
                <small aria-live="polite">{products.length} 项</small>
                {(query||risk!=='全部'||order!=='优先处理')&&<button onClick={()=>{setQuery('');filter('全部');setOrder('优先处理')}}>重置</button>}
            </div>
            {naming&&<form className="od-controls od-filters" onSubmit={e=>{
                e.preventDefault();
                const name=String(new FormData(e.currentTarget).get('title')).trim();
                if(!name||saved.some(v=>v.name===name)){setError('请填写未使用的视图名称');return}
                const scope=Object.fromEntries(Object.entries(filters).filter(([,v])=>Array.isArray(v)));
                saveViews([...saved,{name,scope,query,risk,section,order}]);
            }}><label>名称 <input required maxLength={40} name="title"/></label>
            <button className="od-primary">存到本机</button><small>保留筛选、排序与列组，日期随当前区间</small>
            {saved.map(v=><button key={v.name} type="button" onClick={()=>saveViews(saved.filter(x=>x!==v))}>删除「{v.name}」</button>)}</form>}
            <div className="od-controls od-topics" aria-label="商品问题快捷筛选">{Object.entries(counts).map(([k,v])=><button key={k} aria-pressed={k===risk} onClick={()=>filter(k)}>{k} <strong>{v}</strong></button>)}</div>
            <div className="od-controls od-switch"><div className="od-controls od-views">{['经营结果','广告表现','流量与排名','供给与库存','体验质量','预警清单'].map(k=><button key={k} aria-pressed={k===section} onClick={()=>{setSection(k);setPage(0);if(k==='预警清单'&&risk==='全部')setRisk('预警')}}>{k}</button>)}</div>
            {pages>1&&<div className="od-pager"><button disabled={!index} onClick={()=>setPage(index-1)}>上一页</button>{index+1} / {pages}<button disabled={index+1>=pages} onClick={()=>setPage(index+1)}>下一页</button></div>}</div>
            {view==='diagnose'&&products.length>0&&<div className="cx-topic">
                <span>当前商品 <b>{products.length}</b></span>
                <span>可比毛利变化 <b>{products.some(p=>p.delta!=null)?amount(products.reduce((v,p)=>v+(p.delta??0),0),'gross_profit',true):'—'}</b></span>
                <span>未对齐 <b>{products.filter(p=>p.delta==null).length}</b></span>
                <span>广告费 <b>{amount(products.reduce((v,p)=>v+p.now.spend,0))}</b></span>
                <span>可比转化 <b>{products.filter(p=>p.eligibility==='可比较').length}</b></span>
            </div>}
            {isCards?cards(visible,risk):<div className="od-scroll od-products" key={[section,index,risk,order,needle,period].join('|')}><table><thead><tr>{columns.map(v=><th key={v}>{v}</th>)}</tr></thead>
            <tbody>{visible.map(p=>{
                const {row:r,now:n,rank,trend}=p;
                const s=signalFor(p,risk);
                const g=metrics.get(p.key);
                const f=facts?.(p);
                const jump=(tab:string,value:React.ReactNode)=><button className="cx-jump" title={'查看'+tab+'证据'} onClick={()=>setDetail(p,tab)}>{value}</button>;
                return <tr key={p.key}>
                <td><div className="cx-photo"><ProductPhoto row={r} lookup={imageLookup}/><div><button className="od-link" title={r.product_name} onClick={()=>setDetail(p)}>{r.child_asin} · {r.country}</button><CopyAsin asin={r.child_asin}/>
                    <small title={r.product_name}>{r.product_name || r.parent_asin}</small><small>{r.manager} · {r.shop_name}</small></div></div></td>
                <td><button className="od-link" onClick={()=>setDetail(p)}>{s?<span className={'od-tag level'+s.level}>{s.title}{p.signals.length>1?' +'+(p.signals.length-1):''}</span>:'查看详情'}</button>
                    <small title={s?.evidence}>{s?.evidence}</small></td>
                {!n.rows?<td colSpan={columns.length-3} data-label="业绩">本期缺记录 · 上期毛利 {cash(p.prev.profit)}</td>:section==='广告表现'?<>
                    <td data-label={columns[2]}>{jump('广告',cash(n.spend))}</td><td data-label={columns[3]}>{p.ads?cash(n.adSales):'—'}</td><td data-label={columns[4]}>{jump('广告',pct(p.acos))}</td><td data-label={columns[5]}>{jump('广告',pct(p.tacos))}</td>
                    <td data-label={columns[6]}>{p.ads?num(n.impressions)+' / '+num(n.clicks):'待核'}</td><td data-label={columns[7]}>{pct(p.ctr)}</td><td data-label={columns[8]}>{cash(p.cpc)}</td><td data-label={columns[9]}>{p.ads?n.adOrders:'—'}<small>{pct(p.adCvr)}</small></td>
                </>:section==='流量与排名'?<>
                    <td data-label={columns[2]}>{jump('流量',visits(p))}<small>{!n.noViews&&n.samples?'PV '+num(n.views):'—'}</small></td><td data-label={columns[3]}>{n.noOrders||!n.samples?'—':num(n.orders)}<small>{pct(p.cvr)}</small></td>
                    <td data-label={columns[4]}>{rank?.bsr_rank?'#'+num(rank.bsr_rank)+movement(rank.rank_change):'—'}<small title={rank?.bsr_category}>{rank?.bsr_category}</small><small>{rank?.bsr_rank&&rank.rank_date}</small></td>
                    <td data-label={columns[5]}>{rank?.sub_rank?'#'+num(rank.sub_rank)+movement(rank.sub_rank_change):'—'}<small title={rank?.sub_rank_category}>{rank?.sub_rank_category}</small><small>{rank?.sub_rank && (rank.sub_rank_date||rank.rank_date)}</small></td>
                    <td data-label={columns[6]}>{trend?.a.visits&&trend.b.visits?num(trend.a.sessions)+' → '+num(trend.b.sessions):'—'}<small title={trend?.label}>{trend?.label}</small></td>
                    <td data-label={columns[7]}>{jump('流量',n.noOrders||!n.samples?'—':decimal(ratio(n.units,n.orders)))}</td>
                    <td data-label={columns[8]}>{jump('流量',cash(ratio(n.revenue,n.units)))}</td>
                </>:section==='供给与库存'?<>
                    <td data-label={columns[2]}>{jump('库存',decimal(f.qty))}<small>{f.pooled?'多站共享':f.qty==null?'':r.stockFromInventory?'库存快照':'业绩表'}</small></td>
                    <td data-label={columns[3]}>{jump('库存',daysLeft(p))}</td>
                    {[[f.weekly,f.cover7],[f.monthly,f.cover28]].map(([rate,cover],i)=>
                        <td key={i} data-label={columns[4+i]}>{jump('库存',decimal(rate))}
                            <small>{rate==null?'日记录不足':cover==null?'—':decimal(cover)+' 天'}</small></td>)}
                    <td data-label={columns[6]}>{jump('库存',decimal(f.shipped))}</td>
                    <td data-label={columns[7]}>{jump('库存',decimal(f.receiving))}</td>
                    <td data-label={columns[8]}>{jump('库存',cash(f.aged))}</td>
                </>:section==='体验质量'?<>
                    <td data-label={columns[2]}>{jump('体验',score(p))}<small>{p.change==null?'—':(p.change>0?'+':'')+p.change+' 星'}</small></td>
                    <td data-label={columns[3]}>{jump('体验',r.review_count?num(r.review_count):'—')}</td>
                    <td data-label={columns[4]}>{jump('体验',cash(n.refunds))}<small>{pct(p.refund)}</small></td>
                    <td data-label={columns[5]}>{jump('体验',decimal(f.units))}</td>
                    <td data-label={columns[6]} title={f.reason}>{jump('体验',f.reason||'—')}</td>
                    <td data-label={columns[7]}>{jump('体验',f.rated?f.low+' / '+f.rated:'—')}</td>
                </>:<>
                    <td data-label={columns[2]}>{jump('流量',amount(n.revenue))}<small>{num(n.units)} 件</small></td><td data-label={columns[3]} className={tone(n.profit)}>{jump('毛利',amount(g?.actual))}<small>{pct(ratio(n.profit,n.revenue))} · 单件 {amount(ratio(n.profit,n.units))}</small></td>
                    <td data-label={columns[4]}>{amount(g?.plan)}<small>{pct(g?.rate)}</small></td>
                    <td data-label={columns[5]} className={tone(g?.gap)}>{amount(g?.gap,'gross_profit',true)}</td>
                    {[g?.prior,g?.annualChange].map((v,i)=><td key={i} data-label={columns[6+i]} className={tone(v?.delta)}>{amount(v?.delta,'gross_profit',true)}<small>{pct(v?.rate)}</small></td>)}
                    <td data-label={columns[8]}>{jump('广告',cash(n.spend))}<small>{pct(p.acos)}</small></td><td data-label={columns[9]}>{jump('体验',score(p))}</td><td data-label={columns[10]}>{jump('流量',visits(p))}<small>{pct(p.cvr)}</small></td><td data-label={columns[11]}>{jump('库存',daysLeft(p))}</td>
                </>}
                <td><button className="od-link" onClick={()=>follow(p,s)}>{tracked(p,s)?'查看行动':'跟进'} →</button></td>
                </tr>
            })}</tbody></table></div>}
            {!products.length && <p className="od-empty">没有匹配商品，请调整搜索或筛选条件。</p>}
            {rules}
        </section>}</>}
        {detail && <Detail context={{initialTab,viewQuery:data.mode?toQuery(data.mode,filters,!!data.basis):undefined,metric:metrics.get(detail.key),compareLabels,onSave:invalidate,source,corrected,inventory,reviews,terms,refunds,start:filters.startDate,end,version,stockDate:data.stockDate}} p={detail} period={period} close={()=>setDetail(null)} tracked={tracked} follow={follow} drill={drill}/>}

        {draft && <dialog aria-label="新建行动" ref={showDialog} onCancel={()=>setDraft(null)}>
            <form onSubmit={e=>{
                e.preventDefault();const fd=new FormData(e.currentTarget);
                const val=(k:string)=>String(fd.get(k)).trim();
                const relatedSignals=draft.relatedSignals?.filter(item=>fd.getAll('related').includes(item.title));
                create({...draft,relatedSignals,owner:val('owner'),title:val('title'),dueDate:val('dueDate'),acceptance:val('acceptance'),safeguard:val('safeguard')});
                setDraft(null);showTasks(draft.issueId);
            }}><h2>新建行动</h2><small>{draft.scope}</small><p>{draft.evidence}</p>
                {!!draft.relatedSignals?.length&&<fieldset className="cx-related"><legend>一并跟进</legend>
                    {draft.relatedSignals.map(item=><label key={item.title}><input type="checkbox" name="related" value={item.title}/>{item.title}</label>)}
                </fieldset>}
                <label>行动<input name="title" required pattern=".*\S.*" defaultValue={draft.title}/></label>
                <div className="od-form"><label>负责人<input required pattern=".*\S.*" name="owner" defaultValue={draft.owner}/></label>
                    <label>截止日期<input name="dueDate" required type="date" defaultValue={draft.dueDate}/></label></div>
                <label>验收标准<input name="acceptance" defaultValue={draft.acceptance} required pattern=".*\S.*" placeholder="例如，7 天后核对单件毛利是否转正"/></label>
                <label>保护条件<input name="safeguard" defaultValue={draft.safeguard} placeholder="如总毛利不下降"/></label>
                <div className="od-controls"><button type="button" onClick={()=>setDraft(null)}>取消</button><button className="od-primary"><CheckCircle2 size={15}/>保存到本机</button></div>
            </form>
        </dialog>}
    </div>;
}
