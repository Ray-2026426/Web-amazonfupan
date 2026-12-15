import { matches, queue, ratio, topics, type Diagnosis, type Signal } from '../utils/signals';
import React, { useDeferredValue, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, ClipboardList, Upload, Download, Search, Wallet, ChartNoAxesCombined, TrendingUp, TrendingDown, BellRing, Star, Package, Database, MousePointerClick, ChevronRight, BarChart3, Megaphone, RotateCcw, LineChart, X, SlidersHorizontal } from 'lucide-react';
import type { ActionItem, AggregatedData, BusinessIssue, DataRow, FilterState, TargetRow } from '../types';
import { resolveProductImage, amazonImageUrl, type ProductImageLookup, formatDate, formatMoneyNoDecimals as money, getDailyAllocatedTarget } from '../utils';
import { management, orderCvr, phase, productList, trafficReady, type Breakdown, type TaskDraft } from '../utils/workbench';
import './operating-desk.css';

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
    imageLookup?:ProductImageLookup;
    view:'manage'|'operate'|'tasks'|'diagnose';
    data?:{ stockDate?:string|null; dayCount:number; current:AggregatedData; currentRows:DataRow[]; elapsedTarget:AggregatedData | null;
        target:AggregatedData; through:Date | null; hasCoverage:boolean; comparable:DataRow[] };
    targets:TargetRow[]; filters:FilterState; issues:BusinessIssue[]; actions:ActionItem[];
    drill:(scope:Partial<FilterState>,detail?:boolean)=>void;
    create:(draft:TaskDraft)=>void;
    update:(id:string,patch:Partial<ActionItem>)=>void;
    showTasks:(issueId?:string)=>void; taskFocus?:string;
    importTraffic:(file:File|null)=>Promise<string>;
    hasTraffic:boolean;
};
const icons={广告:Megaphone,评分:Star,流量:LineChart,转化:MousePointerClick,排名:BarChart3,库存:Package,退款:RotateCcw,毛利:Wallet,机会:TrendingUp,数据:Database};
const summarize=(list:Diagnosis[])=>Object.fromEntries(['全部','预警','优先处理','盈利中预警',...topics].map(k=>[k,list.filter(p=>matches(p,k)).length]));
const dim = { manager:['负责人','managers'],country:['站点','countries'],brand:['品牌','brands'],sub_category:['二级分类','subCategories'] } as const;
const pct=(x:number|null)=>x==null?'—':(x*100).toFixed(1)+'%';
const diff=(x:number|null)=>x==null?'—':(x>0?'+':'')+money(x);
const tone=(x:number|null)=>x==null?'':x<0?'od-bad':x>0?'od-good':'';
const num=(x:number)=>x.toLocaleString('zh-CN');
const labelDate=(d:Date)=>formatDate(d).slice(5).replace('-','/');
const movement=(value?:number)=>value==null?'':value===0?' 持平':(value>0?' ↑':' ↓')+num(Math.abs(value));
const tabNames=['全部','已逾期','待开始','进行中','待复盘','已复盘','搁置'];
function Records({actions,update,list,period,taskFocus,browse}:Pick<DeskProps,'actions'|'update'|'taskFocus'>&{list:Diagnosis[];period:string;browse:()=>void}) {
    const entries=useMemo(()=>new Map(list.map(p=>[p.key,p])),[list]);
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
                update(a.id,{title:value('title'),owner:value('owner'),dueDate:value('dueDate'),status,acceptance:value('acceptance'),resultType:resultType||undefined,resultNote,reviewedAt:resultType&&resultNote?Date.now():undefined});
                e.currentTarget.closest('details')?.removeAttribute('open');
                setFocus(undefined);setOwner(''); setTab('全部');
            }}>
                <p>创建时 · {a.evidence}</p>
                {a.productKey&&<p>当前范围 · {period}<br/>{entries.has(a.productKey)?snapshot(entries.get(a.productKey)):'本期没有匹配商品'}
                    {a.signalTitle&&entries.has(a.productKey)&&<small>{entries.get(a.productKey).signals.find(s=>s.title===a.signalTitle)?.evidence||'当前未触发该规则，请复核周期与数据完整性。'}</small>}</p>}
                <label>行动<input required pattern=".*\S.*" name="title" defaultValue={a.title}/></label>
                <div className="od-form"><label>负责人<input required pattern=".*\S.*" name="owner" defaultValue={a.owner}/></label>
                <label>截止日期<input required type="date" name="dueDate" defaultValue={a.dueDate}/></label>
                <label>执行状态<select name="status" defaultValue={a.status}>
                    <option value="open">待开始</option><option value="doing">进行中</option><option value="done">执行完成</option><option value="ignored">搁置</option>
                </select></label></div>
                <label>验收标准<input name="acceptance" defaultValue={a.acceptance} placeholder="指标、目标值和复核日期"/></label>
                {<label>复盘结论（执行完成后生效）<select name="resultType" defaultValue={a.resultType||''}>
                    <option value="">待复盘</option><option value="effective">有效</option><option value="no_improvement">未改善</option>
                    <option value="false_alarm">误报</option><option value="observe">继续观察</option>
                </select></label>}
                <label>结果与下一步<textarea name="resultNote" defaultValue={a.resultNote} placeholder="记录验证数据和后续安排。执行完成后填入结论和结果即可归档。"/></label>
                <button className="od-primary">保存行动</button>
            </form>
        </details>)}
    </section>;
}

