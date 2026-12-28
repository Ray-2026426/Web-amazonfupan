import React,{useEffect,useMemo,useState} from 'react';
import type {DataRow} from '../types';
import type {ProductImageLookup} from '../utils';
import {CLOUD_API_URL,getCloudToken} from '../cloudData';
import {adMetrics,acosBands,channelMix,divide,groupRows,productGroups,matchCampaigns,campaignBoard,campaignTotals,type CampaignLine,type ProductGroup} from '../utils/deskAnalysis';
import {pct} from './CockpitTrend';
import {productKey} from '../utils/workbench';
import {Bars,Cards,Panel,Ranking,Scatter,Stacks,cash,cashExact,fixed,num,palette,type PickProduct} from './DeskCharts';

export const adPages=['流量漏斗','广告效率','自然与广告','投放方式','投放结构'] as const;
export type AdPage=typeof adPages[number];
export type CampaignReport={lines:CampaignLine[];total:number;filename:string};
type Props={page:AdPage;rows:DataRow[];childrenMode:boolean;pick:PickProduct;from:string;to:string;
    imageLookup?:ProductImageLookup;report?:CampaignReport;setReport?:(r?:CampaignReport)=>void};
type CampaignView={matched:number;campaigns:({id:string;name:string;detail:string;mode:string;store:string}&ReturnType<typeof campaignTotals>)[];byProduct:Map<string,CampaignLine[]>;products:DataRow[]};

function shopSpendQuery(rows:DataRow[]){
    const map=new Map<string,number>();
    for(const r of rows){
        const sid=String(r.sid||'').trim(),n=Number(r.ad_spend);
        if(!/^\d{1,20}$/.test(sid)||!Number.isFinite(n)||n<0)continue;
        map.set(sid,(map.get(sid)||0)+n);
    }
    return [...map].filter(([,n])=>n>0).sort(([a],[b])=>a.localeCompare(b)).map(([sid,n])=>sid+':'+n.toFixed(2)).join(',');
}

async function readJson(res:Response){
    const body=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(body.message||'领星广告活动暂时读不到');
    return Array.isArray(body.lines)?body.lines as CampaignLine[]:[];
}

async function loadCampaigns(from:string,to:string,shops:string,signal:AbortSignal){
    const query=new URLSearchParams({from,to,shops});
    const local=await fetch('/api/local-campaigns?'+query,{signal});
    if(local.status!==404)return readJson(local);
    const token=getCloudToken();
    const base=CLOUD_API_URL||'';
    return readJson(await fetch(base+'/api/campaigns?'+query,{signal,headers:token?{Authorization:'Bearer '+token}:{}}));
}

