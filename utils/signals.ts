import type { Journal } from './evidence';
import type { ProcessDay } from '../types';
import type { productList } from './workbench';

type Product = ReturnType<typeof productList>[number];
export const topics = ['广告','评分','流量','转化','排名','库存','退款','毛利','销售','机会','数据'] as const;
export type Topic = typeof topics[number];
export type Signal = {
    topic:Topic; title:string; level:1|2|3; evidence:string; next:string; check:string;
};
export const ratio=(a:number,b:number)=>b>0 ? a/b : null;
const pct=(v:number)=> (v*100).toFixed(1)+'%';
const usd=(v:number)=> (v<0?'−':'')+'$'+Math.abs(v).toFixed(2);
const salesUsd=(v:number)=>{
    const abs=Math.abs(v);
    const text=abs<10?abs.toLocaleString('en-US',{maximumFractionDigits:2}):Math.round(abs).toLocaleString('en-US');
    return (v<0?'−':'')+'$'+text;
};
const range=(a:string,b:string)=>a.slice(5)+' 至 '+b.slice(5);
const complete=(d:ProcessDay)=>d.sessions_status==='reported' && (d.sessions>0||(!d.sales_quantity&&!d.order_quantity));
function sum(days:ProcessDay[]){
    let orders=0, sessions=0, spend=0, clicks=0, impressions=0, adSales=0, adOrders=0;
    let visits=true, ads=true, hasOrders=true;
    for(const d of days){
        visits &&= complete(d);
        ads &&= !d.ads_missing && [d.ad_spend,d.clicks,d.impressions,d.ad_sales,d.ad_orders].every(v=>Number.isFinite(v)&&v>=0);
        hasOrders &&= d.order_quantity!=null;
        orders+=d.order_quantity||0;
        sessions+=d.sessions;
        spend+=d.ad_spend||0;
        clicks+=d.clicks||0;
        impressions+=d.impressions||0;
        adSales+=d.ad_sales||0;
        adOrders+=d.ad_orders||0;
    }
    return {orders,sessions,spend,clicks,impressions,adSales,adOrders,visits,ads,hasOrders};
}
export function windows(days:ProcessDay[],end:string){
    let width=Math.min(7,Math.floor(days.length/2));
    if(width<3)return;
    const sorted=days.slice().sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
    const short=sorted.slice(-14);
    if(days.length>=28 && (sum(short.slice(0,7)).sessions<60 || sum(short.slice(7)).sessions<60 || sum(short.slice(0,7)).orders<5)){
        const longer=sorted.slice(-28);
        if(longer.every((d,i)=>Date.parse(d.date)===Date.parse(end)-(27-i)*86400000))width=14;
    }
    const series=sorted.slice(-width*2);
    const last=Date.parse(end);
    if(series[series.length-1].date!==end || Date.parse(series[0].date)!==last-(series.length-1)*86400000 ||
        series.some((d,i)=>i>0&&d.date===series[i-1].date))return;
    const a=series.slice(0,width),b=series.slice(width);
    return {a:sum(a),b:sum(b),series,label:range(a[0].date,a[width-1].date)+' → '+range(b[0].date,end)};
}

