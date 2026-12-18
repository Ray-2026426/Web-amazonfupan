import './operating-desk.css';
import './contribution.css';
import React,{useMemo,useState} from 'react';
import {ChevronRight,ChevronLeft,ArrowDownUp,Download,ArrowUpRight,ChevronDown} from 'lucide-react';
import {breakdown,summaryRows,sumRows,comparisonAt,dimensions,identity,measures,profitDrivers,groupProfitDrivers,progress,reconcile,type AnalysisData,type Contribution,type Dimension,type Measure} from '../utils/contribution';
import type {TargetRow} from '../types';
import type {Diagnosis} from '../utils/signals';
import {formatDate} from '../utils';

export function AnalysisDownload(options:import('../utils/analysisExport').Options) {
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    async function save(){
        setBusy(true);
        setError('');
        try{
            const {downloadAnalysis}=await import('../utils/analysisExport');
            await downloadAnalysis(options);
        } catch(e){
            setError('导出失败 · '+(e instanceof Error?e.message:'请重试'));
        } finally {setBusy(false)}
    }
    return <>
        <button disabled={busy||!(options.selection??options.groups)?.length} title="父体汇总、子体明细和统计口径"
            onClick={save}><Download size={14}/>{busy?'生成中…':'Excel 分表'}</button>
        {error&&<small role="alert" className="od-bad">{error}</small>}
    </>;
}

const moneyFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
export const amount=(v:number|null,field:Measure='gross_profit',signed=false)=>v==null||!Number.isFinite(v)?'—':
    (v<-.00499?'−':signed&&v>.00499?'+':'')+(field==='sales_quantity'?'':'$')+moneyFormat.format(Math.abs(v));
export const percent=(v:number|null,signed=false)=>v==null?'—':(v>0&&signed?'+':'')+(v*100).toFixed(1)+'%';
export const tone=(v:number|null)=>v==null||Math.abs(v)<.005?'':v<0?'od-bad':'od-good';
const short=(date:Date)=>formatDate(date).slice(2).replaceAll('-','/');
function ChangeCell({value,field}:{value:ReturnType<typeof comparisonAt>;field:Measure}){
    return <span className={field==='ad_spend'?'':tone(value?.delta)}>{amount(value?.delta,field,true)}
        {value&&<small>{value.rate==null?'基期为零':percent(value.rate,true)}</small>}</span>;
}
const targetPeriod=(data:AnalysisData)=>data.through?formatDate(data.through):'';

