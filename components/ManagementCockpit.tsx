import React, {useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {LayoutDashboard,MousePointerClick,Boxes,Table2,ArrowDown,ArrowUp,ChevronLeft,ChevronRight,Info,Search} from 'lucide-react';
import type {FilterState,TargetRow,InventoryRow} from '../types';
import {formatDate,resolveProductImage,type ProductImageLookup} from '../utils';
import {ProductImageThumb} from './ProductImageThumb';
import {OperatingInsights} from './OperatingInsights';
import type {WorkbenchScopeState} from './WorkbenchScope';
import {atParent,availableLenses,defaultLens,scopeKey} from '../utils/workbenchScope';
import StockDashboard from './StockDashboard';
import {adMetrics} from '../utils/deskAnalysis';
import {Bars,Panel,ProductThumb} from './DeskCharts';
import type {Diagnosis} from '../utils/signals';
import type {AnalysisData} from '../utils/contribution';
import {attainment,cockpit,cockpitImage,indicators,isRatio,keys,lenses,type Group,type Lens,type Indicator} from '../utils/cockpit';
import {CockpitTrend,format,pct,type HistorySource} from './CockpitTrend';
import AdDesk,{adPages,type AdPage,type CampaignReport} from './AdDesk';
import {PerformanceCharts} from './PerformanceCharts';
import type {ProductGroup} from '../utils/deskAnalysis';
import './management-cockpit.css';
import './desk-sections.css';

type Props={
    scopeBar?:React.ReactNode;reports?:React.ReactNode;scope?:WorkbenchScopeState;inventory:InventoryRow[];products:Diagnosis[];open:(p:Diagnosis,tab?:string)=>void;imageLookup?:ProductImageLookup;
    controls:ReturnType<typeof useCockpitControls>; data:AnalysisData; targets:TargetRow[]; filters:FilterState; corrected:boolean; source?:HistorySource;
};
type Plan='pace'|'full';
type Mode='actual'|'achievement'|'prior'|'annual'|'change';
const modes:Record<Mode,string>={actual:'实际值',achievement:'达成率',prior:'环比',annual:'同比',change:'环比增减'};
const colors=['#7762d5','#21aa98','#548ee9','#ecaa47','#da7296','#98a1b5'];
const signed=(v:number|null,points:boolean)=>v==null?'—':(v>0?'+':'')+(v*100).toFixed(1)+(points?' pp':'%');
const tone=(v:number|null)=>v==null||Math.abs(v)<.000001?'':v>0?'od-good':'od-bad';
const gap=(k:Indicator,v:number)=>isRatio(k)?signed(v,true):(v>0?'+':'')+format(k,v);
const direction=(k:Indicator)=>k==='ad_share'?-1:1;
const groupName=(lens:Lens)=>lens==='overall'?'站点':lens==='variant'?'店铺子体':lenses[lens];
function cell(g:Group,k:Indicator,mode:Mode,plan:Plan,covered:boolean){
    const stat=g.stats[k], actual=stat.actual, target=stat[plan];
    if (mode==='actual') return {value:actual,text:format(k,actual),score:null};
    if (mode==='achievement') {
        const value=covered?attainment(k,actual,target):null;
        const zero=covered&&k==='ad_share'&&target>0&&actual===0;
        return {value,text:zero?'零投放达标':pct(value),score:zero?1:value==null?null:value-1};
    }
    const change=stat.changes[mode==='annual'?1:0];
    if(mode==='change')return {value:change?.delta??null,text:change?gap(k,change.delta):'—',score:change?direction(k)*change.delta:null};
    const value=change?.display??null;
    return {value,text:change&&value==null?gap(k,change.delta):signed(value,isRatio(k)),score:value==null?null:direction(k)*value};
}

function Gauge({value,met}:{value:number|null;met:boolean}){
    return <svg className="cp-gauge" viewBox="0 0 44 30" aria-hidden="true">
        <path d="M5 26 A18 18 0 1 1 39 26" pathLength="100" stroke="var(--border)"/>
        {(value!=null||met)&&<path d="M5 26 A18 18 0 1 1 39 26" pathLength="100"
            stroke={met?'var(--good)':'var(--cp-plan)'} strokeDasharray={Math.max(0,Math.min(100,(value??1)*100))+' 100'}/>}
    </svg>;
}
function MetricCard({k,group,plan,selected,select,data}:{
    key?:string;k:Indicator;group:Group;plan:Plan;selected:boolean;select:()=>void;data:AnalysisData
}){
    const stat=group.stats[k], actual=stat.actual, target=stat[plan];
    const result=cell(group,k,'achievement',plan,data.hasCoverage);
    const diff=actual!=null&&target!=null&&data.hasCoverage?actual-target:null;
    const met=result.score!=null&&result.score>=-1e-8;
    return <button type="button" className="cp-kpi od-panel" aria-pressed={selected} onClick={select}>
        <span className="cp-label">{indicators[k]}<Gauge value={result.value} met={met}/></span>
        <strong className={actual<0?'od-bad':''}>{format(k,actual)}</strong>
        <span className="cp-pair" title={isRatio(k)?'比率目标按本段目标销售额和目标毛利或广告费计算':'月目标 ÷ 当月天数 × 本段天数。跨月按各自月份分段。'}>{k==='ad_share'?'目标上限':plan==='pace'?'序时目标':'区间目标'}<b>{format(k,target)}</b></span>
        <span className="cp-pair">{plan==='pace'?'序时达成':'达成率'}<b className={met?'od-good':result.score==null?'':'cp-behind'}>{result.text}</b></span>
        {diff!=null&&<span className="cp-pair">差额<b className={tone(diff*direction(k))}>{gap(k,diff)}</b></span>}
        <span className="cp-compare">
            {data.comparison.map((c,i)=>{
                const v=cell(group,k,i===0?'prior':'annual',plan,data.hasCoverage);
                const change=stat.changes[i];
                const title=change?'基期 '+format(k,change.before)+' · 增减 '+gap(k,change.delta)+(change.display==null?' · 基期为零':''):'缺少可比数据';
                return <span key={c.label} title={title}>{c.daily&&!isRatio(k)?'日均':''}{c.label}
                    <b className={tone(v.score)}>{v.text}</b></span>;
            })}
        </span>
    </button>;
}

function Composition({groups,lens,pick,viewAll,selected,imageLookup}:{selected:Indicator;groups:Group[];lens:Lens;pick:(s:string)=>void;viewAll:()=>void;imageLookup?:ProductImageLookup}){
    const metric=isRatio(selected)?'sales_amount':selected;
    const slices=useMemo(()=>{
        const positive=groups.map(g=>{
            const image=cockpitImage(g,lens);
            return {id:g.id,name:lens==='variant'?g.name+' · '+(g.current[0]?.shop_name||''):g.name,n:g.stats[metric].actual,imageAsin:image?.asin,detail:image?.name};
        }).filter(s=>s.n>0).sort((a,b)=>b.n-a.n);
        const total=positive.reduce((s,r)=>s+r.n,0);
        const head=positive.slice(0,5);
        if(positive.length>5)head.push({name:'其他 '+(positive.length-5)+' 项',id:'',n:positive.slice(5).reduce((s,r)=>s+r.n,0),imageAsin:undefined,detail:undefined});
        let offset=0;
        return head.map((s,i)=>{
            const share=s.n/total, start=offset;
            offset+=share;
            return {...s,share,start,color:colors[i]};
        });
    },[groups,metric,lens]);
    return <section className="od-panel cp-mix">
        <header><div><h2>{groupName(lens)}构成</h2><small>{indicators[metric]} · 按正值合计</small></div></header>
        {slices.length?<div className="cp-composition">
            <div className="cp-wheel">
                <svg viewBox="0 0 120 120" aria-label={indicators[metric]+'占比'} role="img">
                    {slices.map(s=><circle key={s.id} cx="60" cy="60" r="49" pathLength="100" fill="none" stroke={s.color}
                        style={{cursor:'pointer'}} onClick={()=>s.id?pick(s.id):viewAll()} strokeWidth={14} strokeDasharray={Math.max(.002,s.share*100-(slices.length===1?0:Math.min(.55,s.share*20)))+' 100'}
                        strokeDashoffset={-s.start*100} transform="rotate(-90 60 60)">
                        <title>{s.name+' '+pct(s.share)}</title></circle>)}
                </svg>
                <span>前三占比<b>{pct(slices.slice(0,3).reduce((n,s)=>n+s.share,0))}</b></span>
            </div>
            <div className="cp-legend">{slices.map(s=><button key={s.id}
                title={s.name+' · '+format(metric,s.n)} onClick={()=>s.id?pick(s.id):viewAll()}>
                <i style={{background:s.color}}/>{s.imageAsin&&<ProductThumb images={imageLookup} asin={s.imageAsin} name={s.detail||s.name}/>}<span>{s.name}</span><b>{pct(s.share)}</b></button>)}</div>
        </div>:<div className="cp-empty">暂无正值记录</div>}
        <button className="od-link cp-all" onClick={viewAll}>查看全部{groupName(lens)} <ChevronRight size={14}/></button>
    </section>;
}

function Matrix({metric,groups,lens,plan,pick,data,mode,setMode,canOpen,imageLookup}:{
    key?:string;metric:Indicator;groups:Group[];lens:Lens;plan:Plan;pick:(s:string)=>void;data:AnalysisData;mode:Mode;
    setMode:(m:Mode)=>void;canOpen:(g:Group)=>boolean;imageLookup?:ProductImageLookup
}){
    const [query,search]=useState(''), needle=useDeferredValue(query.trim().toLowerCase());
    const [order,sort]=useState<Indicator>(metric),[desc,reverse]=useState(true),[page,go]=useState(0);
    React.useEffect(()=>{go(0);sort(metric);reverse(true)},[mode,metric]);
    const labels=keys.map(k=>indicators[k]);
    const {items,peak}=useMemo(()=>{
        const peak=Object.fromEntries(keys.map(k=>[k,0]));
        const items=groups.filter(g=>!needle||g.name.toLowerCase().includes(needle)||g.current.some(r=>[r.product_name,r.child_asin,r.parent_asin,r.shop_name,r.manager].some(v=>v?.toLowerCase().includes(needle))))
            .map(g=>{
                const cells=keys.map(k=>{
                    const c=cell(g,k,mode,plan,data.hasCoverage);
                    peak[k]=Math.max(peak[k],Math.abs(c.value??0));
                    return c;
                });
                return {g,cells,v:cells[keys.indexOf(order)].value};
            });
        items.sort((a,b)=>a.v==null||b.v==null?Number(a.v==null)-Number(b.v==null):(a.v-b.v)*(desc?-1:1));
        return {items,peak};
    },[mode,groups,needle,order,desc,plan,data.hasCoverage,data.dayCount]);
    const pages=Math.ceil(items.length/10), index=Math.max(0,Math.min(pages-1,page));
    const comparison=data.comparison[mode==='annual'?1:0];
    return <section className="od-panel cp-matrix">
        <header><div><h2>{groupName(lens)}对比 <span>{items.length}</span></h2>
            <small>{mode==='actual'?(lens==='variant'?'点击子体查看商品诊断':'点击行继续下钻'):mode==='achievement'?(plan==='pace'?'序时目标':'周期目标')+' · 广告占比越低越好':
                (comparison.daily?'金额和销量按日均 · ':'')+'比率变化用百分点，基期为零显示增减额'}</small></div>
            <div className="cp-tools">
                <label className="od-search"><Search size={15}/><input type="search" placeholder="查找 ASIN、品名" aria-label="在当前列表查找" value={query}
                    onChange={e=>{search(e.target.value);go(0)}}/></label>
                <div className="cp-switch">{(Object.keys(modes) as Mode[]).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{modes[m]}</button>)}</div>
            </div>
        </header>
        <div className="cp-scroll">
            <div className="cp-row cp-head">
                <span>{groupName(lens)}</span>{keys.map((k,i)=><button key={k} aria-pressed={order===k} onClick={()=>{sort(k);reverse(order===k?!desc:true);go(0)}}>
                    {labels[i]}{order===k&&(desc?<ArrowDown size={13}/>:<ArrowUp size={13}/>)}</button>)}
            </div>
            {items.slice(index*10,index*10+10).map(({g,cells})=>{
                const row=g.current.at(-1)||g.bases[0]?.at(-1)||g.bases[1]?.at(-1);
                const info=lens==='variant'?[row?.shop_name,row?.product_name].filter(Boolean).join(' · '):lens==='siteParent'?row?.product_name:'';
                const image=cockpitImage(g,lens);
                return <button key={g.id} className="cp-row" disabled={!canOpen(g)} onClick={()=>pick(g.id)}>
                    <span className="cp-object" title={g.name}>
                        {image&&<ProductThumb images={imageLookup} asin={image.asin} name={image.name||g.name}/>}
                        <span><b>{g.name}</b>{info&&<small title={info}>{info}</small>}
                        {mode==='achievement'&&g.conflicts.length>0?<small className="cp-behind">目标暂算</small>:!g.current.length?<small>本期缺记录</small>:null}</span>
                        {canOpen(g)&&<ChevronRight size={14}/>}
                    </span>
                    {cells.map(({value,text,score},i)=>{
                        const k=keys[i],scale=peak[k]?Math.abs(value??0)/peak[k]:0;
                        const color=mode==='actual'?(value<0?'var(--bad)':'var(--accent)'):score>0?'var(--good)':'var(--bad)';
                        return <span key={k} className={tone(score)} title={labels[i]+' · '+text}
                            style={{background:mode!=='actual'&&mode!=='change'&&score?'color-mix(in srgb,'+color+' '+Math.min(22,5+Math.abs(score)*(isRatio(k)&&mode!=='achievement'?220:30))+'%,transparent)':undefined}}>
                            {(mode==='actual'||mode==='change')&&<i style={{width:scale*100+'%',background:color}}/>}{text}</span>;
                    })}
                </button>;
            })}
        </div>
        {!items.length&&<small className="cp-empty">没有匹配的分组</small>}
        {pages>1&&<div className="cx-pager"><button disabled={!index} aria-label="上一页分组" onClick={()=>go(index-1)}><ChevronLeft size={16}/></button>
            {index+1} / {pages}<button disabled={index+1>=pages} aria-label="下一页分组" onClick={()=>go(index+1)}><ChevronRight size={16}/></button></div>}
    </section>;
}