const cash=(v:number|null)=>v==null?'—':Math.abs(v)<10?(v<0?'−':'')+'$'+Math.abs(v).toFixed(2):money(v);
const score=(p:Diagnosis)=>p.stars?p.stars.toFixed(1)+' ★':'—';
const visits=(p:Diagnosis)=>trafficReady(p.now)?num(p.now.sessions):p.now.sessions?num(p.now.sessions)+' *':'待核';
const daysLeft=(p:Diagnosis)=>p.row.stockPools?.length?'多站共享':p.cover==null?'—':p.cover.toFixed(1)+' 天';
const snapshot=(p:Diagnosis)=>['毛利 '+cash(p.now.profit),'广告 '+cash(p.now.spend),'ACOS '+pct(p.acos),'评分 '+score(p),'Sessions '+visits(p),'订单 CVR '+pct(p.cvr),'可售 '+daysLeft(p)].join(' · ');
const label=(s:Signal)=>s.level===1?'优先':s.level===2?'关注':s.topic;
const signalFor=(p:Diagnosis,filter:string)=>p.signals.find(s=>s.topic===filter||s.title===filter)||p.signals[0];
const rules=<details className="od-note"><summary>预警规则与数据口径</summary>
    <p>同站点、同店铺、同子 ASIN 计一次，可同时命中多个主题。优先级相同时按亏损、毛利降额、广告费及销售额的 10% 中最大值排序。金额为美元。</p>
    <p>商品初筛参考值可按品类复核。花费 ≥ $15、点击 ≥ 15 且广告订单和广告销售均为零，或花费 ≥ $20 且 ACOS ≥ 45%，或花费 ≥ $30 且 TACOS ≥ 25%。广告归因可能延迟。</p>
    <p>评分低于 4.2 或下降至少 0.1 星，至少 10 条评论，或有评论且销量 ≥ 10。评论数取业绩表最新快照，评分缺失时取领星期末快照，变体可能共享评论。</p>
    <p>访问、订单转化和广告转化降幅 ≥ 30%，CPC 涨幅 ≥ 30%。比较最近两段连续等长日明细，每段 3 至 7 天。访问基期至少 100，订单转化两段各 ≥ 60 次访问、基期 ≥ 5 单且下降 ≥ 2 个百分点。* 表示流量待核，停算订单 CVR。</p>
    <p>同类目期内排名数字增幅 ≥ 30%，大类至少退 500 名、小类至少退 10 名，销量 ≥ 5 或访问 ≥ 100。↑ 表示名次上升。可售不足 14 天且销量 ≥ 5，按区间日均销量估算，不含在途。</p>
    <p>退款金额 ≥ $30 且占销售额 ≥ 12%，亏损 ≥ $20 或可比期毛利减少 ≥ $50。退款可能来自早前订单。过程变化取领星日明细，区间结果取业绩表。两者提取时间不同，归因回补可能带来差异。</p>
</details>;

