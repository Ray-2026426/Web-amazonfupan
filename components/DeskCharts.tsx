import React,{useMemo,useState} from 'react';
import {ChevronLeft,ChevronRight,Search} from 'lucide-react';
import type {ProductGroup} from '../utils/deskAnalysis';
import {normImageKey,resolveProductImage,type ProductImageLookup} from '../utils';
import {ProductImageThumb} from './ProductImageThumb';
import {format,pct} from './CockpitTrend';

export const palette=['#7664dc','#159edb','#12ae90','#eaa046','#e36887','#4b73c8','#84b953','#bd77ce','#939dae'];
export const num=(v:number|null)=>v==null?'—':v.toLocaleString('zh-CN',{maximumFractionDigits:2});
export const cash=(v:number|null)=>format('sales_amount',v);
export const cashExact=(v:number|null)=>v==null?'—':(v<0?'−':'')+'$'+Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export const fixed=(v:number|null)=>v==null?'—':v.toFixed(2);
export type PickProduct=(p:ProductGroup)=>void;
export function Cards({items}:{items:string[][]}){
    return <div className="ds-cards">{items.map(([label,value,note])=><article key={label} className="od-panel">
        <small>{label}</small><strong>{value}</strong><small>{note}</small>
    </article>)}</div>;
}
export function Panel({title,note,children,tool}:{title:string;note?:string;children?:React.ReactNode;tool?:React.ReactNode}){
    return <section className="od-panel ds-panel"><header><div><h2>{title}</h2>{note&&<small>{note}</small>}</div>{tool}</header>
        {children}</section>;
}
export function Empty({text='暂无可用记录'}:{text?:string}){
    return <div className="cp-empty">{text}</div>;
}
type Item={id:string;name:string;detail?:string;search?:string;imageAsin?:string};
export type Columns<T>=[keyof T,string,((v:number|null)=>string)?][];
export function Ranking<T extends Item>({title,note,rows,columns,onPick,label,searchable=true,initial,images}:{
    key?:string;title:string;note?:string;rows:T[];columns:Columns<T>;onPick?:(r:NoInfer<T>)=>void;label:string;searchable?:boolean;initial?:number;images?:ProductImageLookup
}){
    const [order,sort]=useState(initial||0),[desc,reverse]=useState(true);
    const [page,go]=useState(0),[query,search]=useState('');
    const key=columns[order]?.[0]||columns[0][0];
    const list=useMemo(()=>{
        const needle=query.trim().toLowerCase();
        return rows.filter(r=>!needle||[r.name,r.detail,r.search].join(' ').toLowerCase().includes(needle)).sort((a,b)=>{
            const x=a[key],y=b[key];
            if(x==null||y==null)return Number(x==null)-Number(y==null);
            return (Number(x)-Number(y))*(desc?-1:1);
        });
    },[query,rows,key,desc]);
    const pages=Math.ceil(list.length/10),current=Math.max(0,Math.min(page,pages-1));
    return <Panel title={title} note={note} tool={<div className="cp-tools"><small>{list.length} 项</small>
        {searchable&&<label className="od-search"><Search size={14}/><input type="search" value={query} placeholder={'查找'+label}
            aria-label={'查找'+label} onChange={e=>{search(e.target.value);go(0)}}/></label>}</div>}>
        {list.length?<div className="ds-overflow"><table><thead><tr><th>{label}</th>
            {columns.map(([,name],i)=><th key={name} aria-sort={order===i?desc?'descending':'ascending':'none'}>
                <button onClick={()=>{sort(i);reverse(i===order?!desc:true);go(0)}}>{name}{order===i?desc?' ↓':' ↑':''}</button>
            </th>)}</tr></thead><tbody>{list.slice(current*10,current*10+10).map(r=>{
                const text=<span className="ds-name" title={[r.name,r.detail].filter(Boolean).join(' · ')}>
                    {images&&r.imageAsin&&<ProductThumb images={images} asin={r.imageAsin} name={r.detail||r.name}/>}
                    <span><b>{r.name}</b>{r.detail&&<small>{r.detail}</small>}</span></span>;
                return <tr key={r.id} onClick={onPick?()=>onPick(r):undefined} className={onPick?'ds-link':''}>
                    <td>{onPick?<button>{text}<ChevronRight size={14}/></button>:text}</td>
                    {columns.map(([k,name,fmt])=><td key={name} className={Number(r[k])<0?'od-bad':''}>{(fmt||num)(r[k] as number|null)}</td>)}
                </tr>;
            })}</tbody></table></div>:<Empty/>}
        {pages>1&&<div className="cx-pager"><button disabled={!current} aria-label="上一页" onClick={()=>go(current-1)}><ChevronLeft size={16}/></button>
            {current+1} / {pages}<button disabled={current===pages-1} aria-label="下一页" onClick={()=>go(current+1)}><ChevronRight size={16}/></button></div>}
    </Panel>;
}

