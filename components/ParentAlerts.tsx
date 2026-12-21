import React,{useMemo,useState} from 'react';
import type {Diagnosis,Signal} from '../utils/signals';
import {identity} from '../utils/contribution';
import {judgeParent,type ParentJudge} from '../utils/parentDiagnosis';
import {resolveProductImage,type ProductImageLookup} from '../utils';
import {ProductImageThumb} from './ProductImageThumb';
import {cash,num} from './DeskCharts';
import {pct} from './CockpitTrend';
import './parent-alerts.css';

const processTopics=new Set(['流量','转化','广告','排名','库存','评分','退款']);
const kind=(s:Signal)=>s.level>2?'参考':processTopics.has(s.topic)?'过程异常':'结果异常';
const evidence=(s?:Signal)=>!s?'毛利':['流量','转化','排名'].includes(s.topic)?'流量':
    ['评分','退款'].includes(s.topic)?'体验':['销售','数据'].includes(s.topic)?'毛利':s.topic;
const choices=['全部异常','过程异常','毛利增长仍预警','结果异常','数据待核','全部父体'] as const;
type Filter=typeof choices[number];
const eligible=(p:Diagnosis,s:Signal,filter:Filter)=>filter==='毛利增长仍预警'?
    p.now.profit>0&&p.delta!=null&&p.delta>0&&kind(s)==='过程异常':filter==='全部异常'?s.level<3:
    filter==='数据待核'?s.topic==='数据':filter==='全部父体'||kind(s)===filter;
const parentEligible=(judge:ParentJudge,filter:Filter)=>filter==='全部父体'||filter==='数据待核'?false:
    filter==='毛利增长仍预警'?judge.signals.some(s=>s.title==='毛利增长仍有过程异常'):
    filter==='全部异常'?judge.signals.some(s=>s.level<3):
    judge.signals.some(s=>kind(s)===filter);

