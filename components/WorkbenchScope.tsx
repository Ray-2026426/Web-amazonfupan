import React,{useMemo,useRef,useState} from 'react';
import {ChevronRight,SlidersHorizontal,X,ArrowLeft,Search} from 'lucide-react';
import type {DataRow,InventoryRow,TargetRow,FilterState,FilterSnapshot,PeriodMode} from '../types';
import {activeFields,availableLenses,candidates,defaultLens,descend,fields,filterNames,member,resetScope,retainDates,scopeKey,scopeMatcher,type Field,type Step} from '../utils/workbenchScope';
import type {Lens} from '../utils/cockpit';
import {inventoryMember} from '../utils/stockDashboard';
import {loadSnapshots,saveSnapshot} from '../utils/filterSnapshots';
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

type Props={key?:string;inventory?:InventoryRow[];quick?:Field[];scope:WorkbenchScopeState;rows:DataRow[];targets:TargetRow[];mode:PeriodMode;load:(s:FilterSnapshot)=>void};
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
            <header><b>筛选经营范围</b><button aria-label="关闭筛选" onClick={close}><X size={18}/></button></header>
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
    const [open,setOpen]=useState<Field|'more'>();
    const {filters,path,backTo,replace}=props.scope;
    const base=path[0]?.before||filters;
    const active=activeFields(base).filter(k=>!path.some(step=>step.after[k]!==step.before[k])), narrowed=active.length>0||path.length>0;
    return <div className="ws-bar">
        <button className="ws-filter" onClick={()=>setOpen('more')}><SlidersHorizontal size={15}/>筛选</button>
        {(props.quick||(['countries','managers','brands','subCategories','shops'] as const)).map(k=><button key={k} className="ws-quick" aria-label={'筛选'+filterNames[k]}
            onClick={()=>setOpen(k)}>{filterNames[k]}⌄</button>)}
        <nav aria-label="经营分析路径">
            <button disabled={!narrowed} title="清除全部条件，保留时间范围" onClick={()=>backTo(-1)}>{narrowed?'返回整体':'整体'}</button>
            {active.map(k=>{
                const vals=base[k], label=filterNames[k]+' '+(vals.includes('__NONE__')?'未选择':vals.length===1?vals[0]:vals.length+' 项');
                return <React.Fragment key={k}><ChevronRight size={14}/>
                    <button title={vals.join('、')} aria-label={'移除'+label} onClick={()=>replace({...filters,[k]:[]})}>{label}<X size={12}/></button>
                </React.Fragment>;
            })}
            {path.map((s,i)=><React.Fragment key={i}><ChevronRight size={14}/>
                <button disabled={i===path.length-1} onClick={()=>backTo(i+1)}>{s.label}</button></React.Fragment>)}
        </nav>
        {!!path.length&&<button onClick={()=>backTo(path.length-1)}><ArrowLeft size={14}/>上一级</button>}

        {open&&<Picker {...props} initial={open==='more'?undefined:open} close={()=>setOpen(undefined)}/>}
    </div>;
}