function Detail({p,period,close,follow,tracked,drill}:{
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
        <header><div><h2>{r.product_name||r.child_asin}</h2><small>{r.child_asin} · {r.country} · {r.shop_name} · {r.manager}</small></div>
            <button className="od-close" aria-label="关闭商品诊断" onClick={close}><X size={18}/></button></header>
        <small>{period} · {p.conflict?'销量不符，使用原表':r.traffic_source?'业绩表 + 领星 MCP':'业绩表'}</small>
        <div className="od-facts">{metrics.map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
        {Object.values(n.channels).some(([cost,sales])=>cost>0||sales>0)&&<details className="od-signal"><summary>广告类型拆解 · SP / SB / SD / SBV</summary>
            <div className="od-scroll"><table><thead><tr><th>广告类型</th><th>花费</th><th>花费占比</th><th>广告销售</th><th>ACOS</th></tr></thead>
            <tbody>{Object.entries(n.channels).filter(([,v])=>v[0]||v[1]).sort((a,b)=>b[1][0]-a[1][0]).map(([name,[cost,sales]])=>
                <tr key={name}><td>{name.toUpperCase()}</td><td>{cash(cost)}</td><td>{pct(ratio(cost,n.spend))}</td><td>{cash(sales)}</td><td>{pct(ratio(cost,sales))}</td></tr>
            )}</tbody></table></div><small>逐项使用业绩表分项，广告销售按来源归因，合计以总表为准。</small>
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

const saveList=(list:Diagnosis[])=>{
    const head=['站点','店铺','负责人','父ASIN','ASIN','品名','预警','销售额','毛利额','广告费','广告销售','广告订单','曝光','点击','CTR','CPC','ACOS','TACOS','广告CVR','Sessions','流量状态','订单量','订单CVR','浏览量','评分','评论快照','大类','大类排名','小类','小类排名','大类排名日期','小类排名日期','排名来源','可售天数','退款金额占比','证据','建议','验收'];
    const rows=list.map(p=>{
        const {row:r,now:n,rank,signals}=p;
        return [r.country,r.shop_name,r.manager,r.parent_asin,r.child_asin,r.product_name,signals.map(s=>s.title).join(' / '),n.revenue,n.profit,n.spend,
            ...[n.adSales,n.adOrders,n.impressions,n.clicks].map(v=>p.ads?v:null),pct(p.ctr),p.cpc,pct(p.acos),pct(p.tacos),pct(p.adCvr),
            n.samples?n.sessions:null,p.conflict?'销量不符，原表':trafficReady(n)?'可用':'待核',n.noOrders?null:n.orders,pct(p.cvr),n.noViews||!n.samples?null:n.views,
            p.stars,r.review_count||null,rank?.bsr_category,rank?.bsr_rank,rank?.sub_rank_category,rank?.sub_rank,rank?.rank_date,rank?.sub_rank_date||rank?.rank_date,
            rank?(rank.traffic_source?'领星 MCP':'业绩源'):'',p.cover,pct(p.refund),...(['evidence','next','check'] as const).map(k=>signals.map(s=>s.title+' · '+s[k]).join(' / '))];
    });

    const csv=[head,...rows].map(row=>row.map(v=>typeof v==='number'?v:'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const a=document.createElement('a'); a.download='TELOS-商品跟进.csv';
    a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};

export default function OperatingDesk({imageLookup,view,data,targets,filters,actions,issues,drill,create,update,showTasks,taskFocus,importTraffic,hasTraffic}:DeskProps) {
    const [by,setBy]=useState<Breakdown>('manager');
    const [query,setQuery]=useState('');
    const needle=useDeferredValue(query.trim().toLowerCase());
    const [risk,setRisk]=useState(view==='diagnose'?'预警':'全部');
    const [order,setOrder]=useState('优先处理');
    const [page,setPage]=useState(0);
    const [section,setSection]=useState(view==='diagnose'?'异常卡片':'经营结果');
    const [error,setError]=useState('');
    const [draft,setDraft]=useState<TaskDraft|null>(null);
    const [detail,setDetail]=useState<Diagnosis|null>(null);
    React.useEffect(()=>{setPage(0);setDetail(null)},[data]);
    const end=data?.through?formatDate(data.through):filters.endDate;
    const period=filters.startDate+' 至 '+end;
    const groups=useMemo(()=>view==='manage' && data?management(data.currentRows,data.comparable,targets,by,plan=>
        data.hasCoverage && data.through ? getDailyAllocatedTarget(plan,new Date(filters.startDate+'T00:00:00'),data.through,filters,false) : null):[],[view,data,targets,by,filters]);
    const all=useMemo(()=>data?queue(productList(data.currentRows,data.comparable),data.dayCount,end):[],[data,end]);
    const coverage=useMemo(()=>({
        conflicts:all.filter(p=>p.conflict).length,ranked:all.filter(p=>p.rank?.bsr_rank&&p.rank?.sub_rank).length,
        ready:all.filter(p=>trafficReady(p.now)).length,matched:all.filter(p=>p.row.traffic_source).length,
        rated:all.filter(p=>p.stars).length,
        adPending:all.filter(p=>p.trend && !(p.trend.a.ads&&p.trend.b.ads)).length,
    }),[all]);
    const trackedMap=useMemo(()=>new Map(actions.filter(a=>a.status!=='ignored'&&phase(a,'')!=='已复盘').map(a=>[a.issueId,a])),[actions]);
    const issueId=(p:Diagnosis,s?:Signal)=>JSON.stringify([p.key,s?.title||'商品跟进']);
    const tracked=(p:Diagnosis,s?:Signal)=>trackedMap.get(issueId(p,s));
    const search=useMemo(()=>needle?all.filter(p=>p.search.includes(needle)):all,[all,needle]);
    const portfolio=useMemo(()=>summarize(all),[all]);
    const counts=useMemo(()=>all===search?portfolio:summarize(search),[all,search,portfolio]);
    const bars=topics.filter(k=>k!=='机会'&&k!=='数据').sort((a,b)=>portfolio[b]-portfolio[a]);
    const share=(k:string)=>pct(all.length?portfolio[k]/all.length:0);
    const options=useMemo(()=>Array.from(new Set(['全部','预警','优先处理','盈利中预警',...topics,'亏损','全部无广告订单花费','毛利下降','流量待核','销量不符','缺排名','已有排名','缺评分',...all.flatMap(p=>p.signals.map(s=>s.title))])),[all]);
    const leadership=useMemo(()=>{
        const seen=new Set<string>();
        const summary=new Map<string,{urgent:number;warnings:number}>();
        const picks:Diagnosis[]=[];
        for(const p of all){
            if(p.priority>2)continue;
            const k=p.row[by] && p.row[by]!=='Unknown'?p.row[by]:'未分配';
            const g=summary.get(k)||{urgent:0,warnings:0};
            if(p.priority===1)g.urgent++;
            g.warnings++;
            summary.set(k,g);
            if(picks.length<3&&!seen.has(p.signals[0].topic)){
                seen.add(p.signals[0].topic);picks.push(p);
            }
        }
        return {summary,picks};
    },[all,by]);
    const products=useMemo(()=>{
        const list=search.filter(p=>matches(p,risk));
        if(order==='优先处理' && risk!=='全部')list.sort((a,b)=>(signalFor(a,risk)?.level??4)-(signalFor(b,risk)?.level??4));
        if(order==='销售额') list.sort((a,b)=>b.now.revenue-a.now.revenue);
        if(order==='毛利最低') list.sort((a,b)=>a.now.profit-b.now.profit);
        if(order==='广告花费') list.sort((a,b)=>b.now.spend-a.now.spend);
        if(order==='ACOS') list.sort((a,b)=>(b.acos??-1)-(a.acos??-1));
        if(order==='评分最低') list.sort((a,b)=>(a.stars??9)-(b.stars??9));
        if(order==='可售天数') list.sort((a,b)=>(a.cover??Infinity)-(b.cover??Infinity));
        if(order==='Sessions') list.sort((a,b)=>(trafficReady(b.now)?b.now.sessions:-1)-(trafficReady(a.now)?a.now.sessions:-1));
        return list;
    },[search,risk,order]);
    if(view==='tasks') return <div className="od"><Records browse={()=>drill({})} taskFocus={taskFocus} actions={actions} update={update} list={all} period={period}/></div>;
    if(!data) return null;
    const {through,elapsedTarget,current,target}=data;
    const days=Math.max(0,(Date.parse(filters.endDate)-Date.parse(end))/86400000);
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
        if(tracked(p,s)){showTasks(issueId(p,s));return;}
        const r=p.row;
        setDraft({issueId:issueId(p,s),productKey:p.key,sourceRuleId:s?.topic||'商品',signalTitle:s?.title,
            title:s?.next||'核实本期商品经营表现',owner:r.manager==='Unknown'?'':r.manager,
            scope:[period,r.country,r.shop_name,r.child_asin,r.product_name].join(' · '),
            evidence:(s?s.title+' · '+s.evidence+' | ':'')+snapshot(p),dueDate,acceptance:s?.check||''});
    };
    const {conflicts,ranked}=coverage;
    const isCards=section==='异常卡片';
    const columns=['商品 / 负责人','待查项',
                ...(section==='广告表现'?['广告费','广告销售','ACOS','TACOS','曝光 / 点击','CTR','CPC','广告单 / CVR']:
                   section==='流量与排名'?['Sessions / PV','订单 / CVR','大类排名','小类排名','较前段访问']:
                   section==='口碑与库存'?['评分','评论快照','退款金额 / 占比','销量','可售量','可售天数']:
                   ['销售额','毛利额 / 毛利率','广告费 / ACOS','评分','Sessions / CVR','可售天数']),'行动'];
    const pageSize=isCards?12:25;
    const pages=Math.ceil(products.length/pageSize);
    const index=Math.max(0,Math.min(page,pages-1));
    const visible=products.slice(index*pageSize,(index+1)*pageSize);
    const filter=(k:string,table=false)=>{
        setRisk(k);setPage(0);
        if(!isCards||table)setSection((k==='广告'||k==='全部无广告订单花费')?'广告表现':['流量','转化','排名'].includes(k)?'流量与排名':['评分','退款','库存'].includes(k)?'口碑与库存':'经营结果');
    };
    const go=(k:string,scope:Partial<FilterState>={})=>{
        setQuery('');setOrder('优先处理');filter(k,true);drill(scope);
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
            <div className="od-card-kpis"><span>毛利 <strong className={tone(n.profit)}>{cash(n.profit)}</strong></span><span>ACOS <strong>{pct(p.acos)}</strong></span>
                <span>评分 <strong>{score(p)}</strong></span><span>CVR <strong>{pct(p.cvr)}</strong></span></div>
            <div className="od-evidence">{s?.evidence||snapshot(p)}</div>
            {s&&<p>{s.next}</p>}
            <div className="od-between"><small>{r.shop_name}</small><button className="od-link" onClick={()=>follow(p,s)}>{tracked(p,s)?'查看行动':'跟进'} →</button></div>
        </article>
    })}</div>;
    const stats=[['毛利额','gross_profit'],['销售额','sales_amount']] as const;

    return <div className="od">
        {view==='manage'?<>
            <div className="od-goals">
                {stats.map(([label,key],i)=>{
                    const actual=current[key], aim=target[key], expected=elapsedTarget?.[key];
                    const gap=expected>0?actual-expected:null;
                    const achieved=aim>0&&data.hasCoverage?actual/aim:null;
                    const Icon=i===0?Wallet:ChartNoAxesCombined;
                    return <article key={key}>
                        <div className="od-between"><h3><Icon size={17}/>{label}</h3>
                            <span className={'od-change '+tone(gap)}>{gap==null?'序时待核':<>
                                {gap<0?<TrendingDown size={14}/>:<TrendingUp size={14}/>}
                                {gap<0?'序时落后 ':'序时领先 '}{money(Math.abs(gap))}</>}</span>
                        </div>
                        <b>{money(actual)}</b>
                        <div className="od-between"><small>目标 {aim>0?money(aim):'—'}</small><strong>{pct(achieved)}</strong></div>
                        <div className="od-track"><i style={{width:Math.max(0,Math.min(100,(achieved??0)*100))+'%'}}/>
                            {aim>0 && expected>0 && <em title={'序时进度 '+pct(expected/aim)} style={{left:Math.min(100,expected/aim*100)+'%'}}/>}
                        </div>
                        <div className="od-between"><small>{through?labelDate(through):'—'} 应达 {expected>0?money(expected):'—'}</small>
                            <small>{days && gap!=null && aim>0?'剩余日均需 '+money(Math.max(0,aim-actual)/days):gap==null?'待核对目标':gap>=0?'已达序时目标':'需追赶 '+money(-gap)}</small></div>
                    </article>;
                })}
                <article className="od-watch">
                    <div className="od-between"><h3><BellRing size={17}/>预警商品</h3>
                        <button className="od-link" onClick={()=>go('预警')}>查看全部 <ArrowRight size={14}/></button></div>
                    <div className="od-watch-grid">
                        <div><b>{num(portfolio['预警'])}</b><small>共 {num(all.length)} 个店铺商品</small></div>
                        <div className="od-ring" title="预警商品占比" style={{background:'conic-gradient(var(--tl-negative) '+share('优先处理')+',var(--tl-brand) '+share('优先处理')+' '+share('预警')+',var(--tl-tint) '+share('预警')+')'}}>
                            <strong>{share('预警')}</strong>
                        </div>
                    </div>
                    <div className="od-between od-watch-footer">{(['优先处理','盈利中预警'] as const).map(k=>
                        <button key={k} onClick={()=>go(k)}>{k} <strong>{portfolio[k]}</strong></button>)}
                    </div>
                </article>
            </div>
            <div className="od-quality od-panel">
                {[
                    ['毛利率',pct(ratio(current.gross_profit,current.sales_amount))],['销量',num(current.sales_quantity)],
                    ['广告花费',money(current.ad_spend)],['序时预算使用',pct(ratio(current.ad_spend,elapsedTarget?.ad_spend))],
                    ['ACOS',pct(ratio(current.ad_spend,current.ad_sales))],['TACOS',pct(ratio(current.ad_spend,current.sales_amount))]
                ].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}
            </div>
            <div className="od-insights">
                <section className="od-panel">
                    <header><h2>风险分布</h2><small>按商品计数，可重复命中</small></header>
                    <div className="od-bars">
                        {bars.map(k=><button key={k} disabled={!portfolio[k]} onClick={()=>go(k)} aria-label={k+' '+portfolio[k]}>
                            <span>{k}</span><i><span style={{width:(100*portfolio[k]/Math.max(1,portfolio[bars[0]]))+'%'}}/></i>
                            <strong>{num(portfolio[k])}</strong>
                        </button>)}
                    </div>
                    <div className="od-under">
                        <button onClick={()=>go('机会')}><TrendingUp size={15}/>转化改善 <strong>{portfolio['机会']}</strong></button>
                        <button onClick={()=>go('数据')}><Database size={14}/>数据待核 <strong>{portfolio['数据']}</strong></button>
                    </div>
                </section>
                <section className="od-panel od-attention">
                    <header><h2>重点跟进</h2>
                        <button className="od-link" onClick={()=>go('优先处理')}>优先处理 {portfolio['优先处理']} <ArrowRight size={14}/></button>
                    </header>
                    <div className="od-picks">
                        {leadership.picks.map(p=>{
                            const s=p.signals[0],r=p.row,Icon=icons[s.topic];
                            return <div key={p.key} className="od-pick">
                                <button className="od-pick-body" onClick={()=>setDetail(p)}>
                                    <span className="od-symbol" data-topic={s.topic}><Icon size={19}/></span>
                                    <span><strong title={r.product_name}>{r.product_name||r.child_asin}</strong>
                                    <small>{r.country} · {r.manager} · {r.child_asin}</small>
                                    <span className="od-finding"><em className={'level'+s.level}>{s.title}</em><span title={s.evidence}>{s.evidence}</span></span></span>
                                </button>
                                <button className="od-link" onClick={()=>follow(p,s)}>{tracked(p,s)?'查看行动':'跟进'}<ChevronRight size={14}/></button>
                            </div>
                        })}
                        {!leadership.picks.length&&<div className="od-empty"><CheckCircle2/>当前范围暂无经营预警</div>}
                    </div>
                    <div className="od-under">
                        <button onClick={()=>showTasks()}><ClipboardList size={15}/>待执行 <strong>{actions.filter(a=>['open','doing'].includes(a.status)).length}</strong></button>
                        <button onClick={()=>showTasks()} className={overdue?'od-bad':''}>逾期 <strong>{overdue}</strong></button>
                        <button onClick={()=>showTasks()}>待复盘 <strong>{actions.filter(a=>phase(a,'')==='待复盘').length}</strong></button>
                    </div>
                </section>
            </div>

            <section className="od-panel"><header><div><h2>目标与贡献</h2><small>{period} · 按序时毛利差额从低到高</small></div>
                <div className="od-controls od-dims">{Object.entries(dim).map(([k,[label]])=><button key={k} aria-pressed={by===k} onClick={()=>setBy(k as Breakdown)}>{label}</button>)}</div>
            </header>
            {!data.hasCoverage && <p className="od-note">区间数据不完整，暂不判断序时进度。</p>}
            <div className="od-scroll"><table><thead><tr>{[dim[by][0],'毛利额','序时应达','序时差额','序时达成','销售额','毛利率','广告占比','优先 / 预警','跟进'].map(v=><th key={v}>{v}</th>)}</tr></thead>
            <tbody>{groups.map(({name,now:n,gap,expected})=><tr key={name}>
                <td>{name}</td><td>{n.rows?money(n.profit):'—'}</td><td>{expected?.gross_profit>0?money(expected.gross_profit):'—'}</td>
                <td className={tone(gap)}>{diff(gap)}</td><td>{pct(gap==null?null:n.profit/expected.gross_profit)}</td>
                <td>{n.rows?money(n.revenue):'—'}</td><td>{pct(n.revenue>0?n.profit/n.revenue:null)}</td><td>{pct(n.revenue>0?n.spend/n.revenue:null)}</td>
                <td>{n.rows?<button className="od-link" disabled={name==='未分配'||!leadership.summary.get(name)} onClick={()=>go('预警',{[dim[by][1]]:[name]})}>{leadership.summary.get(name)?.urgent||0} / {leadership.summary.get(name)?.warnings||0}</button>:'—'}</td>
                <td>{n.rows && name!=='未分配'?<button className="od-link" onClick={()=>go('全部',{[dim[by][1]]:[name]})}>看商品 →</button>:n.rows?'待分配':'缺业绩'}</td>
            </tr>)}</tbody></table></div></section>
            {issues.filter(i=>i.severity!=='info').slice(0,3).map(i=><div className="od-alert" key={i.id}>
                <strong>{i.title}</strong><span>{i.evidence}</span><button className="od-link" onClick={()=>open(i.id,i.recommendation,filters.managers.join('、'),i.title,i.evidence,i.ruleId)}>跟进行动 →</button>
            </div>)}
            <div className="od-panel">{rules}</div>
        </>:<section className="od-panel od-operations">
            <header><div><h2>店铺商品 <span className="od-total">{num(all.length)}</span></h2><small>{period}　·　流量可用 {coverage.ready}　双排名 {ranked}　评分 {coverage.rated}　领星匹配 {coverage.matched}</small>
                {section==='口碑与库存' && <small>{data.stockDate?'库存快照 '+data.stockDate+' · 匹配 '+all.filter(p=>p.row.stockFromInventory).length+' / '+all.length+'，其余沿用业绩表':'库存取业绩表期末值'}</small>}</div>
                <div className="od-controls"><label className="od-file"><Upload size={14}/> 导入领星补数<input type="file" accept=".json" onChange={async e=>{
                    const file=e.target.files?.[0]; e.target.value='';if(!file)return;
                    try{setError(await importTraffic(file));}
                    catch(err){setError('补数失败，已保留原记录。'+String(err));}
                }}/></label>
                {hasTraffic && <button onClick={async()=>{try{setError(await importTraffic(null));}catch(err){setError(String(err))}}}>恢复原表</button>}
                <button className="od-primary" onClick={()=>saveList(products)} disabled={!products.length}><Download size={14}/> 导出当前结果</button></div></header>
            {(conflicts>0 || (coverage.adPending>0 && section==='广告表现')) && <div className="od-caution od-quality">
                {conflicts>0 && <button onClick={()=>{filter('销量不符');setQuery('')}}>{conflicts} 项销量与领星不符，保留原表 · 查看 →</button>}
                {coverage.adPending>0 && section==='广告表现' && <span>{coverage.adPending} 个商品日广告字段不完整，已暂停相关趋势判断</span>}
            </div>}
            {error&&<p className="od-note" role="status">{error}</p>}
            <div className="od-controls od-filters">
                <label className="od-search"><Search size={15}/><input value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="ASIN、品名、负责人、店铺" aria-label="搜索商品"/></label>
                <label className="od-field"><SlidersHorizontal size={14}/>筛选<select aria-label="筛选问题" value={risk} onChange={e=>filter(e.target.value)}>{options.map(k=><option key={k}>{k}</option>)}</select></label>
                <label className="od-field">排序<select aria-label="商品排序" value={order} onChange={e=>{setOrder(e.target.value);setPage(0)}}>{['优先处理','销售额','毛利最低','广告花费','ACOS','Sessions','评分最低','可售天数'].map(k=><option key={k}>{k}</option>)}</select></label>
                <small aria-live="polite">{products.length} 项</small>
                {(query||risk!=='全部'||order!=='优先处理')&&<button onClick={()=>{setQuery('');filter('全部');setOrder('优先处理')}}>重置</button>}
            </div>
            <div className="od-controls od-topics" aria-label="商品问题快捷筛选">{Object.entries(counts).map(([k,v])=><button key={k} aria-pressed={k===risk} onClick={()=>filter(k)}>{k} <strong>{v}</strong></button>)}</div>
            <div className="od-controls od-switch"><div className="od-controls od-views">{['经营结果','广告表现','流量与排名','口碑与库存','异常卡片'].map(k=><button key={k} aria-pressed={k===section} onClick={()=>{setSection(k);setPage(0);if(k==='异常卡片'&&risk==='全部')setRisk('预警')}}>{k}</button>)}</div>
            {pages>1&&<div className="od-pager"><button disabled={!index} onClick={()=>setPage(index-1)}>上一页</button>{index+1} / {pages}<button disabled={index+1>=pages} onClick={()=>setPage(index+1)}>下一页</button></div>}</div>
            {isCards?cards(visible,risk):<div className="od-scroll od-products" key={[section,index,risk,order,needle,period].join('|')}><table><thead><tr>{columns.map(v=><th key={v}>{v}</th>)}</tr></thead>
            <tbody>{visible.map(p=>{
                const {row:r,now:n,rank,trend}=p;
                const s=signalFor(p,risk);
                return <tr key={p.key}>
                <td><button className="od-link" title={r.product_name} onClick={()=>setDetail(p)}>{r.child_asin} · {r.country}</button>
                    <small title={r.product_name}>{r.product_name || r.parent_asin}</small><small>{r.manager} · {r.shop_name}</small></td>
                <td><button className="od-link" onClick={()=>setDetail(p)}>{s?<span className={'od-tag level'+s.level}>{s.title}{p.signals.length>1?' +'+(p.signals.length-1):''}</span>:'查看详情'}</button>
                    <small title={s?.evidence}>{s?.evidence}</small></td>
                {section==='广告表现'?<>
                    <td data-label={columns[2]}>{cash(n.spend)}</td><td data-label={columns[3]}>{p.ads?cash(n.adSales):'—'}</td><td data-label={columns[4]}>{pct(p.acos)}</td><td data-label={columns[5]}>{pct(p.tacos)}</td>
                    <td data-label={columns[6]}>{p.ads?num(n.impressions)+' / '+num(n.clicks):'待核'}</td><td data-label={columns[7]}>{pct(p.ctr)}</td><td data-label={columns[8]}>{cash(p.cpc)}</td><td data-label={columns[9]}>{p.ads?n.adOrders:'—'}<small>{pct(p.adCvr)}</small></td>
                </>:section==='流量与排名'?<>
                    <td data-label={columns[2]}>{visits(p)}<small>{!n.noViews&&n.samples?'PV '+num(n.views):'—'}</small></td><td data-label={columns[3]}>{n.noOrders||!n.samples?'—':num(n.orders)}<small>{pct(p.cvr)}</small></td>
                    <td data-label={columns[4]}>{rank?.bsr_rank?'#'+num(rank.bsr_rank)+movement(rank.rank_change):'—'}<small title={rank?.bsr_category}>{rank?.bsr_category}</small><small>{rank?.bsr_rank&&rank.rank_date}</small></td>
                    <td data-label={columns[5]}>{rank?.sub_rank?'#'+num(rank.sub_rank)+movement(rank.sub_rank_change):'—'}<small title={rank?.sub_rank_category}>{rank?.sub_rank_category}</small><small>{rank?.sub_rank && (rank.sub_rank_date||rank.rank_date)}</small></td>
                    <td data-label={columns[6]}>{trend?.a.visits&&trend.b.visits?num(trend.a.sessions)+' → '+num(trend.b.sessions):'—'}<small title={trend?.label}>{trend?.label}</small></td>
                </>:section==='口碑与库存'?<>
                    <td data-label={columns[2]}>{score(p)}<small>{p.change==null?'—':(p.change>0?'+':'')+p.change+' 星'}</small></td><td data-label={columns[3]}>{r.review_count?num(r.review_count):'—'}</td>
                    <td data-label={columns[4]}>{cash(n.refunds)}<small>{pct(p.refund)}</small></td><td data-label={columns[5]}>{num(n.units)}</td><td data-label={columns[6]}>{r.stock_missing||!n.samples?'—':r.fba_sellable_qty}<small>{r.stock_missing||!n.samples?'':r.stockPools?.length?'含共享库存':r.stockFromInventory?'库存快照':'业绩表'}</small></td><td data-label={columns[7]}>{daysLeft(p)}</td>
                </>:<>
                    <td data-label={columns[2]}>{cash(n.revenue)}</td><td data-label={columns[3]} className={tone(n.profit)}>{cash(n.profit)}<small>{pct(ratio(n.profit,n.revenue))}</small></td>
                    <td data-label={columns[4]}>{cash(n.spend)}<small>{pct(p.acos)}</small></td><td data-label={columns[5]}>{score(p)}</td><td data-label={columns[6]}>{visits(p)}<small>{pct(p.cvr)}</small></td><td data-label={columns[7]}>{daysLeft(p)}</td>
                </>}
                <td><button className="od-link" onClick={()=>follow(p,s)}>{tracked(p,s)?'查看行动':'跟进'} →</button></td>
                </tr>
            })}</tbody></table></div>}
            {!products.length && <p className="od-empty">没有匹配商品，请调整搜索或筛选条件。</p>}
            {rules}
        </section>}
        {detail && <Detail p={detail} period={period} close={()=>setDetail(null)} tracked={tracked} follow={follow} drill={drill}/>}

        {draft && <dialog aria-label="新建行动" ref={showDialog} onCancel={()=>setDraft(null)}>
            <form onSubmit={e=>{
                e.preventDefault();const fd=new FormData(e.currentTarget);
                const val=(k:string)=>String(fd.get(k)).trim();
                create({...draft,owner:val('owner'),title:val('title'),dueDate:val('dueDate'),acceptance:val('acceptance')});
                setDraft(null);showTasks(draft.issueId);
            }}><h2>新建行动</h2><small>{draft.scope}</small><p>{draft.evidence}</p>
                <label>行动<input name="title" required pattern=".*\S.*" defaultValue={draft.title}/></label>
                <div className="od-form"><label>负责人<input required pattern=".*\S.*" name="owner" defaultValue={draft.owner}/></label>
                    <label>截止日期<input name="dueDate" required type="date" defaultValue={draft.dueDate}/></label></div>
                <label>验收标准<input name="acceptance" defaultValue={draft.acceptance} required pattern=".*\S.*" placeholder="例如，7 天后核对单件毛利是否转正"/></label>
                <div className="od-controls"><button type="button" onClick={()=>setDraft(null)}>取消</button><button className="od-primary"><CheckCircle2 size={15}/>保存到本机</button></div>
            </form>
        </dialog>}
    </div>;
}