export function parentGroups(items:Diagnosis[]){
    const groups=new Map<string,Diagnosis[]>();
    for(const p of items){
        const id=JSON.stringify([identity(p.row,'country'),identity(p.row,'parent_asin')]);
        if(!groups.has(id))groups.set(id,[]);
        groups.get(id)!.push(p);
    }
    return [...groups].map(([id,children])=>{
        const [site,parent]=JSON.parse(id) as string[];
        const hits=children.flatMap(p=>p.signals.map(s=>({p,s}))).sort((a,b)=>a.s.level-b.s.level||b.p.exposure-a.p.exposure);
        const alerts=children.filter(p=>p.priority<=2);
        const judge=judgeParent(children);
        const best=hits[0]?.p||children[0];
        const names=children.map(p=>p.search).join(' ').toLowerCase();
        const actual=children.filter(p=>p.now.rows);
        const profit=actual.length&&actual.every(p=>p.hasProfit)?
            actual.reduce((sum,p)=>sum+p.now.profit,0):null;
        const ranked=[...children].sort((a,b)=>a.priority-b.priority||(a.delta??0)-(b.delta??0)||b.now.revenue-a.now.revenue);
        return {id,site,parent,children:ranked,hits,alerts,best,names,profit,judge};
    }).sort((a,b)=>a.judge.priority-b.judge.priority||a.best.priority-b.best.priority||b.alerts.length-a.alerts.length||b.best.exposure-a.best.exposure);
}
type Group=ReturnType<typeof parentGroups>[number];
export function ParentVariants({group:g,open,imageLookup}:{group:Group;open:(p:Diagnosis,tab?:string)=>void;imageLookup?:ProductImageLookup}){
    return <div className="od-scroll pa-table"><table>
        <thead><tr>{['店铺子体','销量','毛利','环比增减','毛利贡献','访问','订单 CVR','广告费','ACOS','可售天数','判断与证据','曝光','点击','CTR','CPC','广告 CVR','评分','小类排名'].map(v=><th key={v}>{v}</th>)}</tr></thead>
        <tbody>{g.children.map(p=>{
            const n=p.now,ready=!!n.samples;
            const share=g.judge.delta!=null&&g.judge.delta<0&&p.delta!=null&&p.delta<0?p.delta/g.judge.delta:null;
            return <tr key={p.key}><td><span className="ds-name"><ProductImageThumb url={resolveProductImage(imageLookup,{asin:p.row.child_asin,productName:p.row.product_name})} asin={p.row.child_asin} label={p.row.product_name}/>
                <span><button className="od-link" onClick={()=>open(p,evidence(p.signals[0]))}>{p.row.child_asin} ›</button>
                <small>{p.row.shop_name} · {p.row.product_name}</small></span></span></td>
                <td>{ready?num(n.units):'—'}</td><td>{p.hasProfit?cash(n.profit):'—'}</td><td className={p.delta<0?'od-bad':''}>{cash(p.delta)}</td>
                <td>{share==null?'—':pct(share)}</td>
                <td>{ready&&!n.incomplete?num(n.sessions):'—'}</td><td>{pct(p.cvr)}</td><td>{ready?cash(n.spend):'—'}</td>
                <td>{pct(p.acos)}</td><td>{p.cover==null?'—':num(p.cover)}</td><td>
                    {p.signals.length?p.signals.map(s=><button key={s.title} className={'od-tag level'+s.level} title={s.evidence}
                        onClick={()=>open(p,evidence(s))}>{s.title}</button>):'未触发'}
                </td>
                <td>{p.ads?num(n.impressions):'—'}</td><td>{p.ads?num(n.clicks):'—'}</td>
                <td>{pct(p.ctr)}</td><td>{p.cpc==null?'—':'$'+p.cpc.toFixed(2)}</td><td>{pct(p.adCvr)}</td>
                <td>{p.stars??'—'}</td><td>{p.rank?.sub_rank??'—'}</td></tr>;
        })}</tbody></table></div>;
}
function showDialog(el:HTMLDialogElement|null){if(el&&!el.open)el.showModal()}
function ParentSheet({group:g,open,close,imageLookup}:{group:Group;open:(p:Diagnosis,tab?:string)=>void;close:()=>void;imageLookup?:ProductImageLookup}){
    const judge=g.judge,r=g.best.row;
    return <dialog className="od-detail pa-sheet" ref={showDialog} onCancel={close} aria-label="父体下的子体">
        <header><div className="ds-name"><ProductImageThumb url={resolveProductImage(imageLookup,{asin:g.parent,productName:r.product_name})} asin={g.parent} label={r.product_name||g.parent}/><div><h2>{r.product_name||g.parent}</h2>
            <small>{g.site} · {g.parent} · {g.children.length} 个子体</small></div></div>
            <button className="od-close" aria-label="关闭子体列表" onClick={close}>×</button></header>
        <div className="pa-judge">
            <span>本期毛利 <b>{cash(judge.profit)}</b></span>
            <span>毛利环比 <b className={judge.delta!=null&&judge.delta<0?'od-bad':''}>{cash(judge.delta)}</b></span>
            <span>异常子体 <b>{g.alerts.length} / {g.children.length}</b></span>
            {judge.lead&&<span>主拖累 <b>{judge.lead.row.child_asin}</b></span>}
        </div>
        {judge.signals.length?<div className="pa-findings">{judge.signals.map(s=><article key={s.title}>
            <strong><span className={'od-tag level'+s.level}>{s.level===1?'优先':s.level===2?'关注':'参考'}</span>{s.title}</strong>
            <small>{s.evidence}</small><p>{s.next}</p>
        </article>)}</div>:<p className="od-empty">父体整体未触发更深层规则，下面仍列出各子体原有判断。</p>}
        <ParentVariants group={g} open={open} imageLookup={imageLookup}/>
    </dialog>;
}
export function ParentAlerts({items,imageLookup,open}:{items:Diagnosis[];imageLookup?:ProductImageLookup;open:(p:Diagnosis,tab?:string)=>void}){
    const [filter,set]=useState<Filter>('全部异常');
    const [query,search]=useState(''),[issue,choose]=useState(''),[opened,setOpened]=useState(''),[limit,more]=useState(12);
    function reset(){setOpened('');more(12)}
    const all=useMemo(()=>parentGroups(items),[items]);
    const needle=query.trim().toLowerCase();
    const matches=(g:Group,f:Filter)=>g.names.includes(needle)&&(f==='全部父体'||parentEligible(g.judge,f)||g.hits.some(h=>eligible(h.p,h.s,f)));
    const selected=all.filter(g=>matches(g,filter));
    const signals=(g:Group)=>g.hits.filter(h=>eligible(h.p,h.s,filter)&&(!issue||h.s.title===issue));
    const labels=[...new Set(selected.flatMap(g=>[
        ...g.judge.signals.filter(s=>!issue||s.title===issue).map(s=>s.title),
        ...g.hits.filter(h=>eligible(h.p,h.s,filter)).map(h=>h.s.title),
    ]))];
    const visible=issue?selected.filter(g=>g.judge.signals.some(s=>s.title===issue)||signals(g).length):selected;
    const current=visible.find(g=>g.id===opened)||all.find(g=>g.id===opened);
    return <div className="pa">
        <div className="od-between pa-controls">
          <div className="od-controls od-dims">{choices.map(f=><button key={f} aria-pressed={filter===f}
            onClick={()=>{set(f);choose('');reset()}}>{f} {all.filter(g=>matches(g,f)).length}</button>)}</div>
          <div className="od-controls"><select aria-label="异常判断项" value={issue} onChange={e=>{choose(e.target.value);reset()}}>
            <option value="">全部判断项</option>{issue&&!labels.includes(issue)&&<option>{issue}</option>}{labels.map(k=><option key={k}>{k}</option>)}</select>
            <input aria-label="查找异常父体与子体" type="search" placeholder="父体、子体、品名或店铺" value={query} onChange={e=>{search(e.target.value);reset()}}/></div>
        </div>
        {!visible.length&&<div className="od-panel od-empty"><h3>当前范围没有匹配的父体</h3><button className="od-link"
            onClick={()=>{search('');set('全部父体');choose('');reset()}}>查看全部父体</button></div>}
        <div className="pa-grid">
        {visible.slice(0,limit).map(g=>{
            const hits=signals(g), first=hits[0]||{p:g.best,s:undefined};
            const r=first.p.row,types=[...new Set([...g.judge.signals.map(s=>s.title),...hits.map(h=>h.s.title)])];
            const severity=g.judge.priority<4?g.judge.priority:hits[0]?.s.level;
            const proof=g.judge.headline?.evidence|| (first.s?first.p.row.child_asin+' · '+first.s.evidence:'当前范围未触发规则');
            return <article className="od-panel pa-card" key={g.id}>
                <button type="button" className="pa-open" onClick={()=>setOpened(g.id)}>
                    <span className="pa-head">
                        <ProductImageThumb url={resolveProductImage(imageLookup,{asin:g.parent,productName:r.product_name})} asin={g.parent} label={r.product_name||g.parent}/>
                        <span><b>{r.product_name||g.parent}</b><small>{g.site} · {g.parent}</small></span>
                        <span className={'od-tag level'+(severity||3)}>{severity===1?'优先':severity===2?'关注':severity===3?'参考':'未触发'}</span>
                    </span>
                    <span className="pa-stats"><span>异常子体 <b>{g.alerts.length} / {g.children.length}</b></span>
                        <span>本期毛利 <b>{cash(g.profit)}</b></span>
                        <span>毛利环比 <b className={g.judge.delta!=null&&g.judge.delta<0?'od-bad':''}>{cash(g.judge.delta)}</b></span>
                        <span>查看子体</span></span>
                    <span className="pa-tags">{types.slice(0,3).map(k=><span key={k}>{k}</span>)}{types.length>3&&<small>+{types.length-3}</small>}</span>
                    {filter==='毛利增长仍预警'&&<span className="pa-up">{first.p.row.child_asin}　毛利 {cash(first.p.now.profit)}　环比 +{cash(first.p.delta)}</span>}
                    <small className="pa-proof">{proof}</small>
                </button>
            </article>;
        })}</div>
        {limit<visible.length&&<button className="od-link" onClick={()=>more(limit+12)}>加载更多 · 还有 {visible.length-limit} 个父体</button>}
        {current&&<ParentSheet group={current} imageLookup={imageLookup} open={(p,tab)=>{setOpened('');open(p,tab)}} close={()=>setOpened('')}/>}
    </div>
}
