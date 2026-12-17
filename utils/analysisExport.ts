import {productFacts,type Sources} from './productFacts';
import Excel from 'exceljs';
import type {DataRow, TargetRow} from '../types';
import type {Diagnosis} from './signals';
import {formatDate} from '../utils';
import {productKey} from './workbench';
import {breakdown, groupProfitDrivers, dimensions, identity, measures, sumRows,
    type AnalysisData, type Contribution, type Dimension, type Measure} from './contribution';

export type Options = {
    data:AnalysisData; targets:TargetRow[]; start:string; end:string; version:string;
    scope:string; field:Measure; by:Dimension;
    // Flat view has a fixed, ordered set of shop products. The board already has scoped rows.
    sources?:Sources; selection?:Diagnosis[]; groups?:Contribution[];
};
type Value = string | number | null | undefined;
type Sheet = {name:string; columns:string[]; rows:Value[][]};
const join = (values:string[]) => [...new Set(values.filter(Boolean))].join(' / ');
const key = (row:DataRow|TargetRow) => identity(row,'parent_asin');
const ratio = (a:number,b:number) => a!=null && b>0 ? a/b : null;
const compareLabel = (c:AnalysisData['comparison'][number]) => (c.daily?'日均':'')+c.label;
const rowInfo = (g:Contribution) => g.current.length ? g.current : g.previous.length ? g.previous : g.annual.length ? g.annual : g.plans;

export function analysisSheets(options:Options):Sheet[] {
    const {data,targets,field,by,start,end,version,scope,selection,groups}=options;
    const included=selection && new Map(selection.map(p=>[p.key,p]));
    const partial=new Set<string>();
    function filter(rows:DataRow[]) {
        if(!included)return rows;
        return rows.filter(r=>{
            if(included.has(productKey(r)))return true;
            partial.add(key(r));
            return false;
        });
    }
    const scoped={...data,currentRows:filter(data.currentRows),
        comparison:data.comparison.map(c=>({...c,rows:filter(c.rows)}))};
    const children=by==='child_asin'&&groups?groups:breakdown(scoped,targets,'child_asin',field,start,end);
    const childMap=new Map(children.map(g=>[g.id,g]));
    if(included){
        const childrenByPlan=new Map(children.flatMap(g=>g.plans.map(t=>[t,g] as const)));
        for(const t of targets){
            if(t.child_asin && t.child_asin!=='Unknown' && !t.child_asin.startsWith('未分配')){
                const bucket=childrenByPlan.get(t);
                if(!bucket || !included.has(bucket.id)) partial.add(key(t));
            }
        }
    }
    const matched=selection?selection.map(p=>childMap.get(p.key)):children;
    if(matched.some(g=>!g)) throw Error('存在无法识别的店铺商品，请核对站点、店铺和 ASIN 后再导出');
    const parents=by==='parent_asin'&&groups?groups:breakdown(scoped,targets,'parent_asin',field,start,end)
        .filter(g=>!included || g.current.length || g.previous.length || g.annual.length);
    const columns=[measures[field],'序时应达','序时达成率','序时差额',...data.comparison.flatMap(c=>
        [compareLabel(c)+'基期',compareLabel(c)+'增减',compareLabel(c)+'变化率']),'状态'];
    const values=(g:Contribution,subset=false):Value[]=>[
        g.actual,subset?null:g.plan,subset?null:g.rate,subset?null:g.gap,
        ...[g.prior,g.annualChange].flatMap(c=>[c?.before,c?.delta,c?.rate]),
        [subset?'部分子体 · 暂停目标判断':'',g.status].filter(Boolean).join(' / ')];
    const bridgeHeaders=field==='gross_profit'&&!data.comparison[0].daily
        ?['销量影响','单件毛利影响','仅成本变化','无有效销量','单边或归属待核']: [];
    const bridge=(g:Contribution)=>{
        if(!bridgeHeaders.length)return [];
        const b=groupProfitDrivers(g,false);
        return [b?.volume,b?.unit,b?.costOnly,b?.unallocated,b?.balance];
    };
    const summary=(items:Contribution[],dim:Dimension):Sheet=>({
        name:dimensions[dim]+'汇总',
        columns:[dimensions[dim],'站点','店铺','负责人','本期店铺商品数',...columns,...bridgeHeaders],
        rows:items.map(g=>{
            const records=rowInfo(g);
            return [g.name,join(records.map(r=>r.country)),join(records.map(r=>r.shop_name)),join(records.map(r=>r.manager)),
                new Set(g.current.map(productKey)).size,...values(g,dim==='parent_asin'&&partial.has(g.id)),...bridge(g)];
        })
    });
    const facts=options.sources&&included?productFacts(options.sources,start,end,data.stockDate):null;
    const detail:Sheet={
        name:'子体明细',columns:['父体','ASIN','站点','店铺','负责人','品名',...columns,...bridgeHeaders,
            '上期父体','上期原父体','上期原负责人','同比原父体','同比原负责人','本期销量','本期销售额','本期毛利','单件毛利','本期广告费',
            ...(included?['转化样本','Sessions','订单量','订单CVR','广告销售','ACOS','TACOS','可售天数','退款金额占比','预警','证据','建议','验收']:[]),
            ...(facts?['可售量','7 日销','7 日覆盖天数','28 日销','28 日覆盖天数','已发在途','接收中','超 180 天成本','退货件数','主要退货原因','低星样本','评论样本']:[])],
        rows:matched.map(g=>{
            const r=g.row??g.plans[0];
            const original=data.basis?.original??((r:DataRow)=>r);
            const p=included?.get(g.id);
            const f=p&&facts?.(p);
            const qty=sumRows(g.current,'sales_quantity'),profit=sumRows(g.current,'gross_profit');
            return [join(rowInfo(g).map(key)),g.name,r?.country,r?.shop_name,r?.manager,r?.product_name,...values(g),...bridge(g),
                join(g.previous.map(key)),join(g.previous.map(r=>key(original(r)))),join(g.previous.map(r=>original(r).manager)),
                join(g.annual.map(r=>key(original(r)))),join(g.annual.map(r=>original(r).manager)),qty,sumRows(g.current,'sales_amount'),profit,ratio(profit,qty),sumRows(g.current,'ad_spend'),
                ...(p?[p.eligibility,p.now.samples?p.now.sessions:null,
                    p.now.noOrders||!p.now.samples?null:p.now.orders,p.cvr,p.ads?p.now.adSales:null,p.acos,p.tacos,p.cover,p.refund,
                    ...(['title','evidence','next','check'] as const).map(k=>p.signals.map(s=>s[k]).join(' / '))]:[]),
                ...(f?[f.qty,f.weekly,f.cover7,f.monthly,f.cover28,f.shipped,f.receiving,f.aged,f.units,f.reason,f.low,f.rated]:[])];
        })
    };
    const sum=(rows:Contribution[])=>rows.reduce((v,g)=>v+(g.actual??0),0);
    const total=sumRows(scoped.currentRows,field);
    const residual=total==null?null:Math.round((total-sum(matched))*100)/100;
    const info:Sheet={name:'统计口径',columns:['项目','说明'],rows:[
        ['来源与口径',version],['生成时间',new Date().toISOString()],['统计范围',scope],['指标',measures[field]],
        ['实际区间',start+' 至 '+end],['覆盖',data.hasCoverage?data.dayCount+' 天':'不完整，仅展示已报数'],
        ...data.comparison.map(c=>[compareLabel(c),formatDate(c.period.start)+' 至 '+formatDate(c.period.end)+
            (c.base?c.daily?' · 仅比较日均':' · 区间合计':' · 缺少可比数据')]),
        ['序时达成率','实际 ÷ 序时应达，非正目标不计算达成率。部分子体不分摊父体目标。'],
        ['分组',data.basis?'按本期唯一负责人和父体重排比较期，缺失或冲突沿用原值。目标不重分。':'按各期实际归属统计，归属变化请核对原父体和原负责人。'],
        ['空白','缺失、不可比或不适用。'],
        ['本期合计',total],['子体明细行数',matched.length],['未归属子体的本期数值',residual],
        ['样本范围','退货和评论按站点与子 ASIN 关联，可能跨店，不可跨店累加。低星统计 1–3 星。共享库存不可跨站合计。'],
        ['库存快照',data.stockDate||'无匹配日期，取可用业绩表期末记录']
    ]};
    return [...(groups&&by!=='parent_asin'&&by!=='child_asin'?[summary(groups,by)]:[]),summary(parents,'parent_asin'),detail,info];
}

