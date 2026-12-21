import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ChevronDown,ChevronRight,Search,SlidersHorizontal,X,ArrowLeft} from 'lucide-react';
import type {DataRow,InventoryRow,TargetRow,FilterState,FilterSnapshot,PeriodMode} from '../types';
import {activeFields,availableLenses,candidates,defaultLens,descend,fields,filterNames,hasScope,member,resetScope,retainDates,scopeKey,scopeMatcher,type Field,type Step} from '../utils/workbenchScope';
import type {Lens} from '../utils/cockpit';
import {inventoryMember} from '../utils/stockDashboard';
import {loadSnapshots,saveSnapshot} from '../utils/filterSnapshots';
import {DateRangePicker} from './DateRangePicker';
import './workbench-scope.css';

export function useWorkbenchScope(filters:FilterState,apply:(f:FilterState)=>void,section="manage"){
    const [trail,setTrail]=useState<Step[]>([]);
    const [preferred,setPreferred]=useState<{scope:string;lens:Lens}>();
    const key=scopeKey(filters);
    React.useEffect(()=>{setTrail([]);setPreferred(undefined)},[section]);
    const depth=trail.map(step=>scopeKey(step.after)).lastIndexOf(key);
    const path=depth<0?[]:trail.slice(0,depth+1);
    const options=availableLenses(filters);
    const lens=preferred?.scope===key&&options.includes(preferred.lens)?preferred.lens:defaultLens(filters);
    function replace(f:FilterState){
        setTrail([]);setPreferred(undefined);apply(f);
    }
    function backTo(i:number){
        if(i<0){replace(resetScope(filters));return}
        const step=path[i];
        if(!step)return;
        setTrail(path.slice(0,i));
        setPreferred({scope:scopeKey(step.before),lens:step.lens});
        apply(retainDates(step.before,filters));
    }
    function drill(parts:string[],by:Lens=lens){
        if(by==='variant')return;
        const step=descend(filters,by,parts);
        setTrail([...path,step]);setPreferred(undefined);apply(step.after);
    }
    return {filters,path,options,lens,replace,drill,backTo,groupBy:(value:Lens)=>setPreferred({scope:key,lens:value})};
}
export type WorkbenchScopeState=ReturnType<typeof useWorkbenchScope>;

const queryFields=[['asin','ASIN'],['parent','父ASIN'],['name','品名'],['sku','SKU']] as const;
type QueryField=typeof queryFields[number][0];
const queryLabel=(field?:QueryField)=>queryFields.find(([value])=>value===field)?.[1]||'ASIN';

type Props={key?:string;inventory?:InventoryRow[];scope:WorkbenchScopeState;rows:DataRow[];targets:TargetRow[];mode:PeriodMode;load:(s:FilterSnapshot)=>void;
    startDate?:string;endDate?:string;canUseDay?:boolean;cutoff?:string;onRange?:(start:string,end:string,mode:PeriodMode)=>void};

function useClose(open:boolean,close:()=>void){
    const ref=useRef<HTMLDivElement>(null);
    useEffect(()=>{
        if(!open)return;
        const onDown=(event:MouseEvent)=>{if(ref.current&&!ref.current.contains(event.target as Node))close()};
        const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')close()};
        document.addEventListener('mousedown',onDown);
        document.addEventListener('keydown',onKey);
        return()=>{document.removeEventListener('mousedown',onDown);document.removeEventListener('keydown',onKey)};
    },[open,close]);
    return ref;
}

