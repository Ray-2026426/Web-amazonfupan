import React,{useEffect,useRef,useState} from 'react';
import {X,RefreshCw} from 'lucide-react';
import {CLOUD_API_URL} from '../cloudData';
import {sourceNames,sourceTools,fieldRows,readFieldCatalogs} from '../shared/source-fields.mjs';
import './field-manager.css';

type Source=keyof typeof sourceNames;
type Catalog={date:string;fromDate?:string;source:Source;rows:number;error?:boolean;fields:{path:string;present?:number;nonempty:number}[]};
type Data={mappings:{web_field:string;lingxing_field:string}[]|null;sources:(Catalog|null)[]};

export default function FieldManager({token,close,initial}:{token?:string;close:()=>void;initial?:{sources:Catalog[]}}){
    const modal=useRef<HTMLDialogElement>(null);
    const [source,change]=useState<Source>('pp'),[search,query]=useState(''),[mode,view]=useState('全部');
    const [data,set]=useState<Data>(),[local,load]=useState<Partial<Record<Source,Catalog>>>(()=>initial?readFieldCatalogs(initial):{}),[status,message]=useState(''),[tick,retry]=useState(0);
    useEffect(()=>{modal.current?.showModal()},[]);
    useEffect(()=>{
        set(undefined);
        if(!token)return;
        const controller=new AbortController(),signal=controller.signal;
        message('正在读取字段目录…');
        fetch(CLOUD_API_URL+'/api/fields',{headers:{Authorization:'Bearer '+token},signal})
            .then(r=>{if(!r.ok)throw Error();return r.json()})
            .then(body=>{if(!signal.aborted){set(body);message('')}})
            .catch(()=>{if(!signal.aborted)message('云端目录读取失败，已显示默认字段')});
        return ()=>controller.abort();
    },[token,tick]);
    const catalog=local[source]??data?.sources.find(item=>item?.source===source);
    const rows=fieldRows(source,data?.mappings,catalog);
    const needle=search.trim().toLowerCase();
    const selected=rows.filter(r=>(mode==='全部'||(mode==='未映射'&&r.kind==='已归档')||r.coverage===mode||r.status===mode)&&
        [r.label,r.path,r.field,r.kind].join(' ').toLowerCase().includes(needle));
    const period=catalog?.fromDate&&catalog.fromDate!==catalog.date?catalog.fromDate+' 至 '+catalog.date:catalog?.date;
    const help=catalog?.fields?(local[source]===catalog?'本地':'云端')+' · '+period+' · '+catalog.rows+' 行 · '+catalog.fields.length+' 个原始路径':
        catalog?.error?'无法读取私有归档':'暂无归档覆盖统计';
    return <dialog className="fm" ref={modal} onCancel={close} aria-label="领星字段管理">
        <header><h2>领星字段管理</h2><button type="button" onClick={close} aria-label="关闭字段管理"><X size={19}/></button></header>
        <nav>{(Object.keys(sourceNames) as Source[]).map(k=><button key={k} aria-pressed={source===k} onClick={()=>{change(k);query('');view('全部')}}>{sourceNames[k]}</button>)}</nav>
        <div className="fm-tools">
            <input type="search" value={search} placeholder="查找指标或领星字段" aria-label="搜索字段" onChange={e=>query(e.target.value)}/>
            <select aria-label="字段状态" value={mode} onChange={e=>view(e.target.value)}>
                {['全部','未映射','计算项','部分缺失','全部为空','未返回','覆盖完整'].map(k=><option key={k}>{k}</option>)}
            </select>
            <label>读取本地目录<input type="file" accept=".json" onChange={async e=>{
                const file=e.target.files?.[0];e.target.value='';
                if(!file)return;
                try{
                    if(file.size>8_000_000)throw Error();
                    const incoming=readFieldCatalogs(JSON.parse(await file.text()));
                    const keys=Object.keys(incoming) as Source[];
                    change(keys.includes(source)?source:keys[0]);load(prev=>({...prev,...incoming}));view('全部');query('');
                    message('已读取 '+keys.map(k=>sourceNames[k]).join('、'));
                }catch{message('请选择有效的三表字段目录或单表 manifest.json')}
            }}/></label>
            {token&&<button type="button" aria-label="刷新云端字段目录" onClick={()=>{load({});retry(t=>t+1)}}><RefreshCw size={16}/></button>}
        </div>
        <div className="fm-info"><code>{sourceTools[source]}</code><span>{help}</span></div>
        <div className="fm-scroll"><table><thead><tr>{['指标或原始字段','TELOS 字段','领星字段 / 公式','映射方式','非空行 / 总行'].map(k=><th key={k}>{k}</th>)}</tr></thead>
            <tbody>{selected.map((r,i)=><tr key={i}><td>{r.label}</td><td>{r.field}</td><td><code>{r.path}</code></td><td>{r.kind}</td><td title={r.detail} aria-label={[r.coverage,r.status,r.detail].filter(Boolean).join(' · ')}>{r.coverage}</td></tr>)}</tbody></table>
            {!selected.length&&<p>没有符合条件的字段</p>}
        </div>
        <footer role="status">{selected.length} 项　·　{status||(!data?.mappings?'当前显示内置映射':'当前显示已配置映射')}　·　0 计为有效值。字段覆盖以归档批次为准。</footer>
    </dialog>;
}
