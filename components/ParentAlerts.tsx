import React,{useMemo,useState} from 'react';
import type {Diagnosis,Signal} from '../utils/signals';
import {identity} from '../utils/contribution';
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
        const best=hits[0]?.p||children[0];
        const names=children.map(p=>p.search).join(' ').toLowerCase();
        const actual=children.filter(p=>p.now.rows);
        const profit=actual.length&&actual.every(p=>p.hasProfit)?
            actual.reduce((sum,p)=>sum+p.now.profit,0):null;
        return {id,site,parent,children,hits,alerts,best,names,profit};
    }).sort((a,b)=>a.best.priority-b.best.priority||b.alerts.length-a.alerts.length||b.best.exposure-a.best.exposure);
}
type Group=ReturnType<typeof parentGroups>[number];
export function ParentVariants({group:g,open}:{group:Group;open:(p:Diagnosis,tab?:string)=>void}){
    return <div className="od-scroll pa-table"><table>
        <thead><tr>{['店铺子体','销量','毛利','环比增减','访问','订单 CVR','广告费','ACOS','可售天数','判断与证据','曝光','点击','CTR','CPC','广告 CVR','评分','小类排名'].map(v=><th key={v}>{v}</th>)}</tr></thead>
        <tbody>{g.children.map(p=>{
            const n=p.now,ready=!!n.samples;
            return <tr key={p.key}><td><button className="od-link" onClick={()=>open(p,evidence(p.signals[0]))}>{p.row.child_asin} ›</button>
                <small>{p.row.shop_name} · {p.row.product_name}</small></td>
                <td>{ready?num(n.units):'—'}</td><td>{p.hasProfit?cash(n.profit):'—'}</td><td className={p.delta<0?'od-bad':''}>{cash(p.delta)}</td>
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
export function ParentAlerts({items,imageLookup,open}:{items:Diagnosis[];imageLookup?:ProductImageLookup;open:(p:Diagnosis,tab?:string)=>void}){
    const [filter,set]=useState<Filter>('全部异常');
    const [query,search]=useState(''),[issue,choose]=useState(''),[expanded,toggle]=useState(''),[limit,more]=useState(12);
    function reset(){toggle('');more(12)}
    const all=useMemo(()=>parentGroups(items),[items]);
    const needle=query.trim().toLowerCase();
    const matches=(g:Group,f:Filter)=>g.names.includes(needle)&&(f==='全部父体'||g.hits.some(h=>eligible(h.p,h.s,f)));
    const selected=all.filter(g=>matches(g,filter));
    const signals=(g:Group)=>g.hits.filter(h=>eligible(h.p,h.s,filter)&&(!issue||h.s.title===issue));
    const labels=[...new Set(selected.flatMap(g=>g.hits.filter(h=>eligible(h.p,h.s,filter)).map(h=>h.s.title)))];
    const visible=issue?selected.filter(g=>signals(g).length):selected;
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
            const show=g.id===expanded, hits=signals(g), first=hits[0]||{p:g.best,s:undefined};
            const r=first.p.row,types=[...new Set(hits.map(h=>h.s.title))];
            const severity=hits[0]?.s.level;
            return <article className="od-panel pa-card" key={g.id} data-expanded={show}>
                <button className="pa-open" aria-expanded={show} onClick={()=>toggle(show?'':g.id)}>
                    <span className="pa-head">
                        <ProductImageThumb url={resolveProductImage(imageLookup,{asin:r.child_asin,productName:r.product_name})} asin={r.child_asin}/>
                        <span><b>{r.product_name||g.parent}</b><small>{g.site} · {g.parent}</small></span>
                        <span className={'od-tag level'+(severity||3)}>{severity===1?'优先':severity===2?'关注':severity===3?'参考':'未触发'}</span>
                    </span>
                    <span className="pa-stats"><span>异常子体 <b>{g.alerts.length} / {g.children.length}</b></span>
                        <span>本期毛利 <b>{cash(g.profit)}</b></span><span>{show?'收起':'查看子体'} {show?'−':'＋'}</span></span>
                    <span className="pa-tags">{types.slice(0,3).map(k=><span key={k}>{k}</span>)}{types.length>3&&<small>+{types.length-3}</small>}</span>
                    {filter==='毛利增长仍预警'&&<span className="pa-up">{first.p.row.child_asin}　毛利 {cash(first.p.now.profit)}　环比 +{cash(first.p.delta)}</span>}
                    <small className="pa-proof">{first.s?first.p.row.child_asin+' · '+first.s.evidence:'当前范围未触发规则'}</small>
                </button>
                {show&&<ParentVariants group={g} open={open}/>}
            </article>;
        })}</div>
        {limit<visible.length&&<button className="od-link" onClick={()=>more(limit+12)}>加载更多 · 还有 {visible.length-limit} 个父体</button>}
    </div>
}