export function CombinedSummary({data,start,finish,targets,field,setField}:{
    data:AnalysisData;start:string;finish:string;targets:TargetRow[];field:Measure;setField?:(k:Measure)=>void
}){
    const end=targetPeriod(data);
    const daysLeft=Math.max(0,(Date.parse(finish)-Date.parse(end))/86400000);
    const summary=useMemo(()=>summaryRows(data,targets,start,finish,end),[targets,data,start,finish,end]);
    const flagged=[...new Set((Object.keys(measures) as Measure[]).flatMap(k=>summary[k].conflicts))];
    const period=(key:Measure)=>summary[key].total;
    return <section className="cx-summary od-panel" aria-label="目标与同环比">
        <div className="cx-summary-row cx-labels"><span>经营指标</span><span>本期实际</span><span>周期目标</span><span>序时应达</span><span>序时达成</span><span>序时差额</span>
            {data.comparison.map(c=><span key={c.label}>{c.daily?'日均':''}{c.label}<small>{short(c.period.start)}–{short(c.period.end)}</small></span>)}</div>
        {(['gross_profit','sales_amount','sales_quantity','ad_spend'] as Measure[]).map(k=>{
            const {actual:cur,total:plan,expected:expect,conflicts,changes}=summary[k];
            const {gap,rate}=progress(cur,expect);
            return <div key={k} className="cx-summary-row" data-active={field===k}>
                {setField?<button className="cx-label" aria-pressed={field===k} onClick={()=>setField(k)}>{measures[k]}<ChevronRight size={13}/></button>:<b>{measures[k]}</b>}
                <b data-key="本期实际">{amount(cur,k)}</b>
                <span data-key="周期目标">{amount(plan,k)}{!!conflicts.length&&<small>原表暂算</small>}</span>
                <span data-key="序时应达">{amount(expect,k)}</span>
                <span data-key="序时达成">{percent(rate)}</span>
                <span data-key="序时差额" className={k==='ad_spend'?'':tone(gap)}>{amount(gap,k,true)}</span>
                {data.comparison.map((c,i)=><div key={c.label} data-key={(c.daily?'日均':'')+c.label}><ChangeCell field={k} value={changes[i]}/></div>)}
            </div>;
        })}
        <div className="cx-foot"><span>毛利率 <b>{percent(data.current.sales_amount>0?data.current.gross_profit/data.current.sales_amount:null)}</b></span>
            <span>周期毛利达成 <b>{percent(data.hasCoverage?progress(summary.gross_profit.actual,period('gross_profit')).rate:null)}</b></span>
            {data.hasCoverage&&data.currentRows.length>0&&daysLeft>0 && period('gross_profit')!=null&&<span>剩余日均需 <b>{amount(Math.max(0,period('gross_profit')-data.current.gross_profit)/daysLeft)}</b></span>}
            <span>{!data.hasCoverage?'覆盖不足，暂停达成与对比':!targets.length?'暂无匹配目标':period('gross_profit')==null?'目标月份或指标不完整':'广告达成为预算使用率'}</span>
            <span>— 缺少可比数据</span>
            <details><summary>对比口径</summary>
                <small>实际 {start} 至 {end||'待核'} · 序时应达按各月目标和已过自然日计算。非正目标只列差额。</small>
                {data.comparison.map(c=><small key={c.label}>{c.label} · {formatDate(c.period.start)} 至 {formatDate(c.period.end)} · {!c.base?'基期不足':c.daily?'整月归档，只对比日均':'同期合计'}</small>)}
                <small>变化率 = 差额 ÷ 基期绝对值。基期为零时只列增减额。</small>
            </details>
            {!!flagged.length&&<details><summary>目标待核 · {flagged.length} 组</summary>
                <p>总览沿用原表合计。存在多行目标或父子重叠的分组暂停计算相应达成与差额。</p>
                {flagged.map(label=><small key={label}>{label}</small>)}</details>}
        </div>
    </section>;
}
const sortNames=['环比减少','环比增加','序时差额','同比减少','本期最高'];
function sortable(v:number|null){return v??Infinity}
function orderValue(g:Contribution,sort:number){
    return sortable([g.prior?.delta,g.prior?-g.prior.delta:null,g.gap,g.annualChange?.delta,g.actual==null?null:-g.actual][sort]);
}
function exportGroups(groups:Contribution[],dimension:Dimension,field:Measure,data:AnalysisData,start:string,version:string){
    const rows=[['维度',dimensions[dimension],'指标',measures[field],'范围',start,targetPeriod(data),'口径',version,'生成时间',new Date().toISOString()],
        ['名称','店铺（子体）','站点（子体）','本期','序时应达','达成率','差额',...data.comparison.flatMap(c=>[(c.daily?'日均':'')+c.label+'增减',c.label+'变化率',formatDate(c.period.start)+' 至 '+formatDate(c.period.end)+(c.daily?' 日均':' 合计')]),'状态'],
        ...groups.map(g=>[g.name,dimension==='child_asin'?g.row?.shop_name:'',dimension==='child_asin'?g.row?.country:'',g.actual,g.plan,g.rate,g.gap,
            ...[g.prior,g.annualChange].flatMap(c=>[c?.delta,c?.rate,c?.before]),g.status])];
    const csv=rows.map(row=>row.map(v=>typeof v==='number'?String(v):'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const a=document.createElement('a');
    a.download='TELOS-'+dimensions[dimension]+'贡献-'+start+'.csv';
    a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

type Props={data:AnalysisData;targets:TargetRow[];products:Diagnosis[];start:string;finish:string;
    version:string;open:(p:Diagnosis)=>void;follow:(p:Diagnosis)=>void;tracked:(p:Diagnosis)=>boolean;compact?:boolean};
export default function ContributionBoard({data,targets,products,start,finish,version,open,follow,tracked,compact}:Props){
    const [expanded,setExpanded]=useState(false);
    const evidence=React.useRef<HTMLElement>(null);
    const lastSelection=React.useRef<HTMLButtonElement>(null);
    const choose=(id:string,button:HTMLButtonElement)=>{
        select(id);setExpanded(true);setChild('');setEntryPage(0);lastSelection.current=button;
        if(evidence.current&&getComputedStyle(evidence.current).position==='static'){
            requestAnimationFrame(()=>{evidence.current?.focus({preventScroll:true});evidence.current?.scrollIntoView({block:'start'})});
        }
    };
    const [field,setField]=useState<Measure>('gross_profit');
    const [by,setBy]=useState<Dimension>('parent_asin');
    const [sort,setSort]=useState(0);
    const [page,setPage]=useState(0);
    const [selection,select]=useState('');
    const [path,setPath]=useState<{by:Dimension;id:string;name:string;page:number}[]>([]);
    const [child,setChild]=useState('');
    const [entryPage,setEntryPage]=useState(0);
    const end=targetPeriod(data);
    React.useEffect(()=>{setPath([]);select('');setChild('');setEntryPage(0);setPage(0)},[start,finish]);
    const scoped=useMemo(()=>{
        if(!path.length)return {data,targets};
        const match=(r:TargetRow|AnalysisData['currentRows'][number])=>path.every(p=>identity(r,p.by)===p.id);
        return {targets:targets.filter(match),data:{...data,currentRows:data.currentRows.filter(match),
            comparison:data.comparison.map(c=>({...c,rows:c.rows.filter(match)}))}};
    },[path,data,targets]);
    const groups=useMemo(()=>breakdown(scoped.data,scoped.targets,by,field,start,end)
        .sort((a,b)=>orderValue(a,sort)-orderValue(b,sort)||(b.actual??-Infinity)-(a.actual??-Infinity)||a.name.localeCompare(b.name)),
        [scoped,by,field,start,end,sort]);
    const size=12;
    const pages=Math.ceil(groups.length/size);
    const index=Math.max(0,Math.min(page,pages-1));
    const displayed=groups.slice(index*size,(index+1)*size);
    const selected=displayed.find(g=>g.id===selection)||displayed[0];
    const sortedItems=useMemo(()=>selected?breakdown(scoped.data,scoped.targets,'child_asin',field,start,end,{by,id:selected.id})
        .sort((a,b)=>orderValue(a,sort)-orderValue(b,sort)||(b.actual??-Infinity)-(a.actual??-Infinity)):[],[scoped,selected,field,start,end,by,sort]);
    const items=useMemo(()=>{
        if(sort!==0||sortedItems.length<5)return sortedItems;
        const best=sortedItems.slice().reverse().find(g=>g.prior?.delta>0);
        if(!best||sortedItems.slice(0,4).includes(best))return sortedItems;
        return [...sortedItems.slice(0,3),best,...sortedItems.slice(3).filter(g=>g!==best)];
    },[sortedItems,sort]);
    const childIndex=Math.max(0,Math.min(entryPage,Math.ceil(items.length/4)-1));
    const batch=items.slice(childIndex*4,childIndex*4+4);
    const item=batch.find(g=>g.id===child)||batch[0];
    const diag=item&&products.find(p=>p.key===item.id);
    const rollup=useMemo(()=>{
        const current=sumRows(scoped.data.currentRows,field),previous=sumRows(scoped.data.comparison[0].rows,field);
        return reconcile(groups,comparisonAt(current,previous,data.comparison[0],data.dayCount)?.delta);
    },[scoped,field,groups,data]);
    const peak=groups.reduce((max,g)=>Math.max(max,Math.abs(g.prior?.delta||0)),1);
    const reset=(dimension:Dimension)=>{setBy(dimension);select('');setPage(0);setChild('');setEntryPage(0)};
    function goLevel(dimension:Dimension){reset(dimension);setPath([])}
    function drill(){
        setPath([...path,{by,id:selected.id,name:selected.name,page:index}]);
        reset(by==='parent_asin'?'child_asin':'parent_asin');
    }
    const scopeLabel=(g:Contribution)=>{
        const rows=g.current.length?g.current:g.previous;
        const sites=new Set(rows.map(r=>r.country)),shops=new Set(rows.map(r=>r.sid||r.shop_name)),owners=new Set(rows.map(r=>r.manager));
        return [sites.size>1?sites.size+' 站':rows[0]?.country,shops.size>1?shops.size+' 店':rows[0]?.shop_name,
            owners.size>1?owners.size+' 位负责人':rows[0]?.manager].filter(Boolean).join(' · ');
    };
    const combined=useMemo(()=>selected&&field==='gross_profit'&&by!=='child_asin'
        ?groupProfitDrivers(selected,data.comparison[0].daily):null,[selected,field,by,data]);
    const driver=item&&!data.comparison[0].daily?profitDrivers(item.current,item.previous):null;
    return <div className="cx-wrap">
        {!compact&&<CombinedSummary {...{data,start,finish,targets,field}} setField={k=>{setField(k);reset(by)}}/>}
        <div className={expanded?"cx-split":"cx-split cx-wide"}>
            <section className="od-panel cx-table">
                <header><h2>{measures[field]}贡献</h2>
                    <div className="od-controls od-dims">
                    {(Object.keys(dimensions) as Dimension[]).map(d=><button key={d} aria-pressed={by===d} onClick={()=>goLevel(d)}>{dimensions[d]}</button>)}
                    </div>
                </header>
                <div className="cx-tools">
                    {path.length>0?<button className="od-link" onClick={()=>{const p=path.at(-1);setPath(path.slice(0,-1));reset(p.by);setPage(p.page);select(p.id)}}><ChevronLeft size={14}/>{path.map(p=>p.name).join(' / ')}</button>:<small>共 {groups.length} 项</small>}
                    <label><ArrowDownUp size={14}/><select aria-label="贡献排序" value={sort} onChange={e=>{setSort(+e.target.value);reset(by)}}>{sortNames.map((k,i)=><option key={i} value={i}>{k}</option>)}</select></label>
                    <button aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'收起证据':'展开证据'}</button>
                    <AnalysisDownload data={scoped.data} targets={scoped.targets} start={start} end={end}
                        version={version} scope={path.map(p=>p.name).join(' / ')||'当前筛选全部分组'} field={field} by={by} groups={groups}/>
                    <button aria-label="导出全部贡献" title="导出全部贡献 CSV" onClick={()=>exportGroups(groups,by,field,data,start,version)}><Download size={15}/></button>
                    {pages>1&&<div className="cx-pager"><button disabled={!index} aria-label="上一页贡献" onClick={()=>{setPage(index-1);setEntryPage(0)}}><ChevronLeft size={16}/></button>{index+1}/{pages}<button disabled={index+1>=pages} aria-label="下一页贡献" onClick={()=>{setPage(index+1);setEntryPage(0)}}><ChevronRight size={16}/></button></div>}
                </div>
                <div className="od-scroll"><table aria-label="目标达成和同环比贡献"><thead><tr>
                    <th>{dimensions[by]}</th><th>本期</th><th>应达 / 达成</th><th>差额</th>
                    {data.comparison.map(c=><th key={c.label}>{c.daily?'日均':''}{c.label}</th>)}
                </tr></thead><tbody>{displayed.map(g=><tr key={g.id} data-picked={selected===g} onClick={e=>choose(g.id,e.currentTarget.querySelector('button'))}>
                    <td><button aria-pressed={selected===g}><span>{g.name}</span><ChevronRight size={13}/></button>
                    <small title={g.row?.product_name}>{g.status||(by==='child_asin'?g.row?.shop_name:by==='parent_asin'?scopeLabel(g):'')}</small></td>
                    <td data-col="本期">{amount(g.actual,field)}</td>
                    <td data-col="应达 / 达成">{amount(g.plan,field)}<small>{percent(g.rate)}</small></td>
                    <td data-col="差额" className={field==='ad_spend'?'':tone(g.gap)}>{amount(g.gap,field,true)}</td>
                    <td data-col={data.comparison[0].daily?'日均环比':'环比'}><ChangeCell field={field} value={g.prior}/>
                        {g.prior&&<i className={'cx-bar '+(field==='ad_spend'?'':tone(g.prior.delta))} style={{width:Math.abs(g.prior.delta)*100/peak+'%'}}/>}</td>
                    <td data-col={data.comparison[1].daily?'日均同比':'同比'}><ChangeCell field={field} value={g.annualChange}/></td>
                </tr>)}</tbody></table></div>
                <div className="cx-foot">{data.comparison[0].base?<><b>{data.comparison[0].daily?'日均环比':'环比'}</b>
                    <span>减少 {amount(rollup.loss,field)}</span><span>增加 {amount(rollup.gain,field,true)}</span>
                    {(!!rollup.unmatched||Math.abs(rollup.balance)>.005)&&<span>待核 {rollup.unmatched} 项 · 余额 {amount(rollup.balance,field,true)}</span>}</>: '缺少完整上期数据，暂不拆分变化'}</div>
            </section>
            <aside hidden={!expanded} ref={evidence} tabIndex={-1} className="od-panel cx-evidence" aria-label="所选对象的商品证据" aria-live="polite">
                <button className="cx-back od-link" onClick={()=>{const button=evidence.current?.parentElement?.querySelector<HTMLButtonElement>('tr[data-picked=true] button')||lastSelection.current;button?.focus();button?.scrollIntoView({block:'center'})}}><ChevronLeft size={14}/>返回贡献表</button>
                {selected?<><div className="od-between"><h3>{selected.name}</h3>
                    {by!=='child_asin'&&<button className="od-link" onClick={drill}>{by==='parent_asin'?'展开变体':'展开父体'}<ChevronDown size={14}/></button>}</div>
                    <small>{selected.row?.product_name||dimensions[by]} · {items.length} 个店铺商品</small>
                    {by==='parent_asin'&&<small>{scopeLabel(selected)}</small>}
                    {selected.prior&&<div className="cx-current"><b className={field==='ad_spend'?'':tone(selected.prior.delta)}>{amount(selected.prior.delta,field,true)}</b>
                        <span>{data.comparison[0].daily?'日均':''}{measures[field]}环比{selected.prior.delta!==0&&' · 占'+(selected.prior.delta<0?'减少':'增加')+'额 '+percent(selected.prior.delta/(selected.prior.delta<0?rollup.loss:rollup.gain))}</span></div>}
                    {combined&&<div>
                        <small>按变体汇总 · {combined.comparable} 个量利可比</small>
                        <div className="cx-bridge">
                            <span>销量影响 <b>{amount(combined.volume,field,true)}</b></span>
                            <span>单件毛利影响 <b>{amount(combined.unit,field,true)}</b></span>
                            {Math.abs(combined.costOnly)>=.005&&<span>仅成本变化 <b>{amount(combined.costOnly,field,true)}</b></span>}
                            {Math.abs(combined.unallocated)>=.005&&<span>无有效销量 <b>{amount(combined.unallocated,field,true)}</b></span>}
                            {(combined.oneSided>0||Math.abs(combined.balance)>=.005)&&<span>缺记录或归属待核 <b>{amount(combined.balance,field,true)}</b></span>}
                        </div>
                    </div>}
                    <div className="cx-child-list">{batch.map(g=><button key={g.id} aria-pressed={g===item} onClick={()=>setChild(g.id)}>
                        <span>{g.name}<small>{g.row?.country} · {g.row?.shop_name}</small></span>
                        <span>{amount(g.actual,field)}<small className={field==='ad_spend'?'':tone(g.prior?.delta)}>{g.status||((data.comparison[0].daily?'日均':'')+'环比 '+amount(g.prior?.delta,field,true))}</small></span>
                    </button>)}</div>
                    {items.length>4&&<div className="cx-pager"><button disabled={!childIndex} onClick={()=>setEntryPage(childIndex-1)}>上一组</button>{childIndex+1}/{Math.ceil(items.length/4)}<button disabled={(childIndex+1)*4>=items.length} onClick={()=>setEntryPage(childIndex+1)}>下一组</button></div>}
                    {item&&<div className="cx-spot">
                        <b>{item.row?.product_name||item.name}</b>
                        <small>{item.row?.manager||'待分配'} · {item.plan==null?'无可分配子体目标':'序时达成 '+percent(item.rate)} · 同比{data.comparison[1].daily?'日均':''} {amount(item.annualChange?.delta,field,true)}</small>
                        {driver?.bridge&&field==='gross_profit'&&<div className="cx-bridge"><span>销量影响 <b>{amount(driver.bridge.volume,field,true)}</b></span><span>单件毛利影响 <b>{amount(driver.bridge.unit,field,true)}</b></span>{Math.abs(driver.costOnly)>.005&&<span>仅成本变化 {amount(driver.costOnly,field,true)}</span>}</div>}
                        {diag&&((!data.comparison[0].daily&&diag.previousRows.length!==item.previous.length)||diag.currentRows.length!==item.current.length)&&
                            <small>期间归属有变动。此处按所选分组计算，诊断显示该店铺商品在筛选范围内的全部记录。</small>}
                        <p>{diag?.signals[0]?.evidence||item.status||'查看证据与样本覆盖'}</p>
                    </div>}
                    {diag?.signals.length>0&&<small>先查 · {diag.signals[0].next}</small>}
                    {diag?<div className="od-between"><button className="od-link" onClick={()=>open(diag)}>查看诊断 <ArrowUpRight size={15}/></button><button className="od-primary" onClick={()=>follow(diag)}>{tracked(diag)?'查看行动':'建立跟进'}</button></div>:
                        <small>缺少可关联的本期明细，请检查数据范围与店铺归属。</small>}
                </>:<small>当前维度暂无可比对象</small>}
            </aside>
        </div>
    </div>
}
