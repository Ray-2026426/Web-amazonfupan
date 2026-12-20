import React,{useMemo,useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import type {FilterState,DataRow} from '../types';
import {sumRows,type AnalysisData} from '../utils/contribution';
import {divide,productGroups} from '../utils/deskAnalysis';
import {teamAnalysis,owners,teamTrend,unassigned} from '../utils/teamAnalysis';
import {pct,useHistory,type HistorySource} from './CockpitTrend';
import {Bars,Cards,Panel,Ranking,Scatter,cash,num,palette,Empty,type PickProduct} from './DeskCharts';

export const teamPages=['人效总览','人员排行','负载与人效','分工与共管'] as const;
export type TeamPage=typeof teamPages[number];
type Props={page:TeamPage;data:AnalysisData;filters:FilterState;corrected:boolean;source?:HistorySource;childrenMode:boolean;pick:PickProduct};
type Team=ReturnType<typeof teamAnalysis>;
function Trend({data,source,filters,corrected}:Props){
    const history=useHistory(data,source,filters,corrected);
    const rows=history.rows.length?history.rows:data.currentRows;
    const points:ReturnType<typeof teamTrend>=useMemo(()=>teamTrend(rows),[rows]);
    const names=[...new Set(points.flatMap(p=>[...p.values.keys()]))];
    const total=(name:string)=>points.reduce((s,p)=>s+(p.values.get(name)||0),0);
    names.sort((a,b)=>total(b)-total(a));
    const series=names.length<=palette.length?names:names.slice(0,palette.length-1).concat('其余人员');
    const values=points.map(p=>series.map((n,i)=>i===palette.length-1&&names.length>palette.length?
        names.slice(i).reduce((s,k)=>s+(p.values.get(k)||0),0):p.values.get(n)||0));
    const max=Math.max(1,...values.map(set=>set.reduce((s,v)=>s+Math.max(0,v),0)));
    const [cursor,focus]=useState<number>();
    const index=cursor!=null&&cursor<points.length?cursor:points.length-1;
    const grain=history.rows.length?history.grain:data.grain;
    return <Panel title={'人员'+({day:'每日',week:'每周',month:'月度'}[grain]||'分期')+'销售额'}
        note={history.loading?'正在加载趋势…':(history.failed?'历史加载失败，显示本期 · ':'')+
            (points.length?points[0].date+' 至 '+points.at(-1).date+' · 周期起始日 · 正值堆叠，图例含负值':'')}>
        {points.length?<div className="ds-trend">
            <div className="ds-legend"><b>{points[index].date}</b>{series.map((name,i)=><span key={name}>
                <i style={{background:palette[i]}}/>{name} {points[index].missing?'—':cash(values[index][i])}</span>)}</div>
            <div className="ds-overflow"><div className="ds-columns">
                {points.map((p,i)=><button key={p.date} aria-pressed={i===index} onMouseEnter={()=>focus(i)} onFocus={()=>focus(i)} onClick={()=>focus(i)}>
                    <span>{p.missing?'—':cash(values[i].reduce((s,v)=>s+v,0))}</span>
                    {!p.missing&&values[i].map((v,j)=>v>0?<i key={j} title={series[j]+' '+cash(v)} style={{background:palette[j],height:v/max*145+'px'}}/>:null)}
                    <small>{grain==='month'?p.date.slice(0,7):p.date.slice(5)}</small>
                </button>)}
            </div></div>
        </div>:<Empty/>}
    </Panel>;
}
function Portfolio({rows,title,pick,childrenMode,attributed}:{key?:number;rows:DataRow[];title:string;pick:PickProduct;childrenMode:boolean;attributed?:boolean}){
    const entries=productGroups(rows,childrenMode).map(g=>{
        const sales=sumRows(g.rows,'sales_amount'),profit=sumRows(g.rows,'gross_profit');
        const names=[...new Set(g.rows.flatMap(r=>owners(r.manager)))];
        return {...g,detail:[names.join('、'),g.detail].filter(Boolean).join(' · '),sales,profit,margin:divide(profit,sales),
            spend:sumRows(g.rows,'ad_spend'),units:sumRows(g.rows,'sales_quantity')};
    });
    return <Ranking title={title} rows={entries} label={childrenMode?'店铺子体':'站点 × 父体'} onPick={pick}
        note={(attributed?'本表为个人分摊值 · ':'')+(childrenMode?'点击查看子体完整诊断':'点击进入所选范围的父体分析')}
        columns={[[ 'sales','销售额',cash],['profit','毛利额',cash],['margin','毛利率',pct],['units','销量'],['spend','广告费',cash]]}/>;
}
function Assignment({team,rows,pick,childrenMode}:{team:Team;rows:DataRow[];pick:PickProduct;childrenMode:boolean}){
    const {shared,vacant,count,unownedStock}=team;
    const options=['全部','共管','未分配','独立负责'];
    const [view,show]=useState(0);
    const chosen=rows.filter(r=>{
        const names=owners(r.manager);
        return [true,names.length>1,names[0]===unassigned,names.length===1&&names[0]!==unassigned][view];
    });
    return <>
        <Cards items={[
            ['独立负责',num(count-shared.length-vacant.length),'店铺子体 · 取期内最后记录'],
            ['多人共管',num(shared.length),'占比 '+pct(divide(shared.length,count))],
            ['未分配',num(vacant.length),'占比 '+pct(divide(vacant.length,count))],
            ['未分配可售量',num(vacant.length?unownedStock.qty:0),'共享仓去重 · 缺库存 '+unownedStock.unknown+' 项']
        ]}/>
        <div className="cp-nav"><div className="cp-switch">{options.map((o,i)=>
            <button key={o} aria-pressed={view===i} onClick={()=>show(i)}>{o}</button>)}</div>
            <small>明细按每条记录当期归属统计，金额不拆分</small></div>
        <Portfolio key={view} rows={chosen} {...{pick,childrenMode}} title={options[view]+'商品'}/>
    </>;
}
export default function TeamDesk(props:Props){
    const {data,page,pick,childrenMode}=props,rows=data.currentRows;
    const team:Team=useMemo(()=>teamAnalysis(rows,data.dayCount),[rows,data.dayCount]);
    const {assigned,people,selling,count,perPerson,vacant,topTwo}=team;
    const [selected,select]=useState('');
    const person=people.find(p=>p.name===selected);
    const open=(p:Team['people'][number])=>select(p.name);
    if(page==='分工与共管')return <Assignment {...{team,rows,pick,childrenMode}}/>;
    const head=selling[0];
    const load=page==='负载与人效';
    const mean=(field:'count'|'active')=>divide(assigned.reduce((s,p)=>s+p[field],0),assigned.length);
    return <>
        <div className="ds-note">
            {person&&<button className="od-link" onClick={()=>select('')}><ArrowLeft size={14}/>返回{page}</button>}
            <small>按当前范围的负责人字段统计 · 共管业绩按人数均摊，工作量各自计入 · 未分配不计入人数</small>
        </div>
        {person?<><Cards items={[
            [person.name+' · 销售额',cash(person.sales),'销售占比 '+pct(person.share)],
            ['毛利额',cash(person.profit),'毛利率 '+pct(person.margin)],
            ['广告费',cash(person.spend),'广告占比 '+pct(person.tacos)],
            ['负责店铺子体',num(person.count),'动销 '+num(person.active)+' · '+pct(person.rate)]
        ]}/><Portfolio rows={person.items} title={person.name+' · 负责商品'} {...{pick,childrenMode}} attributed/></>:
        page==='人效总览'?<>
            <Cards items={[
                ['有销售的负责人',num(selling.length)+' 人','共 '+assigned.length+' 名负责人'],
                ['人均销售额',cash(perPerson),'按有正销售额的负责人计算'],
                ['首位销售占比',pct(head?.share),head?head.name+' · 前二 '+pct(topTwo):'暂无销售'],
                ['未分配子体占比',pct(divide(vacant.length,count)),vacant.length+' / '+count+' 个店铺子体']
            ]}/>
            <Trend {...props}/>
            <div className="ds-pair">
                <Panel title="销售贡献与毛利率" note="点击姓名查看负责商品">
                    <Bars items={people.slice(0,10).map(p=>({name:p.name,value:p.sales,caption:pct(p.share)+' · '+pct(p.margin),select:()=>open(p)}))}/>
                </Panel>
                <Panel title="团队结构" note="动销指期内有销量的店铺子体">
                    <dl className="ds-facts">{[
                        ['人均负责子体',num(mean('count'))],['人均动销子体',num(mean('active'))],['共管子体',num(team.shared.length)],
                        ['未分配销售额',cash(people.find(p=>p.name===unassigned)?.sales??(people.some(p=>p.name===unassigned)?null:0))],
                        ['未分配可售量',num(vacant.length?team.unownedStock.qty:0)]
                    ].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                </Panel>
            </div>
        </>:load?<>
            <div className="ds-pair">
                <Panel title="工作量与产出" note="每个点代表一位负责人">
                    <Scatter rows={assigned} x={p=>p.count} y={p=>p.sales} xLabel="负责子体" yLabel="销售额 $" onPick={open}/>
                </Panel>
                <Panel title="动销覆盖" note="动销子体 / 负责子体 · 按负载取前 10 名">
                    <Bars items={[...assigned].sort((a,b)=>b.count-a.count).slice(0,10).map(p=>({name:p.name,value:p.rate,
                        caption:p.active+' / '+p.count+' · '+pct(p.rate),select:()=>open(p)}))}/>
                </Panel>
            </div>
            <Ranking title="负载与单品产出" label="负责人" rows={assigned} onPick={open} note="每个店铺子体在同一负责人名下只计一次" columns={[
                ['count','负责子体'],['active','动销子体'],['rate','动销率',pct],['parents','站点父体'],['stores','店铺'],['perSku','单子体销售额',cash],['profitPerSku','单子体毛利',cash]]}/>
        </>:<>
            <Panel title="毛利贡献" note="按毛利额取前 10 项 · 负值标红">
                <Bars items={[...people].sort((a,b)=>b.profit-a.profit).slice(0,10).map(p=>({name:p.name,value:p.profit,
                    caption:cash(p.profit)+' · '+pct(p.margin),select:()=>open(p)}))}/>
            </Panel>
            <Ranking title="人员排行" label="负责人" rows={people} onPick={open} note="点击表头排序，点击人员查看负责商品" columns={[
                ['sales','销售额',cash],['share','占比',pct],['profit','毛利额',cash],['margin','毛利率',pct],['spend','广告费',cash],['tacos','广告占比',pct],['active','动销子体']]}/>
        </>}
    </>;
}