export function diagnose(p:Product,dayCount:number,end:string,profile?:Journal,archiveSpan?:number){
    const stage=profile?.stage;
    const special=stage==='新品'||stage==='清仓';
    const {row:r,now:n,prev,rank,delta}=p;
    const signals:Signal[]=[];
    const add=(topic:Topic,title:string,level:Signal['level'],evidence:string,next:string,check:string)=>
        signals.push({topic,title,level,evidence,next,check});
    const priorDays=p.previousRows.flatMap(r=>r.sessions_status==='cost_only'?[]:
        r.processDays||(r.granularity==='day'?[r]:[]));
    const recent=p.days.length>0&&p.days.length<28&&priorDays.length&&!p.previousRows.some(r=>r.traffic_conflict)
        ?windows([...priorDays,...p.days],end):undefined;
    const trend=p.conflict?undefined:recent||windows(p.days,end);
    const ads=!n.noAds && !!n.samples && n.clicks>=0 && n.impressions>=0;
    const visits=!n.incomplete && !!n.samples;
    const acos=ads?ratio(n.spend,n.adSales):null;
    const tacos=ratio(n.spend,n.revenue);
    const cvr=visits&&!n.noOrders?ratio(n.orders,n.sessions):null;
    const ctr=ads?ratio(n.clicks,n.impressions):null;
    const cpc=ads?ratio(n.spend,n.clicks):null;
    const adCvr=ads?ratio(n.adOrders,n.clicks):null;
    const refund=ratio(n.refunds,n.revenue);
    const cover=dayCount>0 && n.samples && !r.stockPools?.length && !r.stock_missing && r.fba_sellable_qty>=0 && n.units>0
        ? r.fba_sellable_qty*dayCount/n.units : null;
    const stars=n.samples && r.rating>0 && r.rating<=5?r.rating:null;
    const ratingStart=trend?.series[0];
    const ratingEnd=trend?.series[trend.series.length-1];
    const dailyStars=ratingStart?.rating && ratingEnd?.rating===stars;
    const priorStars=dailyStars ? ratingStart.rating : p.prior?.rating;
    const change=stars && priorStars && priorStars>0 && priorStars<=5 ? Math.round((stars-priorStars)*100)/100:null;
    const sample=r.review_count>0?' · '+r.review_count+' 条评论':' · 评论量待核';
    if(n.rows&&!p.hasProfit)add('数据','毛利待核',3,'本期毛利缺失，暂停毛利判断','核对订单利润表及成本归属','毛利字段完整后重新核算');
    if(!n.rows)add('数据','本期缺记录',3,'上期毛利 '+(p.hasPriorProfit?salesUsd(prev.profit):'—')+' · 本期没有该店铺商品记录','核对数据覆盖、在售状态和店铺映射','核实缺失或真实零销量后重新计算');
    if(n.rows && !n.samples)add('数据','仅成本',3,'本期仅有费用记录','核对费用所属订单及归属日','费用归属已确认');
    if(p.conflict)add('数据','销量不符',3,'领星与原表销量不一致，保留原表','核对店铺、日期与退款调整后重新导入','销量一致，补数成功匹配');
    if(!visits && n.samples)add('数据','流量待核',3,'缺少 Sessions 或有成交但零流量，暂停订单 CVR','检查业务报告是否延迟，按完整日期重新导入','每个有成交的日期均有流量');
    if(trend && (!trend.a.ads||!trend.b.ads) && trend.series.some(d=>d.ads_missing))
        add('数据','日广告待核',3,'日广告列缺失或有无效值，已暂停广告趋势判断','核对领星广告点击量及归因回补','两段日明细均完整且非负');
    if(!ads && n.spend>0)add('数据','广告字段缺失',3,'花费 '+usd(n.spend)+' · 归因或点击字段不全','核对广告订单、销售额、曝光与点击列','完整导入广告报表后复核');
    if(n.rows&&dayCount>0&&profile?.budget!=null&&n.spend>profile.budget)
        add('广告','区间预算超支',1,usd(n.spend)+' / '+usd(profile.budget),'复核归因窗口与预算调整记录','核实超支金额及投入产出');
    if(p.hasProfit&&dayCount>0&&profile?.minimum!=null&&n.profit<profile.minimum)
        add('毛利','低于毛利底线',1,salesUsd(n.profit)+' / '+salesUsd(profile.minimum),'核对阶段计划与单件毛利','下一等长区间达到阶段底线');
    if(ads && n.spend>=15 && n.clicks>=15 && !n.adOrders && !n.adSales)
        add('广告','有花费无广告订单',n.spend>=50?1:2,usd(n.spend)+' · '+n.clicks+' 次点击 · 0 广告单',
            '等归因回补后按搜索词排查无单花费，先限低意图词预算','归因回补后再看 7 天，无单词花费低于 $15');
    else if(!special && acos!=null && n.spend>=20 && acos>=.45)
        add('广告','ACOS 偏高',acos>=.8&&n.spend>=50?1:2,'ACOS '+pct(acos)+' · 花费 '+usd(n.spend)+' / 广告销售 '+salesUsd(n.adSales),
            '核算可承受 ACOS，分开复核品牌词和泛词的出价','7 天后 ACOS 低于 45%，同时毛利额不下降');
    if(!special && ads && tacos!=null && n.spend>=30 && tacos>=.25)
        add('广告','广告占比偏高',2,'TACOS '+pct(tacos)+' · 花费 '+usd(n.spend)+' / 销售 '+salesUsd(n.revenue),
            '分离拉新与防守预算，查自然成交能否承接','下个等长窗口 TACOS 低于 25%，销售额不下降');
    if(ctr!=null && n.impressions>=5000 && ctr<.002 && n.spend>=10)
        add('广告','点击率偏低',2,pct(ctr)+' · '+n.impressions+' 次曝光 / '+n.clicks+' 次点击',
            '拆看广告位、主图与搜索意图，单独测试点击率低的素材','累计 5,000 次曝光后 CTR 至少 0.2%');
    if(stars && (r.review_count>=10 || (r.review_count>0 && n.units>=10)) && (stars<4.2 || (change!=null && change<=-.1))){
        const fall=change!=null&&change<=-.1;
        add('评分',fall?'评分下滑':'低评分',r.review_count>=10 && (stars<4||change!=null&&change<=-.2) && (n.units>=5||n.spend>=20)?1:2,
            (fall?(dailyStars?ratingStart.date.slice(5):'上期')+' '+priorStars+' → ':'')+stars+' 星'+sample+(r.review_count<10?' · 小样本':''),
            '按变体核对最新低星评论和退货原因，区分描述偏差与产品问题','14 天后复核评分不再下降，并记录重复差评主题');
    }
    // Day windows take precedence. Never substitute aggregate ads when a day window is invalid.
    const sameArchive=archiveSpan===dayCount&&!p.days.length&&!priorDays.length&&
        [...p.currentRows,...p.previousRows].every(r=>r.granularity!=='day');
    const sameSpan=dayCount>0&&prev.samples&&n.samples&&!p.conflict&&!p.previousRows.some(row=>row.traffic_conflict)&&
        (sameArchive||p.currentRows.every(row=>row.granularity==='week')&&p.previousRows.every(row=>row.granularity==='week')&&
          new Set(p.currentRows.map(row=>row.date)).size*7===dayCount&&new Set(p.previousRows.map(row=>row.date)).size*7===dayCount ||
         p.currentRows.every(row=>row.granularity==='day')&&p.previousRows.every(row=>row.granularity==='day')&&
          new Set(p.currentRows.map(row=>row.date)).size===dayCount&&new Set(p.previousRows.map(row=>row.date)).size===dayCount);
    const fromArchive=(v:typeof n)=>({...v,visits:!v.incomplete,hasOrders:!v.noOrders,ads:!v.noAds});
    const comparison=trend||(sameSpan&&!p.days.length&&!priorDays.length
        ?{a:fromArchive(prev),b:fromArchive(n),label:'上期 → 本期（各 '+dayCount+' 天）'}:undefined);
    const pair=comparison?.a.ads&&comparison.b.ads?comparison:undefined;
    if(pair&&dayCount>0){
        const {a,b,label}=pair;
        const valid=[a,b].every(x=>[x.impressions,x.clicks,x.adOrders,x.adSales,x.spend].every(v=>Number.isFinite(v)&&v>=0)&&x.clicks<=x.impressions);
        const compare=(x:string)=>label+' · '+x;
        if(valid&&a.impressions>=2000&&b.impressions<=a.impressions*.7)
            add('广告','广告曝光减少',2,compare(a.impressions+' → '+b.impressions+' 次曝光'),'核对预算耗尽、投放状态与可售情况','曝光恢复至前段 90% 以上');
        if(valid&&a.clicks>=50&&b.clicks<=a.clicks*.7)
            add('广告','广告点击减少',2,compare(a.clicks+' → '+b.clicks+' 次点击'),'区分曝光减少与点击率下滑','复核同广告位的点击量');
        if(valid&&a.impressions>=2000&&b.impressions>=2000&&a.clicks>=20){
            const old=a.clicks/a.impressions,now=b.clicks/b.impressions;
            if(now<=old*.75&&old-now>=.001-1e-9)
                add('广告','广告点击率下降',2,compare('CTR '+pct(old)+' → '+pct(now)),'核对关键词、广告位、主图及价格变化','同等样本 CTR 恢复至前段 90%');
        }
        if(valid&&a.spend>=20&&b.spend>=20&&a.adSales>=50&&b.adSales>=50){
            const old=a.spend/a.adSales,now=b.spend/b.adSales;
            if(now-old>=.1-1e-9&&now>=old*1.25)
                add('广告','ACOS 恶化',2,compare(pct(old)+' → '+pct(now)),'核对广告销售归因回补，再分拆 CPC 与广告转化','下一完整区间复核花费和广告销售');
        }
    }
    if(sameSpan&&prev.revenue>=200&&n.revenue>=0&&n.revenue<=prev.revenue*.7&&
       ![...p.currentRows,...p.previousRows].some(row=>row.missing_fields?.includes('sales_amount')))
        add('销售','销售额下降',2,'上期 '+salesUsd(prev.revenue)+' → 本期 '+salesUsd(n.revenue),'检查销量、售价、促销和断货时段','使用同长度区间核对销售额');
    if(sameSpan&&prev.units>=20&&n.units>=0&&n.units<=prev.units*.7&&
       ![...p.currentRows,...p.previousRows].some(row=>row.missing_fields?.includes('sales_quantity')))
        add('销售','销量下降',2,'上期 '+prev.units+' → 本期 '+n.units+' 件','核对主销变体转化与可售天数','下一等长区间核对销量');
    if(comparison){
        const {a,b,label}=comparison;
        const evidence=(x:string)=>label+' · '+x;
        if(a.ads&&b.ads && a.clicks>=20 && b.clicks>=20){
            const before=a.spend/a.clicks,after=b.spend/b.clicks;
            if(before>0 && after>=before*1.3 && b.spend>=20)
                add('广告','CPC 上涨',2,evidence(usd(before)+' → '+usd(after)),
                    '核对广告位加价和竞价策略，分组测试出价','各满 20 次点击后 CPC 涨幅低于 30%，广告订单不减');
            if(a.adOrders>=5 && b.adOrders/b.clicks<=a.adOrders/a.clicks*.7)
                add('广告','广告转化下降',2,evidence(pct(a.adOrders/a.clicks)+' → '+pct(b.adOrders/b.clicks)),
                    '先确认归因是否回补，再核查新增流量词与落地变体','归因完成后广告 CVR 恢复到 '+pct(a.adOrders/a.clicks*.9)+' 以上');
        }
        if(a.visits && b.visits){
            if(a.sessions>=100 && b.sessions<=a.sessions*.7)
                add('流量','访问减少',a.sessions>=300&&b.sessions<=a.sessions*.5?1:2,evidence('Sessions '+a.sessions+' → '+b.sessions),
                    '检查可售状态和购物车，再对照类目排名与广告曝光','下个等长窗口 Sessions 恢复至 '+Math.ceil(a.sessions*.9));
            if(a.hasOrders&&b.hasOrders&&a.sessions>=60&&b.sessions>=60&&a.orders>=5){
                const old=a.orders/a.sessions,now=b.orders/b.sessions;
                if(now<=old*.7 && old-now>=.02)
                    add('转化','订单转化下降',old-now>=.05&&b.sessions>=150?1:2,evidence(pct(old)+' → '+pct(now)+' · 后期 '+b.sessions+' 次访问'),
                        '对照到手价、配送承诺和近期差评，单独验证一项改动','下个等长窗口订单 CVR 恢复至 '+pct(old*.9));
                else if(a.orders-b.orders>=20 && old-now>=.015)
                    add('转化','订单减少待查',2,evidence(a.orders+' → '+b.orders+' 单 · CVR '+pct(old)+' → '+pct(now)),
                        '先分解访问与转化变化，核对主销变体可售和活动记录','下个等长窗口核对订单量与毛利，不将同期变化视为因果');
                if(trend&&now>=old*1.3 && now-old>=.02 && b.orders>a.orders && n.profit>0 && delta!=null && delta>0 &&
                    cover!=null && cover>=14 && refund!=null && refund<.12 && !p.currentRows.some(r=>r.missing_fields?.includes('refund_cost')))
                    add('机会','转化改善',3,evidence(pct(old)+' → '+pct(now)+' · '+a.orders+' → '+b.orders+' 单'),
                        '先核对活动和价格变更，下一窗口持续改善后再小范围验证','下一窗口订单 CVR 仍高于 '+pct(old)+' 且盈利，覆盖低于 14 天或退款金额占比达到 12% 时暂停扩量');
            }
        }
    } else if(visits && prev.rows && !prev.incomplete && !p.conflict && !p.days.length && dayCount>0 && prev.sessions>=100 && n.sessions<=prev.sessions*.7)
        add('流量','访问减少',2,'上期 '+prev.sessions+' → 本期 '+n.sessions+' Sessions','对比广告曝光和自然排名，检查是否缺货','下一完整周期 Sessions 恢复至 '+Math.ceil(prev.sessions*.9));
    if(cvr===0 && n.sessions>=100)
        add('转化','高访问零订单',n.sessions>=250?1:2,n.sessions+' Sessions · 0 单','检查购物车、选项可售情况及配送时间','下个 100 次访问产生订单');
    for(const sub of [true,false]){
        const position=sub?rank?.sub_rank:rank?.bsr_rank;
        const move=sub?rank?.sub_rank_change:rank?.rank_change;
        if(position && move!=null && move<=-(sub?10:500) && position>=(position+move)*1.3 && (n.units>=5||n.sessions>=100)){
            add('排名',sub?'小类排名下滑':'大类排名下滑',2,(sub?rank.sub_rank_category:rank.bsr_category)+' #'+(position+move)+' → #'+position+' · '+((sub?rank.sub_rank_date:null)||rank.rank_date||'期内'),
                '核对是否结束促销、断货或曝光下降，追踪同类目的连续排名','7 天后同类排名回到前 '+Math.ceil((position+move)*1.15)+' 名');
        }
    }
    if(stage!=='清仓' && cover!=null && n.units>=5 && cover<14)
        add('库存',cover===0?'可售为零':'库存覆盖不足',cover<7?1:2,'可售 '+r.fba_sellable_qty+' 件 · '+dayCount+' 天售 '+n.units+' 件 · 约 '+cover.toFixed(1)+' 天',
            '核对在途到仓日和补货周期，确认供货前暂缓扩量','复核可售量覆盖至少 14 天，并确认在途到仓日');
    if(refund!=null && refund>=.12 && n.refunds>=30)
        add('退款','退款金额占比高',refund>=.25&&n.refunds>=100?1:2,usd(n.refunds)+' / 销售 '+salesUsd(n.revenue)+' · '+pct(refund),
            '按原订单日期核对退款批次，排查高频原因与变体','下个等长窗口退款金额占比低于 12%');
    if(special && p.hasProfit && n.profit<0 && profile.minimum==null)
        add('毛利',stage+'投入待核',3,'本期毛利 '+salesUsd(n.profit),'核对阶段投入与剩余预算','确认区间毛利底线后复查');
    if(!special && p.hasProfit && n.samples && (n.profit<=-20 || (delta!=null&&delta<=-50)))
        add('毛利',n.profit<0?'亏损':'毛利下降',n.profit<=-100||delta!=null&&delta<=-200?1:2,'毛利 '+salesUsd(n.profit)+(delta!=null?' · 较上期 '+salesUsd(delta):''),
            '拆解销量、单件成本与广告花费，优先核实最大差额','下一完整周期毛利转正且不低于上期');
    const eligibility=!n.rows?'本期缺记录':!n.samples?'仅成本':p.conflict?'销量不符':!trend?'缺连续日明细':
        !trend.a.visits||!trend.b.visits||!trend.a.hasOrders||!trend.b.hasOrders?'数据待核':
        Math.min(trend.a.sessions,trend.b.sessions)<60?'访问样本不足':trend.a.orders<5?'订单基数小':'可比较';
    const known=profile?.entries?.find(t=>t.kind==='符合预期'&&t.day<=end&&t.expires>=end&&t.note);
    if(known)for(const signal of signals){
        if(!['毛利下降','访问减少','订单减少待查','订单转化下降'].includes(signal.title))continue;
        signal.level=3;
        signal.evidence+=' · 已标注至 '+known.expires+' '+known.note;
    }
    signals.sort((a,b)=>a.level-b.level);
    const priority=signals[0]?.level??4;
    const exposure=Math.max(p.hasProfit?-n.profit:0,-(delta??0),n.spend,n.revenue*.1);
    return {...p,stage,known,eligibility,signals,priority,exposure,trend,cover,stars,change,acos,tacos,cvr,ctr,cpc,adCvr,refund,ads};
}
export type Diagnosis=ReturnType<typeof diagnose>;
export function queue(products:Product[],dayCount:number,end:string,profile?:(key:string)=>Journal,archiveSpan?:number){
    return products.map(p=>diagnose(p,dayCount,end,profile?.(p.key),archiveSpan)).sort((a,b)=>a.priority-b.priority||b.exposure-a.exposure);
}
export function matches(p:Diagnosis,filter:string){
    switch(filter){
        case '全部':return true;
        case '已标注':return !!p.known;
        case '新品':case '成长':case '成熟':case '清仓':return p.stage===filter;
        case '单件亏损':return p.now.units>0&&p.now.profit<0;
        case '库存紧张且放量':return p.cover!=null&&p.cover<14&&p.prev.rows>0&&p.now.units>p.prev.units;
        case '低样本':return ['访问样本不足','订单基数小'].includes(p.eligibility);
        case '缺连续日明细':return p.eligibility===filter;
        case '可比较':return p.eligibility===filter;
        case '优先处理':return p.priority===1;
        case '预警':return p.priority<=2;
        case '盈利中预警':return p.priority<=2&&p.now.profit>0;
        case '亏损':return p.now.profit<0;
        case '毛利下降':return p.delta!=null&&p.delta<0;
        case '全部无广告订单花费':return p.ads&&p.now.spend>0&&!p.now.adOrders&&!p.now.adSales;
        case '缺排名':return !p.rank?.bsr_rank||!p.rank?.sub_rank;
        case '已有排名':return !!p.rank;
        case '缺评分':return !p.stars;
        default:return p.signals.some(s=>s.topic===filter||s.title===filter);
    }
}
