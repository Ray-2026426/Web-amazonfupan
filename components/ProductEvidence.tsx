import React,{useMemo,useState} from 'react';
import {Save,Copy} from 'lucide-react';
import {amount,percent,tone} from './ContributionBoard';
import {cashExact} from './DeskCharts';
import {profitDrivers,orderBridge,substitute} from '../utils/contribution';
import type {Contribution} from '../utils/contribution';
import {windows} from '../utils/signals';
import {launchEvidence,readJournal,periodJournal,periodKey,matchedTerms,experience,speed,firstBreak,type Journal} from '../utils/evidence';
import {fetchProductDays} from '../cloudData';
import {applyFbaFeeCorrection} from '../utils';
import type {Diagnosis} from '../utils/signals';
import type {InventoryRow,RefundRow,ReviewRow,SearchTermRow,ProcessDay} from '../types';

export type EvidenceProps={viewQuery?:string;initialTab?:string;metric?:Contribution;compareLabels?:string[];onSave?:()=>void;source:string;corrected:boolean;p:Diagnosis;inventory:InventoryRow[];refunds:RefundRow[];reviews:ReviewRow[];terms:SearchTermRow[];
    start:string;end:string;version:string;stockDate?:string;days?:ProcessDay[]};
const signed=(n:number)=>amount(n,'gross_profit',true);
const spendText=(n:number|null)=>amount(n,'ad_spend');
const signedSpend=(n:number)=>amount(n,'ad_spend',true);
const ratio=(a:number,b:number)=>b>0&&Number.isFinite(a)?a/b:null;
const num=(v:number)=>v==null?'—':v.toLocaleString('zh-CN',{maximumFractionDigits:2});
function Effects({rows}:{rows:{name:string;amount:number}[]}){
    const max=Math.max(.01,...rows.map(r=>Math.abs(r.amount)));
    return <div className="cx-effects">{rows.map(r=><div key={r.name}>
        <span>{r.name}</span><span className="cx-meter"><i className={tone(r.amount)} style={{width:Math.abs(r.amount)/max*50+'%',left:r.amount<0?(50-Math.abs(r.amount)/max*50)+'%':'50%'}}/></span>
        <b className={tone(r.amount)}>{signed(r.amount)}</b>
    </div>)}</div>
}
function Flow({p}:{p:Diagnosis}){
    const {prev:a,now:b,trend}=p;
    const windows=trend&&trend.a.visits&&trend.b.visits&&trend.a.hasOrders&&trend.b.hasOrders;
    const usable=(t:typeof a)=>t.samples&&!t.incomplete&&!t.noOrders&&t.sessions>0;
    const full=!p.conflict&&usable(a)&&usable(b);
    const bridge=full?orderBridge(a,b):windows?orderBridge(trend.a,trend.b):null;
    const factors=full&&a.orders>0&&b.orders>0&&a.units>0&&b.units>0?substitute([
        {name:'访问量',before:a.sessions,after:b.sessions},
        {name:'订单转化率',before:a.orders/a.sessions,after:b.orders/b.sessions},
        {name:'每单件数',before:a.units/a.orders,after:b.units/b.orders},
        {name:'成交均价',before:a.revenue/a.units,after:b.revenue/b.units}
    ]):a.units>0&&b.units>0?substitute([{name:'销量',before:a.units,after:b.units},
        {name:'成交均价',before:a.revenue/a.units,after:b.revenue/b.units}]):[];
    return <div className="cx-detail">
        <h3>访问与转化</h3>
        {bridge?<div className="cx-spot">
            <small>{full?'较上期':trend.label} · 按先访问后转化分解</small>
            <b>订单变化 {num(bridge.delta)} 单</b>
            <p>访问影响 {num(bridge.volume)} 单 · 转化影响 {num(bridge.conversion)} 单</p>
        </div>:<small>缺少可比访问或订单数据，暂不拆解。</small>}
        {factors.length>0&&<><h3>销售额变化贡献</h3><Effects rows={factors}/><small>逐项替换基期因子，交互项归入后项。分解值不代表可追回金额。</small></>}
        {trend&&<small>连续日样本 · {trend.label} · {p.eligibility} · Sessions {num(trend.a.sessions)} → {num(trend.b.sessions)} · 订单 {trend.a.hasOrders?num(trend.a.orders):'—'} → {trend.b.hasOrders?num(trend.b.orders):'—'}</small>}
    </div>;
}
function Ads({p,terms,start,end}:EvidenceProps){
    const {prev:a,now:b}=p;
    const matched=matchedTerms(terms,p.row,start,end);
    const comparable=p.ads&&a.samples&&!a.noAds;
    const cost=comparable?substitute([
        {name:'曝光变化',before:a.impressions,after:b.impressions},
        {name:'点击率变化',before:a.clicks/a.impressions,after:b.clicks/b.impressions},
        {name:'CPC 变化',before:a.spend/a.clicks,after:b.spend/b.clicks}]):[];
    const sales=comparable?substitute([{name:'点击变化',before:a.clicks,after:b.clicks},
        {name:'广告转化变化',before:a.adOrders/a.clicks,after:b.adOrders/b.clicks},
        {name:'广告客单价变化',before:a.adSales/a.adOrders,after:b.adSales/b.adOrders}]):[];
    return <div className="cx-detail">
        <h3>广告花费变化</h3>{cost.length?<Effects rows={cost}/>:<small>点击或曝光基数不足</small>}
        <h3>广告销售变化</h3>{sales.length?<Effects rows={sales}/>:<small>广告订单或点击基数不足</small>}
        <small>花费增加表示投入上升。广告归因可能延迟，不能用广告单直接推算增量单。</small>
        <h3>广告类型</h3><div className="od-scroll"><table><thead><tr><th>渠道</th><th>花费</th><th>较上期</th><th>广告销售</th><th>ACOS</th></tr></thead><tbody>
        {Object.entries(b.channels).map(([k,[spend,revenue]])=>{
            const complete=(rows:typeof p.currentRows)=>rows.length>0&&rows.every(r=>[k+'_spend',k+'_sales'].every(f=>!r.missing_fields?.includes(f)&&Number.isFinite(r[f])));
            const available=complete(p.currentRows);
            return <tr key={k}><td>{k.toUpperCase()}</td><td>{available?spendText(spend):'—'}</td>
            <td>{available&&comparable&&complete(p.previousRows)?signedSpend(spend-a.channels[k][0]):'—'}</td>
            <td>{available?amount(revenue,'sales_amount'):'—'}</td><td>{available?percent(ratio(spend,revenue)):'—'}</td></tr>
        })}</tbody></table></div>
        <h3>搜索词 · 本地报表</h3>
        {!!matched.length&&<small>严格匹配 {matched.length} 行 · 花费 {spendText(matched.reduce((v,t)=>v+t.spend,0))} · 其余 {terms.length-matched.length} 行未计入本商品</small>}
        {!matched.length?<small>{terms.length?'缺少可匹配的日期、站点店铺、推广 ASIN 或币种。':'当前范围没有匹配的本地样本。可到专题分析按商品和日期读取领星搜索词。'}</small>:
        <div className="od-scroll"><table><thead><tr><th>搜索词 / 活动</th><th>投放 / 匹配</th><th>广告位</th><th>花费</th><th>点击</th><th>广告单</th></tr></thead><tbody>{matched.map((t,i)=><tr key={i}><td>{t.search_term}<small>{t.date} · {t.campaign_name} / {t.ad_group_name}</small></td><td>{t.targeting} / {t.match_type}</td><td>{t.placement||'—'}</td><td>{spendText(t.spend)}</td><td>{num(t.clicks)}</td><td>{num(t.ad_orders)}</td></tr>)}</tbody></table></div>}
    </div>;
}