function Campaigns({rows,from,to,report,pick,childrenMode,imageLookup}:Props){
    const shops=useMemo(()=>shopSpendQuery(rows),[rows]);
    const [remote,setRemote]=useState<CampaignLine[]|null>(null);
    const [error,fail]=useState('');
    const [busy,loading]=useState(!report);
    useEffect(()=>{
        if(report)return;
        if(!from||!to||!shops){setRemote([]);loading(false);return}
        const ac=new AbortController();
        loading(true);fail('');
        loadCampaigns(from,to,shops,ac.signal).then(lines=>{if(!ac.signal.aborted)setRemote(lines)})
            .catch(e=>{if(!ac.signal.aborted&&e?.name!=='AbortError'){setRemote(null);fail(e instanceof Error?e.message:'领星广告活动暂时读不到')}})
            .finally(()=>{if(!ac.signal.aborted)loading(false)});
        return()=>ac.abort();
    },[report,from,to,shops]);
    const view:CampaignView=useMemo(()=>{
        if(report)return matchCampaigns(report.lines,rows,from,to);
        return campaignBoard(remote||[]);
    },[report,remote,rows,from,to]);
    const {campaigns,matched,byProduct,products}=view;
    const types=['手动','自动','未标注'];
    const productMix=productGroups(products,childrenMode).map(g=>{
        const lines=g.rows.flatMap(r=>byProduct.get(productKey(r))||[]);
        const [manual,auto,unknown]=types.map(t=>campaignTotals(lines.filter(r=>r.mode===t)).spend);
        return {...g,...campaignTotals(lines),manual,auto,unknown};
    });
    const totals=campaignTotals(campaigns);
    const groups=types.map(name=>{
        const list=campaigns.filter(r=>r.mode===name);
        const m=campaignTotals(list);
        return {...m,name,id:name,count:list.length,share:divide(m.spend,totals.spend)};
    }).filter(g=>g.count);
    const stores=[...groupRows(campaigns,r=>r.store)].map(([name,list])=>({
        name,values:types.map(t=>campaignTotals(list.filter(r=>r.mode===t)).spend),sum:campaignTotals(list).spend
    })).sort((a,b)=>b.sum-a.sum);
    return <>
        <Panel title="手动与自动投放" note={report?'按日匹配本期广告商品':'领星广告活动 · 花费按本期美元广告费拆开'}>
            <div className="ds-import">
                {error&&<p role="alert" className="od-bad">{error}</p>}
                {!report&&busy&&<p>正在从领星读取各店广告活动，店铺多时可能要半分钟。</p>}
                {!report&&!busy&&!error&&!matched&&<p>这段时间没有可拆分的广告花费，或当前店铺还没有领星活动。</p>}
                {report&&<p>{report.filename} · 匹配 {matched} / {report.total} 行 · {campaigns.length} 个店铺活动分组</p>}
                {report&&!matched&&<p>请检查所选日期、广告商品 ASIN、店铺标识与币种是否一致。</p>}
                {!report&&!!matched&&<small>手动、自动以领星活动上的投放方式为准。欧洲等站点的活动金额是当地货币，这里只用来算比例，不直接加进美元。每个活动的 ACOS 仍用该活动自己的花费和销售额。</small>}
            </div>
        </Panel>
        {!!matched&&<>
            <div className="ds-pair">
                <Panel title="花费与回报" note="条长为花费 · 右侧显示广告销售额及 ACOS">
                    <Bars items={groups.map(g=>({name:g.name+' '+cash(g.spend),value:g.spend,caption:cash(g.output)+' · '+pct(g.acos),color:palette[types.indexOf(g.name)]}))}/>
                </Panel>
                <Panel title="店铺投放结构" note="按花费排序 · 右侧为总花费">
                    <Stacks labels={types} items={stores.map(r=>({...r,caption:cash(r.sum)}))}/>
                </Panel>
            </div>
            <Ranking title="投放方式对比" label="方式" rows={groups} searchable={false} columns={[
                ['spend','花费',cash],['share','花费占比',pct],['output','广告销售额',cash],['orders','广告订单'],['acos','ACOS',pct],['roas','ROAS',fixed],['count','活动组'] ]}/>
            <Ranking title="广告活动表现" label="活动" rows={campaigns} note="优先查看高花费项目，可按 ROAS 排序或查找投放方式"
                columns={[[ 'spend','花费',cash],['output','广告销售额',cash],['acos','ACOS',pct],['roas','ROAS',fixed],['orders','广告订单']]}/>
            {!!products.length&&<Ranking title="商品投放方式" label={childrenMode?'店铺子体':'站点 × 父体'} rows={productMix} onPick={pick} images={imageLookup}
                note={childrenMode?'点击子体查看广告诊断':'点击父体查看各店铺子体的投放方式'} columns={[
                    ['spend','花费',cash],['manual','手动花费',cash],['auto','自动花费',cash],['unknown','未标注',cash],
                    ['output','广告销售额',cash],['acos','ACOS',pct],['roas','ROAS',fixed]]}/>}
        </>}
    </>;
}
export default function AdDesk(props:Props){
    const {page,rows,childrenMode,pick,imageLookup}=props;
    const all=useMemo(()=>adMetrics(rows),[rows]);
    const groups:(ProductGroup & ReturnType<typeof adMetrics>)[]=useMemo(()=>productGroups(rows,childrenMode).map(g=>({...g,...adMetrics(g.rows)})),[rows,childrenMode]);
    const label=childrenMode?'店铺子体':'站点 × 父体';
    const drill=childrenMode?'点击子体查看诊断':'点击父体下钻至店铺子体';
    const list={label,onPick:pick,images:imageLookup};
    const base={...list,rows:groups};
    const paid=groups.filter(r=>r.spend>0||r.output>0);
    const [risk,filter]=useState(false);
    if(page==='投放方式')return <Campaigns {...props}/>;
    if(page==='流量漏斗'){
        const steps=[['浏览量',all.views],['访问次数',all.visits],['订单量',all.matchedOrders]] as const;
        return <>
            <Cards items={[
                ['访问次数',num(all.visits),'浏览量 '+num(all.views)],
                ['订单转化率',pct(all.cvr),'订单量 '+num(all.matchedOrders)+' ÷ 访问次数'],
                ['每单件数',fixed(divide(all.units,all.matchedOrders)),'成交件数 '+num(all.units)],
                ['整体客单价',cashExact(divide(all.sales,all.orders)),'总销售额 '+cash(all.sales)]
            ]}/>
            <div className="ds-pair">
                <Panel title="流量漏斗" note={'有效流量记录 '+all.usable+' / '+all.samples+' · 缺失、待回填及冲突已排除'}>
                    <div className="ds-funnel">{steps.map(([name,n],i)=><div key={name}>
                        <div style={{background:palette[i],width:(n==null?0:Math.sqrt(n/Math.max(1,...steps.map(s=>s[1]||0)))*100)+'%'}}/>
                        <b>{name}　{num(n)}</b></div>)}</div>
                </Panel>
                <Panel title="转化效率分布" note={label+' · '+drill}>
                    <Scatter rows={groups} x={r=>r.visits} y={r=>r.cvr} xLabel="访问" yLabel="订单转化率" percent onPick={pick}/>
                </Panel>
            </div>
            <Ranking {...base} title="商品流量效率" note="流量及订单采用有效访问样本，销售额和毛利率按全部记录" columns={[
                ['visits','访问'],['views','浏览'],['matchedOrders','订单'],['units','件数'],['cvr','转化率',pct],['sales','销售额',cash],['margin','毛利率',pct]]}/>
        </>;
    }
    if(page==='自然与广告'){
        const valid=groups.filter(r=>r.organicShare!=null).sort((a,b)=>(b.natural+b.paid)-(a.natural+a.paid)).slice(0,8);
        const alert=groups.filter(r=>r.negative>0);
        return <>
            <Cards items={[
                ['自然订单',num(all.natural),'原表合计 · '+all.negative+' 条负值'],['广告订单',num(all.paid),'每单广告费 '+cashExact(all.cpa)],
                ['自然订单占比',pct(all.organicShare),'自然订单 ÷ 两类订单合计'],['广告销售额占比',pct(divide(all.output,all.sales)),'按广告归因销售额计算']
            ]}/>
            <div className="ds-pair">
                <Panel title="订单来源" note="按两类订单合计取前 8 项 · 排除含负值或缺失的组">
                    <Stacks labels={['自然','广告']} items={valid.map(r=>({name:r.name,values:[r.natural,r.paid],caption:pct(r.organicShare)}))}/>
                </Panel>
                <Panel title="广告依赖与盈利" note="广告订单占比最高的 8 项 · 右侧为占比与毛利率">
                    <Bars items={groups.filter(r=>r.organicShare!=null).sort((a,b)=>a.organicShare-b.organicShare).slice(0,8)
                        .map(r=>({name:r.name,value:1-r.organicShare,caption:pct(1-r.organicShare)+' · '+pct(r.margin),select:()=>pick(r)}))}/>
                </Panel>
            </div>
            {alert.length>0&&<small className="od-note od-caution">{alert.length} 组含自然订单负值，保留原数并暂停计算这些组的来源占比。</small>}
            <Ranking {...list} rows={risk?alert:groups} title="订单归因明细" note={'广告归因窗口可能与下单期不同 · '+drill}
                columns={[[ 'orders','总订单'],['natural','自然订单'],['paid','广告订单'],['organicShare','自然占比',pct],['cpa','广告单成本',cash],['negative','负值记录']]}/>
            {alert.length>0&&<button className="od-link" onClick={()=>filter(!risk)}>{risk?'查看全部明细':'只看含负值的组'}</button>}
        </>;
    }
    if(page==='投放结构'){
        const channels=channelMix(rows).map(c=>({...c,id:c.name,share:divide(c.spend,all.spend)}));
        const items=groups.map(g=>({...g,channels:channelMix(g.rows)}))
            .filter(r=>r.spend>0&&r.channels.every(c=>c.spend!=null)).sort((a,b)=>b.spend-a.spend).slice(0,10);
        const labels=channels.map(c=>c.name);
        return <>
            <div className="ds-pair">
                <Panel title="渠道花费" note="占比以全部广告费为分母">
                    <Bars items={channels.map(c=>({name:c.name,value:c.spend,caption:cash(c.spend)+' · '+pct(c.share)}))}/>
                </Panel>
                <Panel title="渠道销售贡献" note="广告归因销售额及 ROAS">
                    <Bars items={channels.map(c=>({name:c.name,value:c.output,caption:cash(c.output)+' · '+fixed(c.roas)}))}/>
                </Panel>
            </div>
            <Ranking label="渠道" title="渠道效率" rows={channels} searchable={false} columns={[
                ['spend','花费',cash],['share','占比',pct],['output','广告销售额',cash],['acos','ACOS',pct],['roas','ROAS',fixed]]}/>
            <Panel title={label+'投放组合'} note="四类渠道内花费占比 · 按总花费取前 10 项">
                <Stacks labels={labels} items={items.map(r=>({name:r.name,values:r.channels.map(c=>c.spend),caption:cash(r.spend)}))}/>
            </Panel>
            <Ranking {...list} rows={paid.map(g=>{const [sp,sb,sbv,sd]=channelMix(g.rows);return {...g,SP:sp.spend,SB:sb.spend,SBV:sbv.spend,SD:sd.spend}})}
                label={label} title="商品渠道花费" note={drill} columns={[[ 'spend','广告费',cash],['SP','SP',cash],['SB','SB',cash],['SBV','SBV',cash],['SD','SD',cash]]}/>
        </>;
    }
    const flagged=paid.filter(r=>r.spend>0&&(r.output===0||r.acos>=.5));
    return <>
        <Cards items={[
            ['广告花费',cash(all.spend),'广告占比 '+pct(all.tacos)],['广告销售额',cash(all.output),'ACOS '+pct(all.acos)],
            ['ROAS',fixed(all.roas),'广告转化率 '+pct(all.adCvr)],['CPC',cashExact(all.cpc),'点击 '+num(all.clicks)+' · CTR '+pct(all.ctr)]
        ]}/>
        {all.clickSamples<all.samples&&<small>点击、CPC、CTR 和广告转化率按点击量有效的 {all.clickSamples} / {all.samples} 条商品记录计算。</small>}
        <div className="ds-pair">
            <Panel title="花费与产出" note={label+' · '+drill}>
                <Scatter rows={paid} x={r=>r.spend} y={r=>r.output} xLabel="花费 $" yLabel="广告销售额 $" onPick={pick}/>
            </Panel>
            <Panel title="ACOS 分布" note="有花费的分组数及花费占比 · 左闭右开">
                <Bars items={acosBands(paid).map((b,i)=>({name:b.name,value:b.spend,caption:b.count+' 组 · '+pct(divide(b.spend,all.spend)),color:i<3?palette[2]:i<4?palette[3]:palette[4]}))}/>
            </Panel>
        </div>
        <div className="cp-nav"><div className="cp-switch">
            <button aria-pressed={!risk} onClick={()=>filter(false)}>全部投放</button>
            <button aria-pressed={risk} onClick={()=>filter(true)}>无产出或 ACOS ≥ 50% · {flagged.length}</button>
        </div></div>
        <Ranking {...list} rows={risk?flagged:paid} title="商品投放效率" note={drill} columns={[
            ['spend','花费',cash],['output','广告销售额',cash],['acos','ACOS',pct],['roas','ROAS',fixed],['clicks','点击'],['paid','广告订单'],['cpc','CPC',cashExact],['adCvr','广告转化率',pct],['margin','毛利率',pct]]}/>
    </>;
}