export function ProductThumb({images,asin,name}:{images?:ProductImageLookup|null;asin?:string;name?:string}){
    if(!asin)return null;
    return <ProductImageThumb url={resolveProductImage(images,{asin,productName:name})}
        asin={images?.parentChild?.get(normImageKey(asin))||asin} label={name||asin}/>;
}
export type Bar={name:string;value:number|null;caption:string;color?:string;select?:()=>void;imageAsin?:string;detail?:string};
export function Bars({items,images}:{items:Bar[];images?:ProductImageLookup}){
    const max=Math.max(0,...items.map(i=>Math.abs(i.value??0)));
    if(!items.length||items.every(i=>i.value==null))return <Empty/>;
    return <div className="ds-bars">{items.map((b,i)=>{
        const body=<><span>{b.imageAsin&&<ProductThumb images={images} asin={b.imageAsin} name={b.detail||b.name}/>}<b>{b.name}</b><span>{b.caption}</span></span>
            <i><i style={{background:b.value<0?'var(--bad)':b.color||palette[i%palette.length],width:(max?Math.abs(b.value)/max*100:0)+'%'}}/></i></>;
        return b.select?<button key={b.name} onClick={b.select}>{body}</button>:<div key={b.name}>{body}</div>;
    })}</div>;
}
export function Stacks({labels,items,images}:{labels:string[];items:{name:string;values:number[];caption:string;imageAsin?:string;detail?:string}[];images?:ProductImageLookup}){
    if(!items.length)return <Empty/>;
    return <div className="ds-stack"><div className="ds-legend">{labels.map((l,i)=><span key={l}><i style={{background:palette[i]}}/>{l}</span>)}</div>
        {items.map(item=>{
            const sum=item.values.reduce((s,v)=>s+v,0);
            return <div key={item.name}><span className={item.imageAsin?'ds-name':undefined}>
                {item.imageAsin&&<ProductThumb images={images} asin={item.imageAsin} name={item.detail||item.name}/>}
                <span>{item.name}</span></span><div>{item.values.map((v,i)=><i key={i}
                title={labels[i]+' '+num(v)+' · '+pct(sum?v/sum:null)} style={{width:(sum?v/sum*100:0)+'%',background:palette[i]}}/>)}</div>
                <b>{item.caption}</b></div>;
        })}</div>;
}

export function Scatter<T extends Item>({rows,x,y,xLabel,yLabel,percent,onPick,empty}:{
    rows:T[];x:(r:T)=>number|null;y:(r:T)=>number|null;xLabel:string;yLabel:string;percent?:boolean;onPick?:(r:NoInfer<T>)=>void;empty?:string
}){
    const [hover,set]=useState<string>();
    const dots=rows.map(r=>({r,a:x(r),b:y(r)})).filter(p=>p.a>0&&p.b!=null&&p.b>=0);
    if(!dots.length)return <Empty text={empty}/>;
    const X=Math.max(...dots.map(d=>d.a)),Y=Math.max(...dots.map(d=>d.b))||1;
    const active=dots.find(d=>d.r.id===hover);
    const show=(d:typeof active)=>d.r.name+' · '+xLabel+' '+num(d.a)+' · '+yLabel+' '+(percent?pct:num)(d.b);
    return <div className="ds-scatter">
        <svg viewBox="0 0 500 217" onMouseLeave={()=>set(undefined)} role="img" aria-label={xLabel+'与'+yLabel}>
            {[0,.25,.5,.75,1].map(n=><g key={n}>
                <path d={`M60 ${184-n*165}h407 M${60+n*407} 19v165`} stroke="var(--border)" fill="none"/>
                <text x="52" y={188-n*165} textAnchor="end">{percent?pct(Y*n):num(Y*n)}</text>
                <text x={60+n*407} y="205" textAnchor="middle">{num(X*n)}</text>
            </g>)}
            {dots.map(d=><circle key={d.r.id} cx={60+d.a/X*407} cy={184-d.b/Y*165} r={active===d?6:3.6}
                style={{cursor:onPick?'pointer':'default'}} opacity={active===d?1:.63} fill={active===d?palette[3]:d.b?palette[0]:palette[4]}
                onMouseEnter={()=>set(d.r.id)} onClick={()=>onPick?.(d.r)}><title>{show(d)}</title></circle>)}
        </svg><small>{active?show(active):'横轴 '+xLabel+' · 纵轴 '+yLabel+' · '+dots.length+' 项'}</small>
    </div>;
}
