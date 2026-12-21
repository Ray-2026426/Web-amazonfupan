import React,{useDeferredValue,useMemo,useRef,useState} from 'react';
import {ChevronRight,Search,X} from 'lucide-react';
import type {DataRow,InventoryRow} from '../types';
import {inventoryShops,isPanEuWarehouse,type ProductImageLookup} from '../utils';
import {bands,groupCoverage,groupStock,selectStock,stockConditions,type StockCondition,stockDimensions,stockFields,stockHealth,stockMetrics,
    type StockDimension,type StockMetric,type StockStep,type StockUnit} from '../utils/stockDashboard';
import {Bars,Panel,Ranking,Stacks,num,palette} from './DeskCharts';
import {pct} from './CockpitTrend';
import './operating-desk.css';
import './management-cockpit.css';
import './desk-sections.css';
import './stock-dashboard.css';

type Props={
    key?:string;
    initial?:StockDimension;inventory:InventoryRow[];date:string;sales:DataRow[];days:number;imageLookup?:ProductImageLookup;
    children?:(inventory:InventoryRow[],sales:DataRow[])=>React.ReactNode;
};
type Group=ReturnType<typeof groupStock>['groups'][number];
const labels=['30 天内','31–60 天','61–90 天','91–180 天','181–270 天','271–330 天','331–365 天','超过 365 天'];
const dimensions=Object.keys(stockDimensions) as StockDimension[];
const next:Partial<Record<StockDimension,StockDimension>>={
    brand:'country',country:'category_2',category_2:'parent_asin',manager:'brand',shop_name:'parent_asin',
    categorySite:'parent_asin',parent_asin:'asin',siteParent:'asin'
};
const colors=['#da6678','#eda44a','#23a691','#8194ce','#9872c9','#9ca4b2'];
function Coverage({sales,days}:{sales:DataRow[];days:number}){
    const h=useMemo(()=>stockHealth(sales,days),[sales,days]);
    return <div className="cp-distribution">
        <h3>可售天数分布<small>{h.rated} 个店铺子体 · 动销覆盖 {num(h.cover)} 天</small></h3>
        {h.rated>0&&<><div className="cp-stack">{h.counts.map((v,i)=>v>0&&<i key={i}
            style={{width:pct(v/h.rated),background:colors[i]}} title={bands[i]+' · '+v}/>)}</div>
            <div>{bands.map((label,i)=><span key={label}><i style={{background:colors[i]}}/>{label}<b>{h.counts[i]}</b></span>)}</div></>}
        <small>{!days?'区间覆盖不足，暂停计算可售天数':!h.rated?'暂无可独立计算的商品':'按本期日均销量估算'}
            {h.pooled?' · 共享仓未分摊 '+h.pooled+' 个':''}{h.unknown+h.unrated?' · 资料不足 '+(h.unknown+h.unrated)+' 个':''}</small>
    </div>;
}
function SalesStock({date,sales,days,imageLookup}:Pick<Props,'sales'|'days'|'date'|'imageLookup'>){
    const [by,setBy]=useState<StockDimension>('brand');
    const groups=useMemo(()=>groupCoverage(sales,days,by),[sales,days,by]);
    const label=stockDimensions[by];
    return <section className="cp inv-dashboard" aria-label="库存仪表盘">
        <div className="od-panel cp-stock">
            <header><div><h2>库存仪表盘</h2><small>{date?'库存快照 '+date+' · 当前范围无库存记录 · ':''}
                业绩表末次记录 · 无匹配库存快照，暂无库存金额</small></div>
                <b>可售 {num(stockHealth(sales,days).qty)} 件</b></header>
            {!!groups.length&&<div className="cp-nav inv-controls">
                <div className="cp-switch" role="group" aria-label="库存分组">{dimensions.map(d=>
                    <button key={d} aria-pressed={d===by} onClick={()=>setBy(d)}>{stockDimensions[d]}</button>)}</div>
            </div>}
        </div>
        {!!groups.length&&<>
            <div className="ds-pair">
                <Panel title={label+'可售量排名'} note="前六 · 件">
                    <Bars items={groups.slice(0,6).map(g=>({name:g.name,value:g.qty,caption:num(g.qty)}))}/>
                </Panel>
                <div className="od-panel inv-coverage"><Coverage {...{sales,days}}/></div>
            </div>
            <Ranking<ReturnType<typeof groupCoverage>[number]> key={by} rows={groups} label={label} images={imageLookup} title={label+'库存明细'} note="仅含业绩商品 · 共享仓组内去重，跨组不可相加"
                columns={[[ 'qty','可售量'],['cover','动销覆盖（天）'],['low','不足 14 天'],['slow','积压或滞销'],['pooled','共享仓子体']]}/>
        </>}
    </section>;
}
export default function StockDashboard({initial='brand',inventory=[],date,sales,days,imageLookup,children}:Props){
    const [unit,setUnit]=useState<StockUnit>('cost');
    const [dimension,groupBy]=useState<StockDimension>(initial);
    const [metric,rankBy]=useState<StockMetric>('total');
    const [path,setPath]=useState<StockStep[]>([]);
    const [condition,filter]=useState<StockCondition>('全部记录');
    const [query,search]=useState('');
    const needle=useDeferredValue(query);
    const top=useRef<HTMLElement>(null);
    const rows=useMemo(()=>selectStock(inventory,path,needle,condition),[inventory,path,needle,condition]);
    const {summary,groups}=useMemo(()=>groupStock(rows,dimension,unit),[rows,dimension,unit]);
    const matched=useMemo(()=>{
        if(!inventory.length)return sales;
        const key=(shop:string,asin:string)=>JSON.stringify([shop?.trim().toUpperCase(),asin?.trim().toUpperCase()]);
        const ids=new Set(rows.flatMap(r=>inventoryShops(r.shop_name).map(shop=>key(shop,r.asin))));
        return sales.filter(r=>ids.has(key(r.shop_name,r.child_asin)));
    },[rows,sales,inventory.length]);
    const label=stockDimensions[dimension];
    const measure=unit==='cost'?'金额（原币）':'数量（件）';
    const show=(v:number|null)=>v==null?'—':unit==='cost'?Math.round(v).toLocaleString('zh-CN'):num(v);
    const heading=label+' · '+stockMetrics[metric];
    const ranked=useMemo(()=>groups.filter(g=>g[metric]!=null)
        .sort((a,b)=>b[metric]-a[metric]).slice(0,6),[groups,metric]);
    const focus=(g:Group)=>{
        setPath([...path,{dimension,id:g.id,name:g.name}]);
        const used=new Set([...path.map(p=>p.dimension),dimension]);
        groupBy([next[dimension],...dimensions].find(d=>d&&!used.has(d))||dimension);
        top.current?.scrollIntoView({block:'start'});
    };
    const canFocus=dimension!=='asin'&&!path.some(p=>p.dimension===dimension);
    const reset=()=>{setPath([]);search('');filter('全部记录');groupBy(initial)};
    if(!inventory.length)return <SalesStock {...{date,sales,days,imageLookup}}/>;
    return <section ref={top} className="cp inv-dashboard" aria-label="库存仪表盘">
        <div className="od-panel cp-stock">
            <header><div><h2>库存仪表盘</h2><small>{date?'库存快照 '+date:'导入库存 · 日期未知'} · {rows.length} 行 · {measure}
                {summary.shared>0?' · 含共享仓 '+summary.shared+' 行，每行只计一次':''}
                {rows.some(isPanEuWarehouse)?' · 欧洲按英国仓 + 德国仓合计，法意西等小站点不重复加总':''}</small></div>
                <div className="cp-switch" role="group" aria-label="库存口径">
                    <button aria-pressed={unit==='cost'} onClick={()=>setUnit('cost')}>库存金额</button>
                    <button aria-pressed={unit==='qty'} onClick={()=>setUnit('qty')}>库存数量</button>
                </div>
            </header>
            <div className="cp-nav inv-controls">
                <div className="cp-switch" role="group" aria-label="库存分组">{dimensions.map(d=>
                    <button key={d} aria-pressed={d===dimension} onClick={()=>groupBy(d)}>{stockDimensions[d]}</button>)}</div>
                <label className="od-field">筛选<select aria-label="库存记录筛选" value={condition} onChange={e=>filter(e.target.value as StockCondition)}>
                    {Object.keys(stockConditions).map(k=><option value={k} key={k}>{k}</option>)}
                </select></label>
                <label className="od-search"><Search size={14}/><input type="search" aria-label="搜索库存"
                    placeholder="品牌、类目、ASIN、品名" value={query} onChange={e=>search(e.target.value)}/></label>
            </div>
            {(path.length>0||query||condition!=='全部记录')&&<nav className="inv-controls cp-tools" aria-label="库存筛选路径">
                <button className="od-link" onClick={reset}>清空库存筛选</button>
                {path.map((p,i)=><React.Fragment key={p.dimension}><ChevronRight size={14}/>
                    <button className="od-link" onClick={()=>{groupBy(p.dimension);setPath(path.slice(0,i))}}>
                        {stockDimensions[p.dimension]} · {p.name}<X size={12}/></button></React.Fragment>)}
            </nav>}
            {!rows.length?<p className="od-note">没有匹配的库存，请调整搜索或清空库存筛选。</p>:<>
                <div className="inv-facts">{stockFields.map(k=><button key={k} aria-pressed={metric===k}
                    onClick={()=>rankBy(k)}>{stockMetrics[k]}<b>{show(summary[k])}</b></button>)}</div>
                <small className="cp-caption">{unit==='cost'?'按库存成本统计，缺少分项金额时按单价或该行平均成本估算。':'按快照件数统计。'}
                    {summary.priced<rows.length&&<strong className="cp-behind">总库存缺{unit==='cost'?'成本':'数量'} {rows.length-summary.priced} 行，仅汇总已知值。{summary.total==null&&unit==='cost'?'可切换库存数量。':''}</strong>}
                    库龄有记录 {summary.ageRows} / {rows.length} 行，缺值显示 —。</small>
            </>}
        </div>
        {!!rows.length&&<>
            <div className="ds-pair">
                <Panel title={heading+'排名'} note={measure+' · 前六 · 占当前范围'+stockMetrics[metric]+'的比例'}>
                    <Bars items={ranked.map(g=>({name:g.name,value:g[metric],caption:show(g[metric])+' · '+pct(summary[metric]>0?g[metric]/summary[metric]:null),
                        select:canFocus?()=>focus(g):undefined}))}/>
                </Panel>
                <Panel title={label+'库龄结构'} note={'按'+stockMetrics[metric]+'排名 · '+measure+' · 仅含已知库龄'}>
                    <Stacks labels={labels} items={ranked.filter(g=>g.ageRows).map(g=>({name:g.name,values:g.ages.map(v=>v==null?0:unit==='cost'?Math.round(v):v),
                        caption:show(g.ages.reduce((s,n)=>s+(n??0),0))}))}/>
                </Panel>
            </div>
            <Ranking<Group> key={JSON.stringify([unit,dimension,metric,path,needle,condition])} label={label} rows={groups} images={imageLookup}
                title={label+'库存明细'} note={measure+(canFocus?' · 点击行下钻':'')} searchable={false}
                onPick={canFocus?focus:undefined} initial={stockFields.indexOf(metric)}
                columns={[...stockFields.map(k=>[k,stockMetrics[k],show] as [StockMetric,string,typeof show]),['share','总库存占比',pct]]}/>
            <div className="od-panel inv-foot">
                <div className="cp-distribution"><h3>库龄合计<small>{measure}</small></h3>
                    <div className="cp-stack">{summary.ages.map((v,i)=>v>0&&<i key={i} title={labels[i]+' · '+show(v)}
                        style={{flex:unit==='cost'?Math.round(v):v,background:palette[i]}}/>)}</div>
                    <div>{labels.map((l,i)=><span key={l}><i style={{background:palette[i]}}/>{l}<b>{show(summary.ages[i])}</b></span>)}</div>
                </div>
                <Coverage sales={matched} days={days}/>
            </div>
            {children?.(rows,matched)}
        </>}
    </section>;
}
