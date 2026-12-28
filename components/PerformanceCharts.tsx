import React,{useEffect,useMemo,useState} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';
import {cockpitImage,indicators,isRatio,lenses,type Group,type Indicator,type Lens} from '../utils/cockpit';
import {adMetrics,channelMix} from '../utils/deskAnalysis';
import type {AnalysisData} from '../utils/contribution';
import type {ProductImageLookup} from '../utils';
import {Bars,Panel,ProductThumb,Scatter,Stacks,cash,palette} from './DeskCharts';
import {format,pct} from './CockpitTrend';

type Props={data:AnalysisData;groups:Group[];lens:Lens;metric:Indicator;plan:'pace'|'full';pick:(id:string)=>void;imageLookup?:ProductImageLookup};
const signed=(v:number,k:Indicator)=>(v>0?'+':'')+(isRatio(k)?(v*100).toFixed(1)+' pp':format(k,v));

export function PerformanceCharts({data,groups,lens,metric,plan,pick,imageLookup}:Props){
    const [mode,setMode]=useState<'环比'|'同比'|'目标'>('环比');
    const [axis,setAxis]=useState<'流量'|'投放'>('流量');
    const [page,setPage]=useState(0);
    const [showAd,change]=useState(false);
    const name=lens==='overall'?'站点':lens==='variant'?'店铺子体':lenses[lens];
    const points=useMemo(()=>groups.filter(g=>g.current.length).map(g=>{
        const label=lens==='variant'?g.name+' · '+g.current[0].shop_name:g.name;
        const image=cockpitImage(g,lens);
        return {name:label,id:g.id,...adMetrics(g.current),stats:g.stats,conflicts:g.conflicts,imageAsin:image?.asin,detail:image?.name};
    }),[groups,lens]);
    const index=mode==='同比'?1:0;
    const ranked=points.flatMap(g=>{
        const stat=g.stats[metric],target=stat[plan];
        const value=mode==='目标'?(data.hasCoverage&&stat.actual!=null&&target!=null&&!g.conflicts.length?stat.actual-target:null):stat.changes[index]?.delta;
        return value==null?[]:[{name:g.name,id:g.id,value,imageAsin:g.imageAsin,detail:g.detail}];
    }).sort((a,b)=>Math.abs(b.value)-Math.abs(a.value));
    const pageSize=6, pages=Math.max(1,Math.ceil(ranked.length/pageSize));
    useEffect(()=>{setPage(0)},[mode,metric,lens,plan,groups]);
    const current=Math.max(0,Math.min(pages-1,page));
    const differences=ranked.slice(current*pageSize,current*pageSize+pageSize);
    const peak=Math.max(.0001,...ranked.map(r=>Math.abs(r.value)));
    const traffic=axis==='流量';
    const cloud=points.filter(g=>traffic?g.visits>0&&g.cvr!=null:g.spend>0&&g.output!=null);
    const pendingTraffic=traffic&&!cloud.length&&data.currentRows.some(r=>
        r.sessions_status==='pending'||r.sessions_status==='missing'||(r.sales_quantity>0&&!r.sessions));
    const daily=mode!=='目标'&&data.comparison[index]?.daily&&!isRatio(metric);
    const channels=useMemo(()=>channelMix(data.currentRows),[data.currentRows]);
    const mix=useMemo(()=>groups.map(g=>{
        const image=cockpitImage(g,lens);
        return {id:g.id,name:lens==='variant'?g.name+' · '+g.current[0]?.shop_name:g.name,values:channelMix(g.current).map(c=>c.spend),
            imageAsin:image?.asin,detail:image?.name};
    }).filter(g=>g.values.every(v=>v!=null&&v>=0)&&g.values.some(v=>v>0))
      .map(g=>({...g,amount:g.values.reduce((a,b)=>a+b,0)})).sort((a,b)=>b.amount-a.amount).slice(0,5),[groups,lens]);
    return <>
        <div className="ds-pair">
            <Panel title={name+indicators[metric]+'差异'} note={(daily?'日均 · ':'')+'按偏差绝对值排序 · 共 '+ranked.length+' 项 · '+(isRatio(metric)?'百分点':metric==='sales_quantity'?'件':'USD')}
                tool={<div className="cp-switch">{(['环比','同比','目标'] as const).map(k=><button key={k} aria-pressed={k===mode} onClick={()=>setMode(k)}>{k}</button>)}</div>}>
                <div className="tl-deviations">{differences.map(g=><button key={g.id} onClick={()=>pick(g.id)}>
                    <span className={g.imageAsin?'cp-object':undefined} title={g.name}>
                        {g.imageAsin&&<ProductThumb images={imageLookup} asin={g.imageAsin} name={g.detail||g.name}/>}
                        <span>{g.name}</span></span><i><i style={{width:(Math.abs(g.value)/peak*50)+'%',
                        left:g.value>=0?'50%':undefined,right:g.value<0?'50%':undefined,
                        background:g.value*(metric==='ad_share'?-1:1)<0?'var(--bad)':'var(--good)'}}/></i>
                    <b>{signed(g.value,metric)}</b>
                </button>)}{!differences.length&&<small>{mode==='目标'?'无可核对目标':'缺少可比期间数据'}</small>}</div>
                {pages>1&&<div className="cx-pager"><button disabled={!current} aria-label="上一页差异" onClick={()=>setPage(current-1)}><ChevronLeft size={16}/></button>
                    {current+1} / {pages}<button disabled={current+1>=pages} aria-label="下一页差异" onClick={()=>setPage(current+1)}><ChevronRight size={16}/></button></div>}
            </Panel>
            <Panel title={traffic?'访问与订单转化':'广告花费与产出'} note={name+' · 有效 '+cloud.length+' / '+points.length}
                tool={<div className="cp-switch">{(['流量','投放'] as const).map(k=><button key={k} aria-pressed={axis===k} onClick={()=>setAxis(k)}>{k}</button>)}</div>}>
                <Scatter<(typeof points)[number]> rows={cloud} x={r=>traffic?r.visits:r.spend} y={r=>traffic?r.cvr:r.output}
                    xLabel={traffic?'访问量':'广告费 $'} yLabel={traffic?'订单 CVR':'广告销售额 $'} percent={traffic} onPick={r=>pick(r.id)}
                    empty={pendingTraffic?'访问量尚未返回，领星流量通常晚 1～2 天':'暂无可用记录'}/>
            </Panel>
        </div>
        <div className="ds-pair">
            <Panel title="广告渠道表现" note="SP · SB · SBV · SD" tool={<div className="cp-switch">
                <button aria-pressed={!showAd} onClick={()=>change(false)}>花费</button>
                <button aria-pressed={showAd} onClick={()=>change(true)}>销售额</button>
            </div>}>
                <Bars items={channels.map((c,i)=>({name:c.name,value:showAd?c.output:c.spend,color:palette[i],
                    caption:cash(showAd?c.output:c.spend)+' · ACOS '+pct(c.acos)}))}/>
            </Panel>
            <Panel title={name+'投放结构'} note="按四渠道合计花费取前五 · 仅列渠道完整的分组">
                <Stacks images={imageLookup} labels={channels.map(c=>c.name)} items={mix.map(g=>({...g,caption:cash(g.amount)}))}/>
            </Panel>
        </div>
    </>;
}