function MultiSelect({label,allLabel,values,options,onChange}:{label:string;allLabel:string;values:string[];options:[string,string][];onChange:(next:string[])=>void}){
    const [open,setOpen]=useState(false);
    const [query,setQuery]=useState('');
    const close=()=>setOpen(false);
    const ref=useClose(open,close);
    const selected=values.filter(v=>v!=='__NONE__');
    const needle=query.trim().toLowerCase();
    const matches=options.filter(([value,note])=>!needle||(value+' '+note).toLowerCase().includes(needle));
    const title=!selected.length?allLabel:selected.length===1?selected[0]:`${label} ${selected.length}`;
    return <div className="ws-drop" ref={ref}>
        <button type="button" aria-expanded={open} aria-label={label} onClick={()=>setOpen(v=>!v)}>{title}<ChevronDown size={14}/></button>
        {open&&<div className="ws-menu" role="listbox" aria-label={label}>
            <label className="ws-search"><Search size={14}/><input type="search" value={query} placeholder={'搜索'+label} onChange={e=>setQuery(e.target.value)}/></label>
            <button type="button" className="ws-all" onClick={()=>onChange([])}>{allLabel}</button>
            <div className="ws-options">
                {matches.map(([value,note])=><label key={value}>
                    <input type="checkbox" checked={selected.includes(value)} onChange={e=>onChange(e.target.checked?[...selected,value]:selected.filter(v=>v!==value))}/>
                    <span>{value}{note&&<small>{note}</small>}</span>
                </label>)}
                {!matches.length&&<p>没有匹配项</p>}
            </div>
        </div>}
    </div>;
}

