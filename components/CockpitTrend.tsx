import React, {useEffect, useId, useMemo, useRef, useState} from 'react';
import {applyFbaFeeCorrection, formatSalesProfitNumber} from '../utils';
import {scopeMatcher} from '../utils/workbenchScope';
import type {DataRow, FilterState, PeriodMode} from '../types';
import type {AnalysisData} from '../utils/contribution';
import {fetchDeskDays} from '../cloudData';
import {indicators,isRatio,series,trendWindow,type Indicator,type Group,type TrendRow,type Point} from '../utils/cockpit';

export type HistorySource={monthly:DataRow[];weekly:DataRow[];token?:string;refresh:number};
const unit={day:'日',week:'周',month:'月'};
const number=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const money=(k:Indicator,v:number)=>k==='sales_quantity'?number.format(v):formatSalesProfitNumber(v);
export const pct=(v:number|null)=>v==null?'—':(v*100).toFixed(1)+'%';
export const format=(k:Indicator,v:number|null)=>v==null?'—':isRatio(k)?pct(v):
    (v<0?'−':'')+(k==='sales_quantity'?'':'$')+money(k,Math.abs(v));
const tick=(k:Indicator,v:number)=>isRatio(k)?pct(v):
    (Math.abs(v)>=10000?money(k,v/10000)+'万':money(k,v));
const range=(p:Point)=>p.from===p.to?p.from:p.from+' 至 '+p.to;

export function useHistory(data:AnalysisData,source:HistorySource|undefined,filters:FilterState,corrected:boolean) {
    const token=source?.token;
    const {from,end,grain,extra}=trendWindow(data,filters.startDate,!!token);
    const remote=extra && !!token;
    const [loaded,setLoaded]=useState<{key:string;rows:TrendRow[];failed?:boolean}>();
    const key=[from,end,source?.refresh].join('/');
    useEffect(()=>{
        if (!remote) return;
        const controller=new AbortController();
        fetchDeskDays(from,end,token,controller.signal).then(rows=>{
            if (!controller.signal.aborted) setLoaded({key,rows});
        }).catch(()=>{if (!controller.signal.aborted) setLoaded({key,rows:[],failed:true})});
        return ()=>controller.abort();
    },[remote,token,from,end,key]);
    const loading=remote && loaded?.key!==key;
    const history=remote?loaded?.rows:grain==='week'?source?.weekly:source?.monthly;
    const rows=useMemo(()=>{
        if (!extra) return data.currentRows;
        if (loading || !history) return [];
        const filtered=(history as TrendRow[]).filter(r=>r.date>=from&&r.date<=end).filter(scopeMatcher(filters));
        return remote?applyFbaFeeCorrection(filtered,corrected):filtered;
    },[history,loading,extra,remote,from,end,data.currentRows,filters,corrected]);
    return {rows,from,end,grain,remote,loading,failed:remote&&loaded?.failed};
}

function Plot({points,metric,grain}:{points:Point[];metric:Indicator;grain:PeriodMode}) {
    const [cursor,move]=useState<number|null>(null);
    const container=useRef<HTMLDivElement>(null);
    const [width,resize]=useState(620);
    const fill=useId();
    useEffect(()=>{
        const observer=new ResizeObserver(([entry])=>resize(Math.max(200,entry.contentRect.width)));
        observer.observe(container.current);
        return ()=>observer.disconnect();
    },[]);
    const active=cursor==null?null:Math.min(points.length-1,cursor);
    const values=points.flatMap(p=>[p.actual,p.target]).filter(v=>v!=null);
    const low=Math.min(...values), high=Math.max(...values);
    const pad=Math.max((high-low)*.12,Math.abs(high)*.025,isRatio(metric) ? .0001 : .01);
    const top=high+pad, bottom=low>=0?Math.max(0,low-pad):low-pad;
    const left=width<400?55:67, step=(width-left-12)/Math.max(1,points.length-1);
    const x=(i:number)=>left+i*step, y=(v:number)=>12+170*(top-v)/(top-bottom);
    const skip=Math.max(1,Math.ceil(points.length/Math.max(2,(width-left)/76)));
    function line(field:'actual'|'target') {
        const paths:{d:string;start:number}[]=[];
        let path='',start=0;
        points.forEach((p,i)=>{
            if(p[field]==null){if(path) paths.push({d:path,start});path='';return}
            if(!path)start=x(i);
            path+=(path?' L':'M')+x(i)+','+y(p[field]);
        });
        if(path) paths.push({d:path,start});
        return <g>
            {paths.map(({d,start})=><React.Fragment key={d}>
                {field==='actual'&&<path d={d+' V182 H'+start+' Z'} fill={'url(#'+fill+')'}/>}
                <path d={d} fill="none" stroke={field==='target'?'var(--cp-plan)':'var(--accent)'}
                    strokeWidth={field==='target'?1.8:2.6} strokeDasharray={field==='target'?'5 4':undefined} strokeLinejoin="round"/>
            </React.Fragment>)}
            {points.map((p,i)=>p[field]!=null && (i===active || (field==='actual'&&points.length<=35) ||
                (points[i-1]?.[field]==null&&points[i+1]?.[field]==null)) &&
                <circle key={i} cx={x(i)} cy={y(p[field])} r={i===active?5:3} stroke="var(--bg)" strokeWidth={1.5}
                    fill={field==='target'?'var(--cp-plan)':'var(--accent)'}/>)}
        </g>;
    }
    const p=points[active??points.length-1];
    return <div className="cp-plot" ref={container}>
        <div className="cp-readout">
            <span>{range(p)}</span><b>实际 {format(metric,p.actual)}</b>{p.target!=null&&<span>目标 {format(metric,p.target)}</span>}
        </div>
        <svg viewBox={`0 0 ${width} 216`} width="100%" height="216" role="slider" tabIndex={0}
            aria-label={indicators[metric]+'趋势，左右方向键逐期查看'} aria-valuemin={1} aria-valuemax={points.length}
            aria-valuenow={(active??points.length-1)+1} aria-valuetext={range(p)+' 实际 '+format(metric,p.actual)+' 目标 '+format(metric,p.target)}
            onKeyDown={e=>{
                if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
                e.preventDefault();
                move(e.key==='Home'?0:e.key==='End'?points.length-1:
                    Math.min(points.length-1,Math.max(0,(active??points.length-1)+(e.key==='ArrowLeft'?-1:1))));
            }}
            onPointerMove={e=>move(Math.max(0,Math.round((e.clientX-e.currentTarget.getBoundingClientRect().left-left)/step)))}
            onPointerLeave={()=>move(null)} onBlur={()=>move(null)}>
            <defs><linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--accent)" stopOpacity=".19"/><stop offset="1" stopColor="var(--accent)" stopOpacity=".01"/>
            </linearGradient></defs>
            {[0,1,2,3,4].map(i=><g key={i}>
                <line x1={left} x2={width-12} y1={12+i*42.5} y2={12+i*42.5} stroke="var(--border)" strokeDasharray="3 3"/>
                <text x={left-9} y={16+i*42.5} textAnchor="end">{tick(metric,top-i*(top-bottom)/4)}</text>
            </g>)}
            {bottom<0&&top>0&&<line x1={left} x2={width-12} y1={y(0)} y2={y(0)} stroke="var(--sub)"/>}
            {points.map((item,i)=>(i===points.length-1 || (i%skip===0 && (!i || i+skip<=points.length-1)))&&
                <text key={i} x={x(i)} y={206} textAnchor={i===points.length-1?'end':i===0?'start':'middle'}>
                    {grain==='month'?item.from.slice(2,7):item.from.slice(5)}</text>)}
            {active!=null&&<line x1={x(active)} x2={x(active)} y1="12" y2="182" stroke="var(--sub)" strokeDasharray="3 3"/>}
            {line('actual')}{line('target')}
        </svg>
    </div>;
}