function Supply({p,inventory,stockDate,end,history,journal}:EvidenceProps&{history:ProcessDay[];journal:Journal}){
    const r=p.row;
    const rows=inventory.filter(t=>t.asin===r.child_asin&&t.shop_name===r.shop_name&&t.country===r.country);
    const qty=r.stock_missing||!p.now.samples?null:r.fba_sellable_qty;
    const pooled=!!r.stockPools?.length;
    const delay=journal.eta?Math.round((Date.parse(journal.eta)-Date.parse(end))/86400000):null;
    return <div className="cx-detail"><h3>供给与库存</h3>
        <small>{r.stockFromInventory?'库存快照 '+stockDate:'业绩表期末'} · 可售 {num(qty)} 件 {pooled?' · 多站共享，不推算单站断货日期':''}</small>
        {[7,28].map(n=>{
            const rate=speed(history,end,n);
            const cover=qty!=null&&!pooled&&rate>0?qty/rate:null;
            return <div key={n} className="cx-spot"><b>近 {n} 天</b>　{rate==null?'日数据不足':'日销 '+num(rate)+' 件 · 覆盖 '+num(cover)+' 天'}
                {cover!=null&&delay!=null&&delay>=0&&<p>预计到仓前 {delay} 天 · {delay>cover?'存在供给空档':'按当前速度可覆盖'}</p>}
                {cover!=null&&journal.lead>0&&<p>补货周期 {journal.lead} 天 · {cover<journal.lead?'需复核供给':'库存覆盖补货周期'}</p>}</div>;
        })}
        {rows.length>0&&<><h3>独立库存快照 · {stockDate||'日期待核'}</h3><div className="od-scroll"><table><thead><tr><th>仓 / MSKU / FNSKU</th><th>可售</th><th>已发在途</th><th>接收中</th><th>超 180 天成本</th></tr></thead><tbody>
          {rows.map((v,i)=><tr key={i}><td>{v.warehouse||'—'}<small>{v.msku} / {v.fnsku}</small></td><td>{num(v.fba_sellable_qty)}</td><td>{num(v.fba_inbound_shipped_qty)}</td><td>{num(v.fba_inbound_receiving_qty)}</td><td>{spendText(v.age_181_270_cost+v.age_271_330_cost+v.age_331_365_cost+v.age_365_plus_cost)}</td></tr>)}</tbody></table></div></>}
        <small>缺少到仓日或共享池总需求时不计算精确补货量。断货期间的实际销量可能低估需求。</small>
    </div>;
}
function Voice({p,refunds,reviews,start,end}:EvidenceProps){
    const {items,reasons,reviews:comments}=experience(p.row,refunds,reviews,start,end);
    return <div className="cx-detail"><h3>退款与体验</h3>
        <p>退款金额 {spendText(p.now.refunds)} · 占销售额 {percent(p.refund)}</p>
        <small>本地导入 · 同站点 ASIN · 按退货发生日和评论日筛选，可能跨店。未关联原订单，暂不计算批次退货率。</small>
        <h3>退货原因 · {items.length} 条记录</h3>
        {reasons.map(([k,v])=><div key={k} className="od-between"><span>{k}</span><b>{v} 件</b></div>)}
        {items.length>0&&<details><summary>买家备注</summary>{items.filter(t=>t.buyer_comment).slice(0,30).map((t,i)=><p key={i}>{t.date} · {t.sku} · {t.buyer_comment}</p>)}</details>}
        <h3>评论 · {comments.length} 条去重样本</h3>
        {comments.slice(0,10).map((t,i)=><div key={i} className="cx-spot"><small>{t.date} · {t.rating} 星</small><b>{t.title}</b><p>{t.content}</p></div>)}
        {!items.length&&!comments.length&&<small>当前范围没有匹配的本地样本，不能推断零退货或零差评。可到专题分析按商品读取领星记录。</small>}
    </div>;
}
export default function ProductEvidence(props:EvidenceProps){
    const {p,start,end,version}=props;
    const {row:r,now:n,prev}=p;
    const [tab,setTab]=useState(props.initialTab||'毛利');
    const [selected,setSelected]=useState('');
    const [feedback,setFeedback]=useState('');
    const id='telos-journal-v1:'+p.key;
    const [journal,setJournal]=useState(()=>periodJournal(readJournal(p.key),start,end,version));
    const [daily,setDaily]=useState<{key:string;rows:import('../types').DataRow[];message:string}>();
    const historyKey=JSON.stringify([p.key,end,props.corrected]);
    const needHistory=props.source==='云端'&&r.sid&&['逐日证据','库存','流量','阶段与变更'].includes(tab)&&!p.conflict;
    React.useEffect(()=>{
        if(!needHistory || daily?.key===historyKey)return;
        const controller=new AbortController();
        fetchProductDays(r,end,controller.signal).then(rows=>{
            if(!controller.signal.aborted)setDaily({key:historyKey,rows:applyFbaFeeCorrection(rows,props.corrected),message:rows.length<28?'近 28 天仅有 '+rows.length+' 天记录，缺日不补零':''});
        }).catch(()=>{if(!controller.signal.aborted)setDaily({key:historyKey,rows:[],message:'日明细读取失败，保留原有证据'})});
        return ()=>controller.abort();
    },[needHistory,historyKey]);
    const extra=daily?.key===historyKey?daily.rows:[];
    const drivers=profitDrivers(p.currentRows,p.previousRows);
    const history=useMemo(()=>{
        const map=new Map<string,ProcessDay>();
        for(const d of [...extra,...(p.trend?.series||[]),...(props.days||p.days)])if(d.sessions_status!=='cost_only')map.set(d.date,d);
        return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
    },[daily,historyKey,props.days,p.days]);
    const days=history.filter(d=>d.date>=start&&d.date<=end);
    const first=firstBreak(history,start);
    const peak=Math.max(1,...days.map(d=>d.sales_quantity));
    const launch=launchEvidence(history,journal.launch,end);
    const extended=!p.conflict&&history.length>=28?windows(history,end):undefined;
    const pick=days.find(d=>d.date===(selected||first?.date))||days.at(-1);
    const event=journal.entries.filter(t=>t.day===pick?.date);
    const missing=days.filter(d=>d.order_quantity==null||d.sessions_status!=='reported');
    const rawDay=(d:ProcessDay)=>p.currentRows.find(v=>v.granularity==='day'&&v.date===d.date)||extra.find(v=>v.date===d.date);
    const bridge=drivers?.bridge;
    const g=props.metric;
    const copy=async()=>{
        const link=new URL(location.href);
        link.hash='item='+encodeURIComponent(p.key);
        const url=new URLSearchParams(props.viewQuery||link.search);
        if(!url.has('from')){url.set('from',start);url.set('to',end)}
        link.search=url.toString()
        try{await navigator.clipboard.writeText(link.href);setFeedback('已复制诊断链接')}catch{setFeedback('无法复制，请检查剪贴板权限')}
    };
    if(!n.rows)return <div className="cx-spot">本期缺记录。上期毛利 {amount(prev.profit)}，上期销量 {prev.units} 件。先核对数据范围和商品归属，暂不判断停售。</div>;
    return <div className="cx-detail">
        <div className="od-between"><small>{version} · 转化样本 {p.eligibility}</small><button className="od-link" onClick={copy}><Copy size={14}/>复制链接</button></div>
        <div className="od-controls od-dims">{['毛利','流量','广告','库存','体验','逐日证据','阶段与变更'].map(k=><button key={k} aria-pressed={tab===k} onClick={()=>setTab(k)}>{k}</button>)}</div>
        {needHistory&&<small role="status">{daily?.key===historyKey?daily.message:'正在读取近 28 天商品明细…'}</small>}
        {tab==='毛利'&&<>
            <div className="cx-spot"><small>本期毛利 · 序时应达 {amount(g?.plan)} · 达成 {percent(g?.rate)} · 差额 {signed(g?.gap)}</small>
            <h2>{amount(g?g.actual:n.profit)}</h2>
            <div className="cx-bridge">{[g?.prior,g?.annualChange].map((c,i)=><span key={i}>{props.compareLabels?.[i]} <b className={tone(c?.delta)}>{signed(c?.delta)}　{percent(c?.rate,true)}</b></span>)}</div>
            {bridge?<p>销量 {bridge.q0} → {bridge.q1} 件　·　单件毛利 {cashExact(bridge.u0)} → {cashExact(bridge.u1)}</p>:<p>{drivers?'零销量或仅成本，不分解单件毛利。':'缺少可比上期，暂不推算变化。'}</p>}</div>
            {drivers&&<Effects rows={[...(bridge?[{name:'销量影响',amount:bridge.volume},{name:'单件毛利影响',amount:bridge.unit}]:[{name:'非可比金额',amount:drivers.unallocated}]),{name:'仅成本变化',amount:drivers.costOnly}]}/>}
            {bridge&&<><h3>单件毛利影响拆分</h3><Effects rows={bridge.pieces}/><small>按本期销量折算，已含在单件毛利影响中。费用缺项与跨报表差异保留在余额，不能据此确认原因。</small></>}
        </>}
        {tab==='流量'&&<><Flow p={p}/>
        {extended&&extended.label!==p.trend?.label&&<div className="cx-spot"><b>补充观察 · {extended.label}</b>
          <p>{extended.a.visits&&extended.b.visits&&extended.a.hasOrders&&extended.b.hasOrders?
              '订单 CVR '+percent(ratio(extended.a.orders,extended.a.sessions))+' → '+percent(ratio(extended.b.orders,extended.b.sessions)):'流量或订单待核'}</p></div>}</>}
        {tab==='广告'&&<Ads {...props}/>}
        {tab==='库存'&&<Supply {...props} journal={journal} history={history}/>}
        {tab==='体验'&&<Voice {...props}/>}
        {tab==='逐日证据'&&<>
            {!!missing.length&&<small>待核日期 · 访问或订单缺失 {missing.map(d=>d.date.slice(5)).join('、')}</small>}
            {first&&<small>首次同星期转化异常 {first.date} · 对比 {first.baseline}，{percent(first.a)} → {percent(first.b)}</small>}
            {pick?<><div className="cx-spot"><b>{pick.date} · {pick.sales_quantity} 件</b>　{pick.sessions_status==='reported'&&pick.order_quantity!=null?'订单 CVR '+percent(ratio(pick.order_quantity,pick.sessions)):'流量待核'}
                {event.map((t,i)=><p key={i}>{t.kind} · {t.note}</p>)}</div>
                <div className="cx-days" aria-label="按日定位">
                    {days.map(d=><button key={d.date} aria-pressed={d.date===pick.date} onClick={()=>setSelected(d.date)}
                        title={d.date+' · '+d.sales_quantity+' 件'} aria-label={d.date+' 销量 '+d.sales_quantity+' 件'}>
                        <i style={{height:Math.max(2,40*d.sales_quantity/peak)}}/>
                        <small>{d.date.slice(8)}</small></button>)}
                </div>
                <div className="cx-bridge"><span>毛利 <b>{amount(rawDay(pick)?.gross_profit)}</b></span><span>广告费 <b>{spendText(pick.ads_missing?null:pick.ad_spend)}</b></span>
                    <span>访问 / 订单 <b>{pick.sessions_status==='reported'?num(pick.sessions):'待核'} / {num(pick.order_quantity)}</b></span>
                    <span>可售 <b>{rawDay(pick)?.stock_missing?'—':num(rawDay(pick)?.fba_sellable_qty)}</b></span></div>
                <div className="od-scroll"><table><thead><tr><th>日期</th><th>销量</th><th>毛利</th><th>访问</th><th>订单</th><th>广告费</th><th>可售</th></tr></thead>
                <tbody>{days.map(d=>{
                    const raw=rawDay(d);
                    return <tr key={d.date} data-selected={pick===d}><td><button aria-pressed={pick===d} onClick={()=>setSelected(d.date)}>{d.date.slice(5)}{journal.entries.some(t=>t.day===d.date)?' •':''}</button></td>
                        <td>{num(d.sales_quantity)}</td><td>{amount(raw?.gross_profit)}</td><td>{d.sessions_status==='reported'?num(d.sessions):'待核'}</td><td>{num(d.order_quantity)}</td><td>{spendText(d.ads_missing?null:d.ad_spend)}</td><td>{raw?.stock_missing?'—':num(raw?.fba_sellable_qty)}</td></tr>
                })}</tbody></table></div></>:<small>缺少当前区间的日明细，周月归档不会拆分为逐日数值。</small>}
        </>}
        {tab==='阶段与变更'&&<>
            <div className="cx-spot"><b>{journal.stage||'阶段待确认'}</b>　{journal.launch?'上架 '+journal.launch:''}
                {journal.launch&&<p>{launch?'累计销量 '+launch.units+' 件 · 首次售出 '+(launch.first||'尚无销量')+' · 广告投入 '+spendText(launch.spend):'上架日至今的日明细不足，暂不累计'}</p>}
                <small>{start} 至 {end} · 预算与底线仅适用于本区间及当前口径</small>
                <p>区间广告 {spendText(n.spend)} / 预算 {spendText(journal.budget)}　·　毛利底线 {amount(journal.minimum)}</p>
                {journal.budget!=null&&n.spend>journal.budget&&<p className="od-bad">区间投入超过预算 {spendText(n.spend-journal.budget)}</p>}
                {journal.minimum!=null&&n.profit<journal.minimum&&<p className="od-bad">低于毛利底线 {amount(journal.minimum-n.profit)}</p>}</div>
            <form onSubmit={e=>{
                e.preventDefault();const f=new FormData(e.currentTarget);
                const val=(key:string)=>String(f.get(key)||'').trim();
                const numeric=(key:string)=>val(key)?Number(val(key)):undefined;
                if(val('kind')==='符合预期'&&(!val('note')||val('expires')<val('day'))){setFeedback('请填写原因与有效期，结束日不得早于变更日');return}
                const entries=val('note')?[{day:val('day'),kind:val('kind'),expires:val('expires'),note:val('note')},...journal.entries]:journal.entries;
                const limits={...journal.limits,[periodKey(start,end,version)]:{budget:numeric('budget'),minimum:numeric('minimum')}};
                const j={limits,stage:val('stage'),launch:val('launch'),budget:numeric('budget'),minimum:numeric('minimum'),eta:val('eta'),lead:numeric('lead'),entries};
                try{localStorage.setItem(id,JSON.stringify(j));setJournal(j);props.onSave?.();setFeedback('已保存到本机');e.currentTarget.querySelector('textarea').value=''}catch{setFeedback('本机保存失败，请检查存储空间')}
            }}>
                <div className="od-form"><label>阶段<select name="stage" defaultValue={journal.stage}><option value="">未确认</option>{['新品','成长','成熟','清仓'].map(k=><option key={k}>{k}</option>)}</select></label>
                <label>上架日<input type="date" name="launch" defaultValue={journal.launch}/></label>
                <label>区间广告预算<input type="number" min="0" step=".01" name="budget" defaultValue={journal.budget}/></label>
                <label>区间毛利底线<input type="number" step=".01" name="minimum" defaultValue={journal.minimum}/></label>
                <label>预计到仓<input type="date" name="eta" defaultValue={journal.eta}/></label>
                <label>补货天数<input type="number" min="1" name="lead" defaultValue={journal.lead}/></label></div>
                <div className="od-form"><label>变更日<input type="date" name="day" defaultValue={end} required/></label><label>变更类型<select name="kind">{['价格','优惠','素材','投放','库存','符合预期','其他'].map(k=><option key={k}>{k}</option>)}</select></label></div>
                <label>符合预期至<input type="date" name="expires"/></label>
                <small>标注符合预期后，有效期内的毛利下降、访问减少和转化下降保留事实并转为观察。</small>
                <label>变更记录<textarea name="note" placeholder="选填，记录改动和验证条件"/></label>
                <button className="od-primary"><Save size={14}/>保存到本机</button>
            </form>
            {journal.entries.map((e,i)=><p key={i}>{e.day} · {e.kind}{e.expires?' 至 '+e.expires:''} · {e.note}</p>)}
        </>}
        {feedback&&<small role="status">{feedback}</small>}
    </div>;
}