function Picker({scope,inventory,rows,targets,mode,load,close,initial}:Props&{close:()=>void;initial?:Field}){
    const ref=useRef<HTMLDialogElement>(null);
    const [draft,setDraft]=useState<FilterState>(scope.filters);
    const [field,choose]=useState<Field>(initial||activeFields(scope.filters).at(-1)||'brands');
    const [query,search]=useState('');
    const [limit,more]=useState(60);
    const [name,rename]=useState('');
    const snapshots=useMemo(loadSnapshots,[]);
    const {startDate,endDate}=draft;
    const stock=useMemo(()=>inventory?.map(inventoryMember)||[],[inventory]);
    const pool=useMemo(()=>[
        ...stock,
        ...rows.filter(r=>r.date>=startDate&&r.date<=endDate),
        ...targets.filter(t=>t.month>=startDate.slice(0,7)&&t.month<=endDate.slice(0,7))
    ],[stock,rows,targets,startDate,endDate]);
    const options=useMemo(()=>candidates(pool,draft,field),[pool,draft,field]);
    const needle=query.trim().toLowerCase();
    const matches=options.filter(([value,label])=>!needle||(value+' '+label).toLowerCase().includes(needle));
    const selected=(draft[field]||[]).filter(v=>v!=='__NONE__');
    const update=(vals:string[])=>setDraft({...draft,[field]:vals});
    const count=useMemo(()=>new Set(rows.filter(r=>r.date>=startDate&&r.date<=endDate).filter(scopeMatcher(draft))
        .map(r=>JSON.stringify([member(r,'countries'),member(r,'parentAsins')]))).size,[draft,rows,startDate,endDate]);
    const stockCount=useMemo(()=>stock.filter(scopeMatcher(draft)).length,[stock,draft]);
    React.useEffect(()=>{ref.current?.showModal()},[]);
    return <dialog ref={ref} className="ws-dialog" aria-label="筛选经营范围" onCancel={close}
        onClick={e=>{if(e.target===e.currentTarget)close()}}>
        <div>
            <header><b>更多筛选</b><button aria-label="关闭筛选" onClick={close}><X size={18}/></button></header>
            <div className="ws-columns">
                <div className="ws-dims">{fields.map(k=><button key={k} aria-pressed={field===k}
                    onClick={()=>{choose(k);search('');more(60)}}>
                    {filterNames[k]}{!!draft[k]?.length&&<b>{draft[k].includes('__NONE__')?0:draft[k].length}</b>}
                </button>)}</div>
                <div className="ws-choices">
                    <label><Search size={16}/><input key={field} autoFocus type="search" aria-label={'搜索'+filterNames[field]}
                        placeholder={'搜索'+filterNames[field]+(field.endsWith('Asins')?'或品名':'')} value={query}
                        onChange={e=>{search(e.target.value);more(60)}}/></label>
                    <div className="ws-tools"><button onClick={()=>update([])}>不限{filterNames[field]}</button>
                        {needle&&matches.length>0&&<button onClick={()=>update(matches.map(([v])=>v))}>仅选搜索结果 ({matches.length})</button>}</div>
                    <div className="ws-list" key={field+query}>{matches.slice(0,limit).map(([v,label])=>
                        <div key={v}><label><input type="checkbox" checked={selected.includes(v)}
                            onChange={e=>update(e.target.checked?[...selected,v]:selected.filter(n=>n!==v))}/>
                            <span>{v}{label&&<small>{label}</small>}</span></label>
                            <button onClick={()=>{scope.replace({...draft,[field]:[v]});close()}} aria-label={'仅选'+v}>仅选</button></div>)}
                        {matches.length>limit&&<button onClick={()=>more(limit+100)}>加载更多</button>}
                        {!matches.length&&<p>没有匹配项，可放宽其他条件</p>}
                    </div>
                </div>
            </div>
            <footer>
                <div className="ws-tools"><button onClick={()=>setDraft(resetScope(draft))}>清空条件</button>
                    <span>{count?'匹配 '+count+' 个站点父体':'当前范围无本期业绩'}{stockCount?' · 库存 '+stockCount+' 行':''}</span>
                    <button className="tl-primary" onClick={()=>{
                        if(name.trim())saveSnapshot(name.trim(),draft,mode);
                        scope.replace(draft);close();
                    }}>应用筛选</button></div>
                <details><summary>常用筛选</summary>
                    {snapshots.map(s=><button key={s.id} onClick={()=>{load(s);close()}}>{s.name} · {s.filters.startDate} 至 {s.filters.endDate}</button>)}
                    <input maxLength={12} value={name} aria-label="保存筛选名称" placeholder="填写名称，应用时保存" onChange={e=>rename(e.target.value)}/>
                </details>
            </footer>
        </div>
    </dialog>;
}
export function WorkbenchScope(props:Props){
    const [open,setOpen]=useState(false);
    const {filters,path,backTo,replace}=props.scope;
    const [draftQuery,setDraftQuery]=useState(filters.query||'');
    const [fieldOpen,setFieldOpen]=useState(false);
    const fieldRef=useClose(fieldOpen,()=>setFieldOpen(false));
    useEffect(()=>{setDraftQuery(filters.query||'')},[filters.query]);
    const stock=useMemo(()=>props.inventory?.map(inventoryMember)||[],[props.inventory]);
    const pool=useMemo(()=>[
        ...stock,
        ...props.rows.filter(r=>r.date>=filters.startDate&&r.date<=filters.endDate),
        ...props.targets.filter(t=>t.month>=filters.startDate.slice(0,7)&&t.month<=filters.endDate.slice(0,7))
    ],[stock,props.rows,props.targets,filters.startDate,filters.endDate]);
    const countries=useMemo(()=>candidates(pool,filters,'countries'),[pool,filters]);
    const shops=useMemo(()=>candidates(pool,filters,'shops'),[pool,filters]);
    const applyQuery=(next=draftQuery)=>replace({...filters,query:next.trim(),queryField:filters.queryField||'asin',queryFuzzy:filters.queryFuzzy!==false});
    const base=path[0]?.before||filters;
    const extra=activeFields(base).filter(k=>k!=='countries'&&k!=='shops'&&!path.some(step=>step.after[k]!==step.before[k]));
    const narrowed=hasScope(base)||path.length>0;
    return <div className="ws-bar">
        <div className="ws-main">
            {props.startDate&&props.endDate&&props.onRange&&<DateRangePicker bar startDate={props.startDate} endDate={props.endDate} periodMode={props.mode}
                canUseDay={props.canUseDay} cutoff={props.cutoff} onChange={props.onRange}/>}
            <MultiSelect label="国家" allLabel="全部国家" values={filters.countries||[]} options={countries}
                onChange={values=>replace({...filters,countries:values})}/>
            <MultiSelect label="店铺" allLabel="全部店铺" values={filters.shops||[]} options={shops}
                onChange={values=>replace({...filters,shops:values})}/>
            <div className="ws-query">
                <div className="ws-drop" ref={fieldRef}>
                    <button type="button" aria-expanded={fieldOpen} aria-label="搜索字段" onClick={()=>setFieldOpen(v=>!v)}>{queryLabel(filters.queryField)}<ChevronDown size={14}/></button>
                    {fieldOpen&&<div className="ws-menu ws-fields">
                        {queryFields.map(([value,label])=><button key={value} type="button" aria-pressed={(filters.queryField||'asin')===value}
                            onClick={()=>{replace({...filters,queryField:value,queryFuzzy:filters.queryFuzzy!==false});setFieldOpen(false)}}>{label}</button>)}
                    </div>}
                </div>
                <label className="ws-find"><Search size={14}/>
                    <input type="search" aria-label="搜索" placeholder="请输入搜索内容" value={draftQuery}
                        onChange={e=>setDraftQuery(e.target.value)}
                        onBlur={()=>{if((filters.query||'')!==draftQuery.trim())applyQuery()}}
                        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();applyQuery()}}}/>
                </label>
                <button type="button" className="ws-fuzzy" aria-pressed={filters.queryFuzzy!==false}
                    onClick={()=>replace({...filters,queryFuzzy:filters.queryFuzzy===false})}>{filters.queryFuzzy===false?'精确':'模糊'}</button>
            </div>
            <button className="ws-filter" onClick={()=>setOpen(true)}><SlidersHorizontal size={15}/>更多筛选</button>
        </div>
        <nav aria-label="经营分析路径">
            <button disabled={!narrowed} title="清除全部条件，保留时间范围" onClick={()=>backTo(-1)}>{narrowed?'返回整体':'整体'}</button>
            {filters.query?.trim()&&<React.Fragment><ChevronRight size={14}/>
                <button title={filters.query} aria-label={'移除搜索 '+filters.query} onClick={()=>replace({...filters,query:''})}>{queryLabel(filters.queryField)} {filters.query}<X size={12}/></button>
            </React.Fragment>}
            {!!filters.countries?.length&&<React.Fragment><ChevronRight size={14}/>
                <button title={filters.countries.join('、')} aria-label="移除国家筛选" onClick={()=>replace({...filters,countries:[]})}>{filters.countries.length===1?filters.countries[0]:'国家 '+filters.countries.length}<X size={12}/></button>
            </React.Fragment>}
            {!!filters.shops?.length&&<React.Fragment><ChevronRight size={14}/>
                <button title={filters.shops.join('、')} aria-label="移除店铺筛选" onClick={()=>replace({...filters,shops:[]})}>{filters.shops.length===1?filters.shops[0]:'店铺 '+filters.shops.length}<X size={12}/></button>
            </React.Fragment>}
            {extra.map(k=>{
                const vals=base[k], label=filterNames[k]+' '+(vals.includes('__NONE__')?'未选择':vals.length===1?vals[0]:vals.length+' 项');
                return <React.Fragment key={k}><ChevronRight size={14}/>
                    <button title={vals.join('、')} aria-label={'移除'+label} onClick={()=>replace({...filters,[k]:[]})}>{label}<X size={12}/></button>
                </React.Fragment>;
            })}
            {path.map((s,i)=><React.Fragment key={i}><ChevronRight size={14}/>
                <button disabled={i===path.length-1} onClick={()=>backTo(i+1)}>{s.label}</button></React.Fragment>)}
        </nav>
        {!!path.length&&<button onClick={()=>backTo(path.length-1)}><ArrowLeft size={14}/>上一级</button>}
        {open&&<Picker {...props} close={()=>setOpen(false)}/>}
    </div>;
}