const spanDays=(from:string,to:string)=>from&&to&&from<=to?Math.round((Date.parse(to)-Date.parse(from))/86400000)+1:0;
export function CockpitTrend({metric,group,data,source,filters,corrected,plan='full'}:{
    metric:Indicator;group:Group;data:AnalysisData;source?:HistorySource;filters:FilterState;corrected:boolean;plan?:'pace'|'full'
}) {
    const history=useHistory(data,source,filters,corrected);
    const {rows,from,end,grain:minimum}=history;
    const [choice,choose]=useState<PeriodMode>();
    const grains:PeriodMode[]=[minimum];
    if(minimum==='day' && end){
        const weekStart=(d:string)=>Date.parse(d)-new Date(d).getUTCDay()*86400000;
        if(weekStart(from)!==weekStart(end)) grains.push('week');
        if(from.slice(0,7)!==end.slice(0,7)) grains.push('month');
    }
    const grain=grains.includes(choice)?choice:minimum;
    const points=useMemo(()=>series(rows,group.parts.includes('未分配')?[]:group.targets,from,end,grain,metric),
        [rows,group,from,end,grain,metric]);
    const valid=points.filter(p=>p.actual!=null);
    const prior=group.stats[metric].changes;
    const monthOrWeek=data.grain && data.grain!=='day';
    const selectedDays=spanDays(filters.startDate,filters.endDate);
    const intervalTarget=group.stats[metric].full;
    const paceTarget=plan==='pace'?group.stats[metric].pace:null;
    const paceDays=plan==='pace'?spanDays(filters.startDate,end):0;
    return <section className="od-panel cp-trend">
        <header><div><h2>{indicators[metric]}趋势</h2>
            <small>{from<filters.startDate?from+' 至 '+end+' · 按'+unit[grain]:history.remote&&monthOrWeek?'按日明细汇总，可能与归档有差异':from+' 至 '+(end||'—')}
            <span className="cp-interval" title="月目标 ÷ 当月天数 × 所选天数。跨月按各自月份分段。">区间目标 {format(metric,intervalTarget)}{selectedDays?` · ${selectedDays} 天`:''}</span>
            {paceDays>0&&paceDays!==selectedDays&&<span title="算到已有数据的最后一天">序时目标 {format(metric,paceTarget)} · {paceDays} 天</span>}
            {points.some(p=>p.target!=null)&&<span className="cp-dash">{grain==='day'?'每日':grain==='week'?'每周':'每月'}目标</span>}</small></div>
            {grains.length>1&&<div className="cp-switch">{grains.map(g=><button key={g} aria-pressed={grain===g} onClick={()=>choose(g)}>按{unit[g]}</button>)}</div>}
        </header>
        {history.loading?<div className="cp-empty" role="status">正在读取日趋势…</div>:valid.length>=2?
            <Plot points={points} metric={metric} grain={grain}/>:<div className="cp-empty">
            <small>{history.failed?'日趋势读取失败':valid.length===1?'仅有一期有效数据':'缺少区间趋势数据'}，可扩大时间范围</small>
            <div className="cp-snapshot">{data.comparison.map((c,i)=><span key={c.label}>{c.label}基期{c.daily&&!isRatio(metric)?'日均':''}<b>{format(metric,prior[i]?.before)}</b></span>)}</div>
        </div>}
    </section>;
}
