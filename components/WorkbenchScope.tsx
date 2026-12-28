import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ChevronDown,ChevronRight,Search,SlidersHorizontal,X,ArrowLeft} from 'lucide-react';
import type {DataRow,InventoryRow,TargetRow,FilterState,FilterSnapshot,PeriodMode} from '../types';
import {activeFields,availableLenses,candidates,defaultLens,descend,filterNames,hasScope,resetScope,retainDates,scopeKey,type Step} from '../utils/workbenchScope';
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

const extraFields=[['managers','负责人'],['brands','品牌'],['subCategories','二级类目'],['parentAsins','父ASIN'],['childAsins','子ASIN'],['productNames','品名']] as const;

function FieldSelect({label,values,options,onChange}:{label:string;values:string[];options:[string,string][];onChange:(next:string[])=>void}){
    const [open,setOpen]=useState(false);
    const [query,setQuery]=useState('');
    const [limit,more]=useState(80);
    const menuRef=useRef<HTMLDivElement>(null);
    const close=()=>{setOpen(false);setQuery('');more(80)};
    const ref=useClose(open,close);
    useEffect(()=>{
        if(!open)return;
        const place=()=>{
            const menu=menuRef.current;
            const button=menu?.parentElement?.querySelector(':scope > button');
            if(!menu||!(button instanceof HTMLElement))return;
            const rect=button.getBoundingClientRect();
            const below=window.innerHeight-rect.bottom-16;
            const above=rect.top-16;
            const up=below<420&&above>below;
            menu.classList.toggle('ws-menu-up',up);
            menu.style.maxHeight=Math.max(180,Math.min(480,up?above:below))+'px';
        };
        place();
        window.addEventListener('resize',place);
        return()=>window.removeEventListener('resize',place);
    },[open]);
    useEffect(()=>{
        if(!open)return;
        const onKey=(event:KeyboardEvent)=>{
            if(event.key!=='Escape')return;
            event.preventDefault();
            event.stopImmediatePropagation();
            close();
        };
        document.addEventListener('keydown',onKey,true);
        return()=>document.removeEventListener('keydown',onKey,true);
    },[open]);
    const selected=values.filter(v=>v!=='__NONE__');
    const needle=query.trim().toLowerCase();
    const matches=options.filter(([value,note])=>!needle||(value+' '+note).toLowerCase().includes(needle));
    return <div className="ws-field" ref={ref}>
        <span>{label}</span>
        <div className="ws-drop">
            <button type="button" aria-expanded={open} aria-label={label} onClick={()=>setOpen(v=>!v)}>
                {selected.length?<><em>{selected[0]}</em>{selected.length>1&&<b>+{selected.length-1}</b>}</>:null}
                <ChevronDown size={14}/>
            </button>
            {open&&<div className="ws-menu" role="listbox" aria-label={label} ref={menuRef}>
                <label className="ws-search"><Search size={14}/><input type="search" autoFocus value={query} placeholder={'搜索'+label} onChange={e=>{setQuery(e.target.value);more(80)}}/></label>
                <button type="button" className="ws-all" onClick={()=>onChange([])}>不限{label}</button>
                {needle&&matches.length>0&&<button type="button" className="ws-all" onClick={()=>onChange(matches.map(([v])=>v))}>仅选搜索结果 ({matches.length})</button>}
                <div className="ws-options">
                    {matches.slice(0,limit).map(([value,note])=><label key={value}>
                        <input type="checkbox" checked={selected.includes(value)} onChange={e=>onChange(e.target.checked?[...selected,value]:selected.filter(v=>v!==value))}/>
                        <span>{value}{note&&<small>{note}</small>}</span>
                    </label>)}
                    {matches.length>limit&&<button type="button" className="ws-all" onClick={()=>more(limit+100)}>加载更多</button>}
                    {!matches.length&&<p>没有匹配项</p>}
                </div>
            </div>}
        </div>
    </div>;
}

function Picker({scope,inventory,rows,targets,mode,load,close}:Props&{close:()=>void}){
    const ref=useRef<HTMLDialogElement>(null);
    const [draft,setDraft]=useState<FilterState>(scope.filters);
    const [name,rename]=useState('');
    const snapshots=useMemo(loadSnapshots,[]);
    const {startDate,endDate}=draft;
    const stock=useMemo(()=>inventory?.map(inventoryMember)||[],[inventory]);
    const pool=useMemo(()=>[
        ...stock,
        ...rows.filter(r=>r.date>=startDate&&r.date<=endDate),
        ...targets.filter(t=>t.month>=startDate.slice(0,7)&&t.month<=endDate.slice(0,7))
    ],[stock,rows,targets,startDate,endDate]);
    React.useEffect(()=>{ref.current?.showModal()},[]);
    return <dialog ref={ref} className="ws-dialog" aria-label="更多筛选" onCancel={e=>{
            if(ref.current?.querySelector('.ws-menu')){e.preventDefault();return}
            close();
        }} onClick={e=>{if(e.target===e.currentTarget)close()}}>
        <div>
            <div className="ws-grid">
                {extraFields.map(([field,label])=><React.Fragment key={field}><FieldSelect label={label} values={draft[field]||[]}
                    options={candidates(pool,draft,field)} onChange={vals=>setDraft({...draft,[field]:vals})}/></React.Fragment>)}
            </div>
            <footer>
                <details><summary>常用筛选</summary>
                    {snapshots.map(s=><button key={s.id} onClick={()=>{load(s);close()}}>{s.name} · {s.filters.startDate} 至 {s.filters.endDate}</button>)}
                    <input maxLength={12} value={name} aria-label="保存筛选名称" placeholder="填写名称，筛选时保存" onChange={e=>rename(e.target.value)}/>
                </details>
                <div className="ws-actions">
                    <button type="button" onClick={()=>setDraft(resetScope(draft))}>清空</button>
                    <button type="button" onClick={close}>取消</button>
                    <button type="button" className="tl-primary" onClick={()=>{
                        if(name.trim())saveSnapshot(name.trim(),draft,mode);
                        scope.replace(draft);close();
                    }}>筛选</button>
                </div>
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