export async function analysisWorkbook(options:Options) {
    const book=new Excel.Workbook();
    for(const {name,columns,rows} of analysisSheets(options)){
        const info=name==='统计口径';
        const sheet=book.addWorksheet(name,{views:[{state:'frozen',xSplit:info?0:2,ySplit:1}]});
        sheet.columns=columns.map((label,i)=>({
            header:label,width:info?(i?74:28):/品名|预警|证据|建议|验收|状态/.test(label)?36:Math.max(16,label.length*2+6),
            style:{numFmt:/率$|CVR|ACOS|TACOS|占比/.test(label)?'0.00%':/^(本期销量|销量|订单量|Sessions|本期店铺商品数|可售量|已发在途|接收中|退货件数|低星样本|评论样本)$/.test(label)?'#,##0':'#,##0.00;[Red]-#,##0.00;0.00'}
        }));
        sheet.addRows(rows.map(r=>r.map(v=>typeof v==='number'&&!Number.isFinite(v)?null:v??null)));
        const head=sheet.getRow(1);
        head.height=24;
        head.eachCell(cell=>{
            cell.font={bold:true,color:{argb:'FFFFFFFF'}};
            cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF5847AC'}};
            cell.alignment={vertical:'middle',horizontal:'center'};
        });
        if(info)sheet.getColumn(2).alignment={wrapText:true,vertical:'middle'};
        else sheet.autoFilter={from:{row:1,column:1},to:{row:rows.length+1,column:columns.length}};
    }
    return book;
}

export async function downloadAnalysis(options:Options) {
    const book=await analysisWorkbook(options);
    const content=await book.xlsx.writeBuffer();
    const a=document.createElement('a');
    a.download='TELOS-'+measures[options.field]+'分析-'+options.start+'至'+options.end+'.xlsx';
    a.href=URL.createObjectURL(new Blob([content],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    try { a.click(); } finally { setTimeout(()=>URL.revokeObjectURL(a.href),1000); }
}