// 云端换日期时会暂时卸载驾驶台，选择保存在外层工作台。
const sections=['仪表盘','流量广告','库存分析','经营报表'] as const;
const sectionIcons={仪表盘:LayoutDashboard,流量广告:MousePointerClick,库存分析:Boxes,经营报表:Table2};
export function useCockpitControls(){
    const [metric,setMetric]=useState<Indicator>('sales_amount');
    const [basis,setBasis]=useState<Plan>('pace');
    const [section,setSection]=useState<typeof sections[number]>('仪表盘');
    const [adPage,setAdPage]=useState<AdPage>('流量漏斗');
    const [report,setReport]=useState<CampaignReport>();
    return {metric,setMetric,basis,setBasis,section,setSection,adPage,setAdPage,report,setReport};
}
export default function ManagementCockpit(props:Props){
    const {controls,filters,data,products,scope,open,source,corrected}=props;
    const {section,setSection,adPage,setAdPage,report,setReport}=controls;
    const ads=section==='流量广告';
    const wrapper=useRef<HTMLDivElement>(null);
    const childrenMode=atParent(filters);
    const pages=sections.filter(s=>s!=='经营报表'||props.reports);
    const shown=useRef(section);
    useEffect(()=>{
        if(shown.current===section)return;
        shown.current=section;
        wrapper.current?.scrollIntoView({block:'start'});
    },[section]);
    const pick=(p:ProductGroup)=>{
        if(!childrenMode){
            scope?.drill(p.parts,'siteParent');

        }else{
            const item=products.find(r=>r.key===p.id);
            if(item)open(item,ads?(adPage==='流量漏斗'?'流量':'广告'):'毛利');
        }
    };
    const from=filters.startDate,to=data.through?formatDate(data.through):filters.endDate;
    const viewKey=[scopeKey(filters),from,to,adPage].join('/');
    return <div className="cp ds" ref={wrapper}>
        <nav className="ds-nav" aria-label="经营板块">
            {pages.map(s=>{
                const Icon=sectionIcons[s];
                return <button key={s} aria-pressed={section===s} onClick={()=>setSection(s)}><Icon size={16}/>{s}</button>;
            })}
        </nav>
        {ads&&<div className="cp-nav">
            <div className="cp-switch" role="group" aria-label={section+'子板块'}>
                {adPages.map(p=><button key={p} aria-pressed={p===adPage} onClick={()=>setAdPage(p)}>{p}</button>)}
            </div>
            <small>{childrenMode?filters.countries[0]+' · '+filters.parentAsins[0]+' · ':''}{from} 至 {to}{data.hasCoverage?'':' · 区间覆盖不足'}</small>
        </div>}
        {props.scopeBar}
        {ads?<React.Fragment key={viewKey}><AdDesk page={adPage} rows={data.currentRows} imageLookup={props.imageLookup} {...{from,to,report,setReport,childrenMode,pick}}/></React.Fragment>:
            section==='库存分析'?<StockDashboard key={scopeKey(filters)+from+to} initial={childrenMode?'asin':'brand'} inventory={data.stockDate?props.inventory:[]}
                imageLookup={props.imageLookup} date={data.stockDate||''} sales={data.currentRows} days={data.dayCount}/>:
            section==='经营报表'?props.reports:
            <Overview {...props}/>}
    </div>;
}
const count=(v:number|null)=>v==null?'—':Math.round(v).toLocaleString('zh-CN');
function move(now:number|null,base:number|null,points=false){
    if(now==null||base==null)return '—';
    const delta=now-base;
    if(points)return (delta>0?'+':'')+(delta*100).toFixed(1)+' pp';
    if(!base)return '基期为零';
    return (delta>0?'+':'')+(delta/Math.abs(base)*100).toFixed(1)+'%';
}
function TrafficFacts({data}:{data:AnalysisData}){
    const now=useMemo(()=>adMetrics(data.currentRows),[data]);
    const bases=useMemo(()=>data.comparison.map(c=>adMetrics(c.rows)),[data]);
    return <div className="ds-cards cp-traffic">
        <article className="od-panel">
            <small>访问量</small><strong>{count(now.visits)}</strong>
            <small>{now.visits==null?'领星流量待回填，或本段没有可用访问样本':'领星 Sessions-Total · 访问次数'}</small>
            <span className="cp-compare">{data.comparison.map((c,i)=><span key={c.label}>{c.daily?'日均':''}{c.label}
                <b className={tone(now.visits!=null&&bases[i].visits!=null?now.visits-bases[i].visits:null)}>{move(now.visits,bases[i].visits)}</b></span>)}</span>
        </article>
        <article className="od-panel">
            <small>自然订单占比</small><strong>{pct(now.organicShare)}</strong>
            <small>自然订单 {count(now.natural)} · 广告订单 {count(now.paid)}{now.negative?` · ${now.negative} 条负值未计入`:''}</small>
            <span className="cp-compare">{data.comparison.map((c,i)=><span key={c.label}>{c.label}
                <b className={tone(now.organicShare!=null&&bases[i].organicShare!=null?now.organicShare-bases[i].organicShare:null)}>{move(now.organicShare,bases[i].organicShare,true)}</b></span>)}</span>
        </article>
    </div>;
}
function Overview({data,targets,filters,source,corrected,controls,scope,products,open,imageLookup}:Props){
    const {startDate:start,endDate:finish}=filters;
    const end=data.through?formatDate(data.through):'';
    const {metric,setMetric,basis,setBasis}=controls;
    const lens=scope?.lens||defaultLens(filters);
    const [mode,setMode]=useState<Mode>('actual');
    const matrix=useRef<HTMLDivElement>(null);
    const showMatrix=()=>matrix.current?.scrollIntoView({block:'start'});
    const plan=end&&end<finish?basis:'full';
    const {total:group,groups}=useMemo(()=>cockpit(data,targets,start,finish,lens),[data,targets,start,finish,lens]);
    const conflicts=group.conflicts;
    const children=useMemo(()=>new Map(products.map(p=>[p.key,p])),[products]);
    const choose=(id:string)=>{
        const picked=groups.find(g=>g.id===id);
        if(!picked)return;
        if(lens!=='variant')scope?.drill(picked.parts);
        else if(children.has(id))open(children.get(id));
    };
    const row=group.current.find(r=>r.sessions_status!=='cost_only')||group.current[0];
    const parent=atParent(filters);
    const ranked=groups.filter(g=>g.stats[metric].actual!=null)
        .sort((a,b)=>b.stats[metric].actual-a.stats[metric].actual).slice(0,6);
    const contexts=(key:'manager'|'brand'|'sub_category')=>[...new Set(group.current.map(r=>r[key]).filter(Boolean))].join('、');
    return <div className="cp">
        {(parent||end&&end<finish)&&<div className="cp-nav">
            {parent&&<div className="cp-parent">
                {row&&<ProductImageThumb url={resolveProductImage(imageLookup,{asin:filters.parentAsins[0],productName:row.product_name})} asin={filters.parentAsins[0]} label={row.product_name}/>}
                <div><h2>父体分析 · {filters.parentAsins[0]}{row?.product_name&&<span title={row.product_name}>{row.product_name}</span>}</h2>
                    <small>{[filters.countries[0],contexts('brand'),contexts('sub_category'),contexts('manager'),groups.filter(g=>g.current.length).length+' 个店铺子体'].filter(Boolean).join(' · ')}</small></div>
            </div>}
            {end&&end<finish&&<div className="cp-switch" aria-label="达成口径">
                <button aria-pressed={plan==='pace'} onClick={()=>setBasis('pace')}>序时</button>
                <button aria-pressed={plan==='full'} onClick={()=>setBasis('full')}>全周期</button>
            </div>}
        </div>}
        <div className="cp-cards">{keys.map(k=><MetricCard key={k} k={k} group={group} data={data} plan={plan} selected={metric===k} select={()=>setMetric(k)}/>)}</div>
        <TrafficFacts data={data}/>
        <div className="cp-meta">
            {!data.hasCoverage?<strong>区间覆盖不足，暂停达成和对比</strong>:!group.targets.length||group.parts.includes('未分配')?<span>暂无匹配目标</span>:null}
            {!!conflicts.length&&<details><summary>目标待核 · {conflicts.length} 组原表暂算</summary>{conflicts.map(c=><small key={c}>{c}</small>)}</details>}
            <details><summary><Info size={13}/> 指标口径</summary>
                <small>实际 {start} 至 {end||'待核'}。区间目标按月目标 ÷ 当月天数 × 本段天数，跨月分段。序时算至数据截止日，全周期算至所选结束日。冲突目标按原表暂算。</small>
                <small>访问量取领星产品表现 sessions_total；没有合计时，电脑端 sessions 和手机端 sessions_mobile 都有值才相加。自然订单占比 = 自然订单 nature_order_items ÷（自然订单 + 广告订单 ad_order_quantity）。</small>
                {data.comparison.map(c=><small key={c.label}>{c.label} · {formatDate(c.period.start)} 至 {formatDate(c.period.end)} · {!c.base?'基期不足':c.daily?'数量和金额比较日均':'同期合计'}</small>)}
                <small>毛利率为毛利额除以销售额，广告占比为广告费除以销售额。两者目标同样用目标合计计算，变化用百分点（pp）。广告达成按目标占比除以实际占比，其余按实际除以目标。</small>
                <small>变化率按增减额除以基期绝对值，零基期显示增减额。缺记录、缺字段或无有效分母显示 —。库存覆盖按可独立计算的动销商品合计可售量除以区间日均销量。</small>
            </details>
        </div>
        <CockpitTrend {...{metric,group,data,filters,source,corrected,plan}}/>
        <div className="cp-nav">
            <h2>分组分析</h2>
            {!parent&&<div className="cp-switch" role="group" aria-label="分组维度">
                {(scope?.options||availableLenses(filters)).map(l=>
                    <button key={l} aria-pressed={lens===l} onClick={()=>scope?.groupBy(l)}>{groupName(l)}</button>)}
            </div>}
            <label className="od-field">指标<select aria-label="分组分析指标" value={metric} onChange={e=>setMetric(e.target.value as Indicator)}>
                {keys.map(k=><option key={k} value={k}>{indicators[k]}</option>)}
            </select></label>
        </div>
        <div className="ds-pair">
            <Panel title={groupName(lens)+indicators[metric]+'排名'} note={'本期前六 · '+groups.length+' 组'}
                tool={<button className="od-link" onClick={showMatrix}>全部明细 <ChevronRight size={14}/></button>}>
                <Bars images={imageLookup} items={ranked.map(g=>{
                    const image=cockpitImage(g,lens);
                    return {name:lens==='variant'?g.name+' · '+g.current[0]?.shop_name:g.name,
                    value:g.stats[metric].actual,caption:format(metric,g.stats[metric].actual),select:()=>choose(g.id),
                    imageAsin:image?.asin,detail:image?.name};
                })}/>
            </Panel>
            <Composition selected={metric} {...{groups,lens,imageLookup}} pick={choose} viewAll={()=>showMatrix()}/>
        </div>
        <PerformanceCharts data={data} groups={groups} lens={lens} metric={metric} plan={plan} pick={choose} imageLookup={imageLookup}/>
        <div ref={matrix}>
            <Matrix key={lens+scopeKey(filters)+start+finish} {...{metric,groups,lens,plan,data,mode,setMode,imageLookup}} pick={choose}
                canOpen={g=>lens==='variant'?children.has(g.id):!!g.current.length||g.bases.some(b=>b.length)}/>
        </div>
        <OperatingInsights data={data} total={group} inspect={page=>{controls.setAdPage(page);controls.setSection('流量广告')}}/>
    </div>;
}
