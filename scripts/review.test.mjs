import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadReview,withReviewModules } from './review-sample.mjs';
import { salesCheck, fetchByShop, valueOfAmount } from './sync/sales-checks.mjs';
import { asDataRow } from '../serverless/supabase.js';
import { toDataRow, aggregateRows } from './sync/mapper.mjs';
import trendHandler from '../api/trend.js';
import dataHandler from '../api/data.js';
import coverageHandler from '../api/coverage.js';

const {ds,team,loader,management,scope,stock,scopeUI,cockpit:cp,cloud,board,assignment,viewUrl,facts,audit,nav,timings,advisor,contribution:c,workbench:w,signals:s,evidence:e,desk,detail,waterfall,utils:u}=await loadReview(true);
const start='2026-12-01', finish='2026-12-31';
const row=(g,child='A',parent='P',other={})=>({child_asin:child,parent_asin:parent,country:'美国',shop_name:'甲',currency:'USD',sid:'1',
  gross_profit:g,sales_quantity:10,sales_amount:100,ad_spend:0,sessions:60,sessions_status:'reported',order_quantity:5,manager:'运营',
  product_name:'品名',date:start,granularity:'day',...other});
const plan=(g,child='A',parent='P')=>({...row(g,child,parent),month:'2026-12',gross_profit_target:g});
const comparison=(rows,label)=>({rows,label,period:{start:new Date(2026,10,1),end:new Date(2026,10,30)},base:rows.length?u.aggregateData(rows):null,daily:false});
const make=(now,prev,year=[])=>({currentRows:now,comparable:prev,yearRows:year,current:u.aggregateData(now),hasCoverage:true,dayCount:31,
  through:new Date(2026,11,31),comparison:[comparison(prev,'环比'),comparison(year,'同比')]});
const render=(Comp,props)=>renderToStaticMarkup(React.createElement(Comp,props));
const within=(v,expected)=>assert.ok(Math.abs(v-expected)<1e-6, v+' vs '+expected);
const prev=[row(2000),row(2500,'B'),row(5000,'C','Q'),row(1500,'D','Q'),row(1000,'E','R'),row(1320,'F','R'),row(100,'G','S'),row(200,'H','S'),row(700,'I','S')];
const now=prev.map((r,i)=>({...r,gross_profit:[1020,2160,4500,1300,900,1200,100,200,1100][i]}));
const targets=prev.map((r,i)=>plan(i?1500:2000,r.child_asin,r.parent_asin));
const data=make(now,prev,[row(700)]);
const group=(d,by='parent_asin',p)=>c.breakdown(d,targets,by,'gross_profit',start,finish,p);
test('冻结样例 · 四父九子，实际、环比、目标缺口按分独立对账',()=>{
  const groups=group(data);
  assert.equal(groups.length,4);
  assert.equal(data.current.gross_profit,12480);
  assert.equal(data.comparison[0].base.gross_profit,14320);
  assert.equal(c.targetValue(targets,'gross_profit',start,finish),14000);
  assert.equal(groups[0].prior.delta,-1320);
  for(const g of groups){
    const kids=group(data,'child_asin',{by:'parent_asin',id:g.id});
    for(const key of ['actual','base','plan','gap']) within(kids.reduce((sum,k)=>sum+k[key],0),g[key]);
  }
  const rec=c.reconcile(groups,-1840);
  assert.equal(rec.balance,0);
  assert.equal(rec.gain,400);
  assert.equal(rec.loss,-2240);
});
test('驾驶台卡片同时呈现目标达成、环比和同比，管理页与商品页均可在 Node 渲染',()=>{
  const manage=render(desk.default,{view:'manage',data,targets,filters:{startDate:start,endDate:finish},actions:[],issues:[],source:'本地'});
  const cards=manage.split('class="cp-kpi od-panel"').slice(1).map(x=>x.split('</button>')[0]);
  assert.equal(cards.length,5);
  assert.match(cards[2],/毛利额.*12,480.*14,000.*达成率.*89.1%.*差额.*1,520.*1,840.*环比.*12.8%.*同比/);
  assert.match(manage,/销售额趋势.*分组分析.*二级类目 × 站点.*站点 × 父体.*店铺子体.*品牌销售额排名.*品牌构成.*品牌对比.*流量与转化.*广告效率.*毛利环比拆解/);
  assert.match(manage,/库存分析/);
  assert.doesNotMatch(manage,/库存仪表盘|库存分析 ↓|经营报表 ↓/);
  assert.doesNotMatch(manage,/贡献明细与导出|预警与行动|本期毛利减少前五|预警规则与数据口径|查看分组|cx-queues/);
  const details=render(board.default,{data,targets,products:[],start,finish});
  assert.match(details,/展开证据/);
  assert.match(details,/展开变体/);
  assert.doesNotMatch(manage,/NaN|Infinity|距计划|较上周/);
  const operate=render(desk.default,{view:'operate',data,targets,filters:{startDate:start,endDate:finish},actions:[],issues:[],source:'本地'});
  assert.match(operate,/过程异常.*结果异常.*查看子体/);
  assert.doesNotMatch(operate,/子体明细|贡献明细/);
  for(const html of [manage,operate])assert.doesNotMatch(html,/人效总览|运营团队|行动复盘|建立跟进|查看行动|AI 顾问/);
  assert.match(manage,/访问与订单转化.*广告渠道表现.*品牌投放结构/);
  assert.doesNotMatch(operate,/class="cx-summary-row"/);
  assert.doesNotMatch(operate,/NaN|Infinity|距计划|较上周/);
});
test('仅上期保留未知、真零独立、归属变动留待核余额',()=>{
  const d=make([row(0),row(12,'X','新归属')],[row(70),row(30,'X','旧归属')]);
  const gs=group(d).filter(g=>g.current.length||g.previous.length);
  assert.equal(gs[0].prior.delta,-70);
  assert.deepEqual(c.reconcile(gs,-88),{gain:0,loss:-70,balance:-18,unmatched:2});
  const [p]=s.queue(w.productList([],[row(30)]),7,finish);
  assert.equal(p.delta,null);
  assert.equal(p.eligibility,'本期缺记录');
  assert.equal(p.signals.length,1);
  assert.equal(c.sumRows([row(0,'A','P',{missing_fields:['gross_profit']})],'gross_profit'),null);
});
test('店铺更名按 sid 合并，同名不同 ID 或币种隔离，父体目标不摊子体',()=>{
  const newer={...row(1),shop_name:'改名'};
  assert.equal(w.productList([newer],[row(3)]).length,1);
  const set=[row(1),{...row(1),sid:'2'},{...row(1),currency:'GBP'}];
  assert.equal(w.productList(set,[]).length,3);
  const gs=c.breakdown(make(set,[]),[plan(30,'')],'child_asin','gross_profit',start,finish);
  assert.equal(gs.length,3);assert.ok(gs.every(g=>g.plan===null));
});
test('跨月按自然日分摊，重复、混合层级、缺月、非正目标不报虚假达成',()=>{
  const t=[{...plan(300),month:'2026-11'},plan(620)];
  assert.equal(c.targetValue(t,'gross_profit','2026-11-29','2026-12-03'),80);
  assert.equal(c.targetValue(t.slice(1),'gross_profit','2026-11-29','2026-12-03'),null);
  for(const rows of [[plan(20),plan(20)],[plan(20,''),plan(10)]])
    assert.equal(c.targetValue(rows,'gross_profit',start,finish),null);
  assert.deepEqual(c.progress(-5,-10),{rate:null,gap:5});
  assert.equal(c.change(100,0).rate,null);
  assert.equal(c.change(-50,-100).rate,.5);
  assert.equal(c.comparisonAt(120,300,{...comparison([row(3)],'环比'),daily:true},10).delta,2);
});
test('单件桥分解广告、履约、修正运费、仅成本和零销量，余项不重复计算',()=>{
  const a={...row(2000),sales_quantity:200,sales_amount:8000,ad_spend:600,fba_fee:400};
  const b={...row(1020),sales_quantity:150,sales_amount:6000,ad_spend:750,fba_fee:480,fba_international_fee:-10};
  const f=c.profitDrivers([b,{...row(-13),sessions_status:'cost_only'}],[a]);
  assert.equal(f.delta,-993);assert.equal(f.costOnly,-13);assert.equal(f.bridge.volume,-500);within(f.bridge.unit,-480);
  const piece=n=>f.bridge.pieces.find(v=>v.name===n).amount;
  within(piece('广告'),-300);within(piece('履约'),-180);within(piece('其他与口径差'),0);
  assert.equal(c.profitDrivers(u.applyFbaFeeCorrection([b],true),[a]).delta,-970);
  assert.equal(c.profitDrivers([{...b,sales_quantity:0}],[a]).bridge,null);
  assert.equal(c.substitute([{before:2,after:4},{before:3,after:5}]).reduce((a,b)=>a+b.amount,0),14);
});
test('较小的转化降幅伴随订单大幅减少也会入队，详情直接带出达成和同比',()=>{
  const days=Array.from({length:12},(_,i)=>({...row(10),date:start.slice(0,-2)+String(i+1).padStart(2,'0'),sessions:i<6?95:88,order_quantity:i<6?(i%2?49:50):40}));
  const [p]=s.queue(w.productList(days,[]),12,'2026-12-12');
  assert.ok(p.signals.some(v=>v.title==='订单减少待查'));
  const bridge=c.orderBridge(p.trend.a,p.trend.b);
  within(bridge.volume,-21.8842105263);within(bridge.conversion,-35.1157894737);
  const html=render(detail.default,{p,metric:group(data,'child_asin')[0],compareLabels:['环比','同比'],start,end:finish});
  assert.match(html,/序时应达.*达成.*环比.*同比/);
  assert.doesNotMatch(html,/NaN|Infinity/);
});
test('低样本延至 14 天，重复日、缺日和空订单不作健康判断',()=>{
  const days=Array.from({length:28},(_,i)=>({...row(1),date:start.slice(0,-2)+String(i+1).padStart(2,'0'),sessions:5,order_quantity:1}));
  const end=days.at(-1).date;
  assert.equal(s.windows(days,end).a.sessions,70);
  assert.equal(e.speed(days,end,28),10);
  assert.equal(e.speed(days.slice(1),end,28),null);
  assert.equal(e.speed([...days.slice(1),days[1]],end,28),null);
  const missing=toDataRow({shop:{id:1},row:{volume:3,asin:'AAA'},date:start});
  assert.equal(missing.order_quantity,undefined);
  assert.equal(aggregateRows([missing,{...missing,order_quantity:2}],'month').rows[0].order_quantity,undefined);
  const raw=asDataRow({date:start,market_metrics:{ads_missing:false,stock_missing:false}},'day');
  assert.ok(raw.ads_missing&&raw.stock_missing&&raw.order_quantity==null);
});
test('阶段预算锁定来源及日期，清仓不自动触发成熟商品补货和广告阈值',()=>{
  const j={stage:'清仓',limits:{[e.periodKey(start,finish,'v')]:{budget:10,minimum:-20}}};
  const product=w.productList([{...row(-30),ad_spend:50,ad_sales:60,ad_orders:2,clicks:10,impressions:100,fba_sellable_qty:0}],[])[0];
  const d=s.diagnose(product,31,finish,e.periodJournal(j,start,finish,'v'));
  assert.deepEqual(d.signals.map(v=>v.title),['区间预算超支','低于毛利底线']);
  assert.equal(e.periodJournal(j,start,finish,'v2').budget,undefined);
  assert.equal(e.periodJournal(j,start,start,'v').budget,undefined);
});
test('关联搜索词拒绝错店、跨币种、无推广 ASIN 与跨期，评论按链接去重',()=>{
  const item={sid:'1',date:start,advertised_asin:'A',currency:'USD',spend:50};
  const hits=e.matchedTerms([item,{...item,sid:'2'},{...item,currency:'EUR'},{...item,advertised_asin:''},{...item,date:'2025-11-01'}],row(0),start,finish);
  assert.deepEqual(hits,[item]);
  const review={asin:'A',country:'美国',date:start,review_link:'same'};
  assert.equal(e.experience(row(0),[],[review,review],start,finish).reviews.length,1);
});
test('跟进保留基线，同问题去重，复查口径冲突、观察中和样本不足不能自动关闭',()=>{
  const baseline={start,end:finish,days:31,source:'云端',corrected:true};
  const cur={start:'2027-01-01',days:31,source:'云端',corrected:true,present:true};
  assert.equal(e.checkpoint(baseline,cur),'');
  for(const v of [{days:30},{corrected:false},{source:'本地'},{start:finish},{present:false}]) assert.ok(e.checkpoint(baseline,{...cur,...v}));
  const draft={issueId:'p',baseline};
  const tasks=w.addTask([],draft,1);
  assert.equal(w.addTask(tasks,draft,2),tasks);
  for(const resultType of ['observe','insufficient'])assert.equal(w.phase({...tasks[0],status:'done',reviewedAt:2,resultType},start),'待复盘');
});
test('逐店回退汇总所有店，任一失败中止，缺少金额不推零，多店费用保留余额',async()=>{
  const shops=[{id:1},{id:2}];
  const op=await fetchByShop(shops,async sid=>({list:[{sids:[sid],amount:5}],total_sum:{amount:5,gross_profit:+sid}}));
  assert.deepEqual(op.total_sum,{amount:10,gross_profit:3});
  await assert.rejects(fetchByShop(shops,async sid=>{if(sid==='2')throw Error('失败');return {list:[]}}));
  assert.equal(valueOfAmount(null),null);assert.equal(valueOfAmount('0'),0);
  const result=salesCheck(start,'USD',[row(5)],{list:[{sids:[1,2],amount:5},{sids:[2],amount:2}],total_sum:{amount:7}},'batch');
  assert.equal(result.detail.residual,5);assert.equal(result.detail.unknown,1);
  assert.equal(result.detail.shops.find(g=>g.sid==='1').orders,null);
});
test('单品取数限制站点身份及日期范围，跨来源金额明细限管理接口，旧库降级',async t=>{
  const token='read-only-test-token-long-enough',admin='admin-test-only-token-long-enough';
  const env={DASHBOARD_READ_TOKEN:token,DASHBOARD_ADMIN_TOKEN:admin,SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-secret'};
  const original={...process.env};Object.assign(process.env,env);
  t.after(()=>{for(const k in env)if(original[k]===undefined)delete process.env[k];else process.env[k]=original[k]});
  const urls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const u=new URL(url);urls.push(u);
    if(u.searchParams.get('select')==='checked_at,differences')return Response.json([{checked_at:'batch',differences:{'2':[{asin:'specific'}],'1':[{asin:'other'}]}}]);
    if(u.pathname.endsWith('/sales_checks'))return new Response('missing',{status:404});
    return Response.json([]);
  });
  async function call(handler,key,query){
    const res={setHeader(){},status(code){this.code=code;return this},json(body){return [this.code,body]}};
    return handler({url:'/?'+query,method:'GET',headers:{authorization:'Bearer '+key}},res);
  }
  const range='from='+start+'&to='+finish,query=range+'&sid=2&asin=B000000001';
  assert.equal((await call(dataHandler,'',query))[0],401);
  assert.equal((await call(dataHandler,token,range+'&sid=1'))[0],400);
  assert.equal((await call(dataHandler,token,query))[0],200);
  assert.equal(urls[0].searchParams.get('sid'),'eq.2');assert.equal(urls[0].searchParams.get('asin'),'eq.B000000001');
  assert.equal((await call(coverageHandler,token,range))[0],401);
  const [code,body]=await call(coverageHandler,admin,range);
  assert.equal(code,200);assert.equal(body.sales,null);
  const shop='from='+start+'&to='+start+'&sid=2&batch=';
  assert.equal((await call(coverageHandler,admin,shop+'old'))[0],409);
  assert.equal((await call(coverageHandler,token,shop+'batch'))[0],401);
  assert.deepEqual((await call(coverageHandler,admin,shop+'batch'))[1].rows,[{asin:'specific'}]);
});

test('预期内标注仅影响指定信号和有效期，缺日不估算新品累计投入',()=>{
  const p=w.productList([row(20)],[row(200)])[0];
  const j={entries:[{day:start,kind:'符合预期',expires:finish,note:'已结束促销'}]};
  assert.equal(s.diagnose(p,31,finish,j).priority,3);
  assert.equal(s.diagnose(p,31,'2027-01-01',j).priority,2);
  assert.equal(e.launchEvidence([row(1)],start,finish),null);
  assert.equal(e.launchEvidence([row(1)],start,start).first,start);
});
test('零值占位行不影响达成，重叠层级只在总览给出带标注的原表合计',()=>{
  assert.equal(c.targetValue([plan(0),plan(20)],'gross_profit',start,finish),20);
  const mixed=[plan(120,''),plan(10)];
  assert.equal(c.targetValue(mixed,'gross_profit',start,finish,true),130);
  assert.equal(c.planConflicts(mixed,'gross_profit',start,finish).length,1);
  const html=render(desk.default,{view:'manage',data,targets:mixed,filters:{startDate:start,endDate:finish},actions:[],issues:[],source:'本地'});
  assert.match(html,/原表暂算/);assert.match(html,/父子层级重叠/);
});
test('七日区间衔接上期日序列，六个专题、阶段、空清单和低样本页可独立渲染',()=>{
  const days=Array.from({length:14},(_,i)=>({...row(10),date:start.slice(0,-2)+String(i+1).padStart(2,'0')}));
  const [p]=s.queue(w.productList(days.slice(7),days.slice(0,7)),7,'2026-12-14');
  assert.equal(p.trend.series.length,14);
  for(const tab of ['毛利','流量','库存','广告','体验','逐日证据','阶段与变更']){
    const html=render(detail.default,{p,initialTab:tab,start,end:'2026-12-14',terms:[],inventory:[],refunds:[],reviews:[],source:'本地'});
    assert.doesNotMatch(html,/NaN|Infinity|undefined/);
  }
  for(const view of ['manage','operate']){
    const html=render(desk.default,{view,data,targets,filters:{startDate:start,endDate:finish},actions:[],issues:[],source:'本地'});
    assert.doesNotMatch(html,/NaN|Infinity|undefined/);
  }
});

test('一项行动可关联多个问题，未结前合并，复盘完成后允许再次跟进',()=>{
  const key='p',issueId=JSON.stringify([key,'转化']);
  const tasks=w.addTask([],{issueId:'first',productKey:key,relatedSignals:[{title:'转化',evidence:'下降'}]},1);
  assert.equal(w.activeIssues(tasks).get(issueId).id,'first-1');
  assert.equal(w.addTask(tasks,{issueId},2),tasks);
  const reviewed=[{...tasks[0],status:'done',resultType:'effective',reviewedAt:3}];
  assert.equal(w.addTask(reviewed,{issueId},4).length,2);
});
test('对账下钻只使用唯一店铺与 ASIN，混合变体归店铺，完全一致明细不重复保存',()=>{
  const a='B000000001',b='B000000002';
  const result=salesCheck(start,'USD',[row(5,a),row(5,b)],{list:[
    {sids:[1],price_list:[{asin:a}],amount:80},
    {sids:[1],price_list:[{asin:b}],amount:100},
    {sids:[1],price_list:[{asin:a},{asin:b}],amount:5}],total_sum:{amount:185}},'batch');
  assert.deepEqual(result.differences['1'],[{asin:a,product:100,orders:80}]);
  assert.equal(result.detail.shops[0].orders_residual,5);
  assert.equal(result.detail.residual,0);
});

test('专题瀑布展示负毛利，单边缺失不计算损失，非正销售额停算毛利率',()=>{
  const currentRows=[{...row(-50),sales_amount:0}],lastRows=[row(20),row(40,'B')];
  const html=render(waterfall.ProfitWaterfall,{current:u.aggregateData(currentRows),last:u.aggregateData(lastRows),currentRows,lastRows});
  assert.match(html,/1 个店铺商品缺少一侧记录/);
  assert.match(html,/暂停收入与毛利率分解/);
  assert.match(html,/\$50.00/);
  assert.doesNotMatch(html,/NaN|Infinity/);
});

test('顾问共用看板口径，不向摘要复制买家备注、原订单或操作记录',()=>{
  const now=[row(20,'A','P',{buyer_comment:'PRIVATE_COMMENT',order_id:'PRIVATE_ID',note:'PRIVATE_NOTE'}),row(40,'A','P',{sid:'2',shop_name:'乙'})];
  const text=advisor.reviewContext({data:{...make(now,[row(40)]),invRows:[]},targets:[plan(30)],start,finish,version:'本地'});
  assert.doesNotMatch(text,/PRIVATE/);
  const parsed=JSON.parse(text);
  assert.equal(parsed.指标[0].实际,60);assert.equal(parsed.指标[0].序时达成,2);
  assert.equal(parsed.指标[0].环比.delta,20);assert.equal(parsed.指标[0].同比,null);
  assert.equal(parsed.毛利环比降额前五及销售前五十去重.length,2);
  assert.equal(parsed.毛利环比降额前五及销售前五十去重[0][12],-20);
});

test('timing samples are bounded, use nearest-rank P75 and contain no query data',()=>{
    timings.resetTimings();
    for (const ms of [3, 100, 1, 2, -1, Infinity, NaN]) timings.recordTime('detail',ms);
    for (let ms=0;ms<=100;ms++) timings.recordApi('/api/data?offset='+ms,ms);
    timings.recordApi('/api/data?sid=test&asin=secret',12);
    timings.recordApi('/api/untracked',90);
    assert.deepEqual(timings.timingSummary(),[
        {label:'打开商品详情',count:4,p75:3},
        {label:'业绩接口',count:100,p75:75},
        {label:'商品日明细接口',count:1,p75:12}
    ]);
    timings.resetTimings();
    assert.deepEqual(timings.timingSummary(),[]);
});
test('报表导航仅保留入口，筛选移至对应板块',()=>{
    const props={active:'overview',desktop:true,children:'已有筛选',tasks:1};
    const html=render(nav.WorkspaceNav,{...props,reportsOnly:true});
    assert.match(html,/标准报表/);
    assert.doesNotMatch(html,/已有筛选|展开筛选|tl-filter-slot/);
    assert.doesNotMatch(html,/经营总览|商品分析|行动复盘|专题分析/);
    assert.match(render(nav.WorkspaceNav,props),/经营总览/);
});
const sheetRequest={data,targets,start,end:finish,field:'gross_profit',by:'parent_asin',version:'本地 · USD',scope:'当前筛选'};
test('Excel 分表复读 · 筛选部分子体暂停父级目标，同时保留单品目标和真实零值',async()=>{
  const current=[row(0,'A','P',{product_name:'=1+1'}),row(99,'B')];
  const subset=s.queue(w.productList(current,[row(25)]),31,finish).filter(p=>p.row.child_asin==='A');
  const book=await audit.analysisWorkbook({...sheetRequest,data:make(current,[row(25)],[row(20)]),selection:subset});
  const content=await book.xlsx.writeBuffer();
  const Excel=(await import('exceljs')).default;
  const result=await new Excel.Workbook().xlsx.load(content);
  const [parent,child,info]=result.worksheets;
  assert.deepEqual(result.worksheets.map(sh=>sh.name),['父体汇总','子体明细','统计口径']);
  const value=(sheet,name)=>sheet.getRow(2).getCell(sheet.getRow(1).values.indexOf(name)).value;
  assert.equal(parent.rowCount,2);
  assert.equal(child.rowCount,2);
  assert.equal(value(parent,'序时应达'),null);
  assert.match(value(parent,'状态'),/部分子体/);
  assert.equal(value(parent,'毛利额'),0);
  assert.equal(value(child,'品名'),'=1+1');
  assert.equal(value(child,'序时应达'),2000);
  assert.equal(value(child,'序时达成率'),0);
  assert.equal(value(child,'环比增减'),-25);
  assert.equal(value(child,'同比增减'),-20);
  assert.equal(info.getCell('B2').value,'本地 · USD');
});
test('Excel 分表覆盖多页及归属变更，日均基期不与期间合计混用',()=>{
  const current=Array.from({length:52},(_,i)=>row(310,'A'+i,'父体'+i));
  const prior=current.map(r=>({...r,gross_profit:600,parent_asin:'旧'+r.parent_asin}));
  const d=make(current,prior);
  d.comparison[0].daily=true;
  const groups=c.breakdown(d,[],'manager','gross_profit',start,finish);
  const [group,parents,children,info]=audit.analysisSheets({...sheetRequest,data:d,targets:[],groups,by:'manager'});
  assert.equal(group.name,'负责人汇总');
  assert.equal(parents.rows.length,104);
  assert.equal(children.rows.length,52);
  assert.ok(children.rows.every(r=>r[children.columns.indexOf('日均环比增减')]===-10));
  assert.ok(children.rows.every(r=>r[children.columns.indexOf('上期父体')].startsWith('旧')));
  assert.equal(info.rows.find(r=>r[0]==='未归属子体的本期数值')[1],0);
});

test('父体量利拆解按子体基准加总，单边与零销量保留余额，不用组合均价倒算',()=>{
  const before=[row(100),row(300,'B'),row(80,'C'),row(-15,'D','P',{sales_quantity:0})];
  const after=[row(200,'A','P',{sales_quantity:20}),row(150,'B','P',{sales_quantity:5}),
    row(-30,'D','P',{sales_quantity:0}),row(32,'E'),row(-10,'A','P',{sales_quantity:0,sessions_status:'cost_only'})];
  const [g]=group(make(after,before));
  const bridge=c.groupProfitDrivers(g,false);
  assert.deepEqual(bridge,{volume:-50,unit:0,comparable:2,oneSided:2,costOnly:-10,unallocated:-15,balance:-48});
  assert.equal(bridge.volume+bridge.unit+bridge.costOnly+bridge.unallocated+bridge.balance,g.prior.delta);
  assert.equal(c.groupProfitDrivers(g,true),null);
});

test('供给和体验列组按日期与站点取样，同店库存与跨店评论分开，缺样本和零不同',()=>{
  const days=Array.from({length:28},(_,i)=>row(60,'A','P',{date:'2026-12-'+String(i+4).padStart(2,'0'),fba_sellable_qty:40}));
  const [p]=s.queue(w.productList(days,[]),28,finish);
  const sample={country:'美国',asin:'A',date:start,rating:4,review_link:'unique',quantity:2};
  const warehouse={...sample,shop_name:'甲',fba_inbound_shipped_qty:0,fba_inbound_receiving_qty:10,
      age_181_270_cost:11,age_271_330_cost:1,age_331_365_cost:3,age_365_plus_cost:5};
  const sources={inventory:[warehouse,{...warehouse,shop_name:'乙',fba_inbound_shipped_qty:20}],
      refunds:[sample,{...sample,date:'2026-11-30'}],reviews:[sample,sample,{...sample,rating:1,country:undefined}]};
  const read=facts.productFacts(sources,start,finish,finish);
  const f=read(p);
  assert.equal(f.weekly,10);assert.equal(f.monthly,10);assert.equal(f.cover28,4);
  assert.equal(f.shipped,0);assert.equal(f.receiving,10);assert.equal(f.aged,20);
  assert.equal(f.rated,1);assert.equal(f.low,0);assert.equal(f.units,2);
  const empty=facts.productFacts({},start,finish)(p);
  for(const k of ['low','units','rated','shipped','aged'])assert.equal(empty[k],null);
  assert.equal(read({...p,days:p.days.slice(1)}).monthly,null);
  const shared=read({...p,row:{...p.row,stockPools:[{key:'shared'}]}});
  assert.equal(shared.cover7,null);assert.equal(shared.aged,null);
  const [,sheet]=audit.analysisSheets({...sheetRequest,data:{...make(days,[]),stockDate:finish},selection:[p],sources});
  assert.equal(sheet.rows[0].length,sheet.columns.length);
  assert.equal(sheet.rows[0][sheet.columns.indexOf('低星样本')],0);
  assert.equal(sheet.rows[0][sheet.columns.indexOf('超 180 天成本')],20);
});

test('当前归属只映射同店同币种比较期，冲突字段单独保留，导出可追溯',()=>{
  const prior=row(200,'A','旧父体',{manager:'原负责人'});
  const current=row(250,'A','新父体',{manager:'新负责人'});
  const mapper=assignment.currentAssignments([current]);
  const moved=mapper.apply(prior);
  assert.equal(moved.manager,'新负责人');
  assert.equal(moved.parent_asin,'新父体');
  assert.equal(prior.manager,'原负责人');
  assert.equal(mapper.original(moved),prior);
  const unrelated=[{...prior,sid:'2'},{...prior,currency:'GBP'},{...prior,country:'英国'}];
  for (const r of unrelated)assert.equal(mapper.apply(r),r);
  const conflict=assignment.currentAssignments([current,{...current,manager:'负责人乙'}]);
  assert.equal(conflict.apply(prior).manager,'原负责人');
  assert.equal(conflict.apply(prior).parent_asin,'新父体');
  const d={...make([current],[moved]),basis:{...mapper.audit([moved]),original:mapper.original}};
  const [parent,child]=audit.analysisSheets({...sheetRequest,data:d,targets:[]});
  assert.equal(parent.rows.length,1);
  assert.equal(parent.rows[0][parent.columns.indexOf('环比增减')],50);
  assert.equal(child.rows[0][child.columns.indexOf('上期原父体')],'旧父体');
  assert.equal(child.rows[0][child.columns.indexOf('上期原负责人')],'原负责人');
  const search=new URLSearchParams(viewUrl.toQuery('week',{startDate:start,endDate:finish,managers:['新负责人']}));
  assert.equal(search.get('basis'),null);
  assert.equal(search.get('manager'),'新负责人');
  assert.equal(search.get('mode'),'week');
});

test('转化改善需有新增毛利、库存保护和可复核退款口径',()=>{
  const base=Array.from({length:14},(_,i)=>row(10,'A','P',{date:'2026-12-'+String(18+i).padStart(2,'0'),
    fba_sellable_qty:300,order_quantity:i<7?5:9,refund_cost:1}));
  const opportunity=(rows,profit=90)=>s.queue(w.productList(rows,[row(profit)]),14,finish)[0].signals.some(v=>v.topic==='机会');
  assert.ok(opportunity(base));
  assert.equal(opportunity(base,150),false);
  assert.equal(opportunity(base.map(r=>({...r,refund_cost:15}))),false);
  assert.equal(opportunity(base.map(r=>({...r,missing_fields:['refund_cost']}))),false);
  assert.equal(opportunity(base.map(r=>({...r,fba_sellable_qty:1}))),false);
});


test('各视角按组合键聚合，站点、父体和类目互不串组，保留仅目标和仅历史对象',()=>{
  const a=row(30,'A','P',{brand:'B',sub_category:'小类',ad_spend:12});
  const b={...a,child_asin:'B',country:'英国',manager:'乙',sales_amount:300,ad_spend:8};
  const old={...a,manager:'旧',country:'加拿大'};
  const t={...a,month:'2026-12',sales_amount_target:500,gross_profit_target:100,ad_spend_target:50,sales_quantity_target:25};
  const d=make([a,b],[old],[a]);
  for(const lens of Object.keys(cp.lenses)){
    const {total,groups}=cp.cockpit(d,[t],start,finish,lens);
    within(total.stats.gross_margin.actual,.15);
    within(total.stats.ad_share.actual,.05);
    within(total.stats.gross_margin.full,.2);
    within(cp.attainment('ad_share',total.stats.ad_share.actual,total.stats.ad_share.full),2);
    within(total.stats.ad_share.changes[1].display,-.07);
    within(total.stats.gross_margin.changes[0].display,-.15);
    within(total.stats.sales_amount.changes[0].display,3);
    assert.equal(groups.reduce((v,g)=>v+(g.stats.sales_amount.actual??0),0),400);
    if(['brand','category','shop'].includes(lens))assert.equal(groups.length,1);
    else {
      assert.equal(groups.length,3);
      const usa=groups.find(g=>cp.inGroup(a,lens,g.id));
      assert.equal(usa.stats.sales_amount.full,500);
      assert.equal(usa.stats.sales_amount.actual,100);
      assert.equal(usa.stats.sales_amount.changes[0],null);
      assert.equal(groups.find(g=>cp.inGroup(old,lens,g.id)).stats.sales_amount.actual,null);
    }
  }
  const only=cp.cockpit(d,[{...t,brand:'待售'}],start,finish,'brand').groups.find(g=>g.name==='待售');
  assert.equal(only.stats.sales_amount.actual,null);
  assert.equal(only.stats.sales_amount.pace,500);
});
test('驾驶台区分缺值、零值、日均回退与冲突暂算',()=>{
  const d=make([row(20)],[row(60,'A','P',{sales_amount:300})]);
  d.through=new Date(2026,11,10);d.dayCount=10;d.comparison[0].daily=true;
  const plans=[plan(31),plan(62)];
  const {total,groups}=cp.cockpit(d,plans,start,finish,'manager');
  assert.equal(groups[0].conflicts.length,1);
  assert.equal(groups[0].stats.gross_profit.pace,30);
  assert.equal(groups[0].stats.gross_profit.full,93);
  assert.equal(c.targetValue(plans,'gross_profit',start,finish),null);
  within(total.stats.sales_amount.changes[0].before,10);
  within(total.stats.gross_margin.changes[0].before,.2);
  assert.equal(total.stats.ad_share.actual,0);
  assert.equal(cp.attainment('ad_share',0,.1),null);
  const incomplete=cp.cockpit({...d,hasCoverage:false},plans,start,finish,'manager');
  assert.equal(incomplete.total.stats.sales_amount.changes[0],null);
  const missing=make([row(10,'A','P',{missing_fields:['ad_spend']})],[]);
  assert.equal(cp.cockpit(missing,[],start,finish,'overall').total.stats.ad_share.actual,null);
  missing.currentRows[0].sales_amount=0;
  assert.equal(cp.cockpit(missing,[],start,finish,'overall').total.stats.gross_margin.actual,null);
});
test('趋势日缺口断线，周日切周，跨月按真实天数摊目标，非日归档不伪造日线',()=>{
  const rows=[row(10),row(30,'A','P',{date:'2026-12-03',sales_amount:300}),row(60,'A','P',{date:'2026-12-06'})];
  const plans=[plan(310)];
  const points=cp.series(rows,plans,start,'2026-12-06','day','gross_profit');
  assert.deepEqual(points.map(p=>p.actual),[10,null,30,null,null,60]);
  assert.equal(points[2].target,10);
  assert.deepEqual(cp.series(rows,plans,start,'2026-12-06','week','gross_margin').map(p=>p.actual),[.1,.6]);
  const split=cp.series([],plans,'2026-11-30','2026-12-03','month','gross_profit');
  assert.deepEqual(split.map(p=>p.target),[null,30]);
  const d=make(rows,[]);
  assert.equal(cp.trendWindow({...d,grain:'month'},start,false).from,'2026-07-01');
  assert.equal(cp.trendWindow({...d,grain:'month'},start,true).grain,'day');
  const html=render(desk.default,{view:'manage',data:d,targets:plans,filters:{startDate:start,endDate:finish},actions:[],issues:[],source:'云端'});
  assert.match(html,/role="slider".*销售额趋势/);
  assert.doesNotMatch(html,/NaN|Infinity/);
});
test('驾驶台云端日趋势使用读权限和币种、限制查询跨度，维度字典回读后仍可筛选、修正和识别缺字段',async t=>{
  const token='test-read-token-long-enough-for-views';
  const env={DASHBOARD_READ_TOKEN:token,SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only',LINGXING_CURRENCY:'USD'};
  const before={...process.env};Object.assign(process.env,env);
  t.after(()=>{for(const k in env)if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k]});
  const items=[start,'2026-12-02'].map(date=>({...row(10),date,asin:'A',ad_spend:null,fba_international_fee:-2}));
  let size;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if(url.startsWith('/api/trend')){
      const res={setHeader(){},status(code){this.code=code;return this},json(body){size=body.dimensions?.length;return Response.json(body,{status:this.code})}};
      return trendHandler({method:'GET',headers:{authorization:init.headers.Authorization},url},res);
    }
    assert.equal(new URL(url).searchParams.get('currency'),'eq.USD');
    return Response.json(items);
  });
  const read=(to,key)=>cloud.fetchDeskDays(start,to,key,new AbortController().signal);
  await assert.rejects(read(finish,''),/密码/);
  await assert.rejects(read('2027-01-01',token),/31/);
  const daily=await read(finish,token);
  assert.equal(size,1);
  assert.equal(daily[0].child_asin,'A');
  assert.equal(cp.inGroup(daily[0],'siteParent',JSON.stringify(['美国','P'])),true);
  assert.equal(u.applyFbaFeeCorrection(daily,true)[0].gross_profit,12);
  assert.equal(c.sumRows(daily,'ad_spend'),null);
});


test('工作台的分组和筛选使用同一组键，保留多选，返回上层保留当前日期',()=>{
  const filters=scope.resetScope({startDate:start,endDate:finish});
  const base={...filters,brands:['甲','乙']};
  const steps=[];
  const us=row(15,'X','P',{brand:'甲',sub_category:'类目A',manager:'王',fba_sellable_qty:10});
  const list=[us,{...us,country:'英国'},{...us,brand:'乙'},{...us,sub_category:'类目B'},{...us,parent_asin:'Q'}];
  let f=base;
  for(const [level,parts,size] of [['brand',['甲'],4],['categorySite',['类目A','美国'],2],['siteParent',['美国','P'],1]]){
    assert.equal(scope.defaultLens(f),level);
    const step=scope.descend(f,level,parts);
    steps.push(step);
    f=step.after;
    assert.equal(list.filter(scope.scopeMatcher(f)).length,size);
    assert.ok(!scope.availableLenses(f).includes(level));
  }
  assert.deepEqual(scope.availableLenses(f),['variant']);
  assert.deepEqual(scope.retainDates(steps[0].before,{...f,endDate:start}),{...base,endDate:start});
  assert.equal(scope.candidates(list,f,'parentAsins').length,2);
  assert.equal(scope.candidates(list,f,'countries').length,2);
  assert.equal(scope.candidates(list,f,'managers').length,1);
  assert.equal(scope.scopeMatcher(f)({...us,brand:'甲,乙'}),false);
  const unknown=scope.descend(filters,'siteParent',['美国','单品 · X']).after;
  assert.equal(scope.scopeMatcher(unknown)({...us,parent_asin:'Unknown'}),true);
  const pinned={...filters,countries:['美国']};
  const focused=scope.descend(pinned,'siteParent',['美国','P']);
  assert.equal(focused.before.countries,focused.after.countries);
  const html=render(scopeUI.WorkbenchScope,{scope:{filters:f,path:steps,replace(){},backTo(){}},rows:[],targets:[],mode:'month',load(){}});
  assert.match(html,/aria-label="国家".*全部店铺.*更多筛选/);
  assert.match(html,/返回整体.*美国.*品牌 甲.*类目A.*父体 P.*上一级/);
  assert.doesNotMatch(html,/查看分组|侧边栏/);
  assert.equal(scope.scopeMatcher({...scope.resetScope({startDate:start,endDate:finish}),query:'甲',queryField:'asin'})(us),false);
  assert.equal(scope.scopeMatcher({...scope.resetScope({startDate:start,endDate:finish}),query:'x',queryField:'asin',queryFuzzy:true})({...us,child_asin:'AX1'}),true);
  assert.equal(scope.scopeMatcher({...scope.resetScope({startDate:start,endDate:finish}),query:'SKU-9',queryField:'sku'})({...us,sku:'SKU-9'}),true);
});
test('站点父体下钻隔离同 ASIN 不同店铺，显示商品诊断、库存与归属',()=>{
  const filters={...scope.resetScope({startDate:start,endDate:finish}),countries:['美国'],parentAsins:['P']};
  const a=row(1,'A','P',{brand:'甲',sub_category:'类目',fba_sellable_qty:10});
  const b={...a,sid:'2',shop_name:'乙',fba_sellable_qty:20};
  const d=make([a,b],[a]);
  const {groups}=cp.cockpit(d,[],start,finish,'variant');
  assert.equal(groups.length,2);
  assert.deepEqual(groups.map(g=>g.id),[w.productKey(a),w.productKey(b)]);
  const html=render(desk.default,{view:'manage',data:d,targets:[],actions:[],filters,inventory:[]});
  assert.match(html,/父体分析 · P.*甲.*2 个店铺子体.*店铺子体对比.*点击子体查看商品诊断/);
  assert.doesNotMatch(html,/库存仪表盘/);
  assert.doesNotMatch(html,/NaN|Infinity|贡献明细与导出|预警与行动/);
});
test('库存按店铺商品取末次可售，去重共享仓，真零、无销量、无记录和缺天独立',()=>{
  const us=row(0,'A','P',{date:start,fba_sellable_qty:100});
  const current={...us,date:'2026-12-02',fba_sellable_qty:4};
  const shared={...current,stockPools:[{key:'A',qty:60}],fba_sellable_qty:60};
  const list=[us,current,{...current,child_asin:'B',fba_sellable_qty:0},{...current,child_asin:'C',sales_quantity:0},
    {...current,child_asin:'D',stock_missing:true},{...current,child_asin:'E',sessions_status:'cost_only'},
    {...shared,country:'法国'},{...shared,country:'德国'}];
  const h=stock.stockHealth(list,10);
  assert.equal(h.qty,68);assert.equal(h.pooled,2);assert.equal(h.unknown,1);
  assert.equal(h.low,2);assert.equal(h.slow,1);assert.equal(h.rated,3);
  within(h.cover,40/30);
  assert.equal(stock.stockHealth(list,0).low,null);
  assert.equal(stock.stockHealth([],31).qty,null);
  assert.equal(stock.stockHealth([shared],31).cover,null);
});
test('库存仪表盘按期末快照分开在途、入库和库龄，历史无快照不借用最新库存',()=>{
  const raw={shop_name:'甲',country:'美国',asin:'A',fulfillable:45,unsellable:3,total_onhand:60,inbound_shipped:8,inbound_receiving:4,
    age_raw:{age_0_30:20,age_181_270:12,age_365_plus:5}};
  const inventory=u.cloudInventoryToRows([raw]);
  const snap=stock.stockSnapshot(inventory);
  assert.deepEqual([snap.total,snap.sellable,snap.shipped,snap.receiving,snap.unsellable,snap.aged],[60,45,8,4,3,17]);
  assert.equal(stock.stockSnapshot(u.cloudInventoryToRows([{asin:'B'}])).aged,null);
  assert.equal(stock.stockSnapshot(u.cloudInventoryToRows([{asin:'B'}])).shipped,null);
  const filters={...scope.resetScope({startDate:start,endDate:finish}),countries:['美国'],parentAsins:['P']};
  const a=row(10,'A','P',{fba_sellable_qty:7});
  assert.equal(stock.inventoryScope([...inventory,{...inventory[0],shop_name:'乙',country:'英国'}],[a],filters).length,1);
  const props={targets:[],filters,inventory,products:[],controls:{section:'库存分析',adPage:'流量漏斗'}};
  const historical=render(management.default,{...props,data:make([a],[])});
  assert.match(historical,/业绩表末次记录/);assert.doesNotMatch(historical,/实际在途|库龄结构/);
  const current=render(management.default,{...props,data:{...make([a],[]),stockDate:finish}});
  assert.match(current,/库存快照 2026-12-31.*实际在途.*入库中.*超 180 天.*库龄结构/);
});
test('云端历史库存按指定日期锁定第一页及后续页，拒绝日期漂移',async t=>{
  let date=start;
  t.mock.method(globalThis,'fetch',async url=>{
    const query=new URL(url,'https://example.invalid').searchParams;
    assert.equal(query.get('date'),start);
    return Response.json({date,total:1,nextOffset:null,rows:[{asin:'A'}]});
  });
  const read=()=>cloud.fetchCloudInventory('test',undefined,start);
  assert.equal((await read()).date,start);
  date=finish;await assert.rejects(read(),/日期不匹配/);
});

const adsRow=(props={})=>row(20,'A','P',{impressions:500,clicks:50,ad_sales:40,ad_spend:10,ad_orders:2,natural_orders:3,
  page_views:98,sp_spend:8,sp_sales:30,sd_spend:2,sd_sales:10,sb_spend:0,sb_sales:0,sbv_sales:0,sbv_spend:0,...props});
test('流量广告按有效访问算转化，按合计算效率，负自然订单与缺字段不画比例',()=>{
  const a=adsRow(), b=adsRow({ad_spend:30,ad_sales:60,natural_orders:-1,order_quantity:90,sessions_status:'pending'});
  const m=ds.adMetrics([a,b]);
  within(m.cvr,5/60);
  assert.equal(m.usable,1);
  within(m.acos,.4);
  within(m.roas,2.5);
  assert.equal(m.natural,2);
  assert.equal(m.organicShare,null);
  assert.equal(m.negative,1);
  const partial=ds.adMetrics([adsRow({missing_fields:['clicks'],ads_missing:true})]);
  const aligned=ds.adMetrics([a,adsRow({clicks:-1,ad_spend:100})]);
  assert.equal(aligned.clickSamples,1);
  assert.equal(aligned.spend,110);
  within(aligned.cpc,.2);
  within(aligned.ctr,.1);
  within(aligned.adCvr,.04);
  assert.equal(partial.clicks,null);
  assert.equal(partial.spend,10);
  assert.equal(ds.channelMix([adsRow({missing_fields:['sp_sales']})])[0].roas,null);
  const bands=ds.acosBands([a,b,adsRow({ad_sales:0}),adsRow({ad_sales:undefined})].map(r=>ds.adMetrics([r])));
  assert.deepEqual(bands.filter(r=>r.count).map(r=>r.name),['20–30%','50–100%','无销售','销售缺失']);
  assert.equal(bands.reduce((s,r)=>s+r.spend,0),60);
});
test('按站点、父体下钻同名商品，跨店子体不合并',()=>{
  const rows=[adsRow(),adsRow({sid:'2',shop_name:'乙'}),adsRow({country:'德国'})];
  const groups=ds.productGroups(rows,false);
  assert.equal(groups.length,2);
  const filter=scope.descend({},'siteParent',groups[0].parts).after;
  assert.ok(scope.atParent(filter));
  const children=ds.productGroups(rows.filter(scope.scopeMatcher(filter)),true);
  assert.deepEqual(children.map(g=>g.id),rows.slice(0,2).map(w.productKey));
});
test('人效按共管人数分摊且总额守恒，重复姓名与跨日工作量去重，未分配按末次库存',()=>{
  const list=[row(10,'A','P',{manager:'甲、乙/甲'}),row(6,'A','P',{manager:'甲、乙',date:finish}),
    row(21,'B','Q',{manager:'甲'}),row(4,'C','R',{manager:'Unknown',fba_sellable_qty:15}),row(1,'C','R',{manager:'',date:finish,fba_sellable_qty:12})];
  const result=team.teamAnalysis(list,31);
  assert.equal(result.count,3);
  assert.equal(result.shared.length,1);
  assert.equal(result.unownedStock.qty,12);
  assert.equal(result.selling.length,2);
  assert.equal(result.perPerson,150);
  assert.equal(result.selling[0].sales,200);
  assert.equal(result.selling[0].profit,29);
  assert.equal(result.selling[0].count,2);
  for(const [key,field] of [['sales','sales_amount'],['profit','gross_profit'],['spend','ad_spend']])
    within(result.people.reduce((s,p)=>s+p[key],0),c.sumRows(list,field));
  const trend=team.teamTrend(list);
  assert.equal(trend[0].values.get('甲'),150);
  assert.equal(trend[1].values.get('乙'),50);
});
const line={日期:start,'广告商品 ASIN':'a',店铺ID:1,币种:'USD',广告活动名称:'auto',投放方式:'手动',花费:'$10',广告销售额:40};
const report=loader.campaignRows([line,{...line,投放方式:''}]);
test('投放方式仅使用明示字段，并隔离日期、店铺、广告 ASIN、币种和缺失销售',()=>{
  assert.throws(()=>loader.campaignRows([{...line,广告销售额:''}]));
  const pack=loader.campaignRows([line,{...line,日期:'2026-11-30'},{...line,币种:'EUR'},{...line,店铺ID:2},{...line,日期:'2026-12-14'},
    {...line,'广告商品 ASIN':'B'},{...line,投放方式:''},{...line,投放方式:'Automatic targeting',花费:0}]);
  const r=ds.matchCampaigns(pack.lines,[adsRow(),adsRow({date:finish})],start,finish);
  assert.equal(r.matched,3);
  assert.equal(r.products.length,1);
  assert.equal(r.byProduct.get(w.productKey(r.products[0])).length,3);
  assert.deepEqual(r.campaigns.map(g=>g.mode),['手动','未标注','自动']);
  assert.equal(ds.campaignTotals(r.campaigns).spend,20);
  assert.equal(ds.campaignTotals(r.campaigns).orders,null);
});
test('领星活动汇总不要求逐日商品行',()=>{
  const board=ds.campaignBoard([
    {date:start,asin:'',sid:'1',shop:'美店',country:'美国',currency:'USD',campaign:'手',mode:'手动',spend:30,output:60,orders:3},
    {date:start,asin:'',sid:'1',shop:'美店',country:'美国',currency:'USD',campaign:'自',mode:'自动',spend:70,output:70,orders:1},
  ]);
  assert.equal(board.matched,2);
  assert.equal(board.products.length,0);
  assert.equal(ds.campaignTotals(board.campaigns).spend,100);
  assert.deepEqual(board.campaigns.map(g=>g.mode).sort(),['手动','自动']);
});
test('流量广告五个视角均可在 Node 渲染，空范围、父体与活动导入不出现假值',()=>{
  const views={'流量广告':{'流量漏斗':'商品流量效率','广告效率':'ACOS 分布','自然与广告':'订单归因明细','投放方式':'广告活动表现','投放结构':'商品渠道花费'}};
  for(const [section,pages] of Object.entries(views))for(const [page,expected] of Object.entries(pages)){
    for(const rows of [[],[adsRow(),adsRow({manager:'甲、乙',date:finish})]]){
      const html=render(management.default,{data:make(rows,[]),filters:{startDate:start,endDate:finish,countries:['美国'],parentAsins:['P']},
        controls:{section,adPage:page,report},products:[]});
      if(rows.length)assert.ok(html.includes(expected),page+' 缺少 '+expected);
      assert.doesNotMatch(html,/NaN|Infinity|undefined|贡献明细与导出|预警与行动/);
    }
  }
});

test('活动明细工作簿能按店铺与站点匹配，日期和金额保真',async()=>{
  const XLSX=await import('xlsx');
  const book=XLSX.utils.book_new();
  const sample={...line,店铺ID:'',店铺:'甲',站点:'US',花费:'$1,240.50'};
  XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([sample]),'广告活动');
  const bytes=XLSX.write(book,{type:'binary',bookType:'xlsx'});
  const original=globalThis.FileReader;
  try{
    globalThis.FileReader=class { readAsBinaryString(result){this.onload({target:{result}})} };
    const pack=await withReviewModules(async load=>(await load('dataLoader.ts')).parseCampaignReport(bytes));
    const matched=ds.matchCampaigns(pack.lines,[adsRow()],start,finish);
    assert.equal(matched.matched,1);
    assert.equal(matched.campaigns[0].spend,1240.5);
    assert.equal(pack.lines[0].date,start);
  }finally{
    if(original)globalThis.FileReader=original;
    else delete globalThis.FileReader;
  }
});

test('组合与参与人筛选分离，单品可往返，原始责任组不双算',()=>{
  const blank=scope.resetScope({startDate:start,endDate:finish});
  const solo=row(200,'A','',{manager:'甲'}),shared=row(500,'B','',{manager:'甲/乙'});
  const set=[solo,shared];
  assert.equal(set.filter(scope.scopeMatcher({...blank,managers:['甲']})).length,2);
  assert.deepEqual(set.filter(scope.scopeMatcher(scope.descend(blank,'manager',['甲']).after)),[solo]);
  assert.deepEqual(set.filter(scope.scopeMatcher({...blank,parentAsins:['单品 · B']})),[shared]);
  assert.equal(set.filter(scope.scopeMatcher({...blank,countries:['__NONE__']})).length,0);
  assert.deepEqual(scope.candidates(set,blank,'managers').map(r=>r[0]).sort(),['甲','乙'].sort());
});
test('毛利仍在增长也能独立触发曝光、点击、CTR、ACOS 恶化，缺明细不编趋势',async()=>{
  const series=Array.from({length:14},(_,i)=>row(200,'A','P',{
    date:'2026-12-'+String(i+1).padStart(2,'0'),ad_spend:20,impressions:i<7?2000:1200,
    clicks:i<7?60:18,ad_sales:i<7?100:55,ad_orders:8,order_quantity:18,sessions:150,
    sales_amount:450,fba_sellable_qty:800
  }));
  const diagnose=list=>s.queue(w.productList(list,[row(60)]),14,'2026-12-14')[0];
  const item=diagnose(series);
  assert.ok(item.delta>0);
  const missing=diagnose(series.map(r=>({...r,gross_profit:0,missing_fields:['gross_profit']})));
  assert.equal(missing.delta,null);
  assert.ok(missing.signals.some(x=>x.title==='毛利待核'));
  assert.ok(!missing.signals.some(x=>x.topic==='毛利'));
  for(const name of ['广告曝光减少','广告点击减少','广告点击率下降','ACOS 恶化']){
    assert.ok(item.signals.some(x=>x.title===name&&x.evidence.includes('→')),name);
    assert.ok(!diagnose(series.map((r,i)=>i===9?{...r,ads_missing:true}:r)).signals.some(x=>x.title===name));
    assert.ok(!diagnose(series.filter((_,i)=>i!==10)).signals.some(x=>x.title===name));
  }
  const other=row(210,'B','P',{fba_sellable_qty:800,ad_spend:0,clicks:0,impressions:0,ad_sales:0,ad_orders:0});
  const list=s.queue(w.productList([...series,other,{...other,sid:'2',shop_name:'乙'},{...other,sid:'3',country:'英国'}],[row(60)]),14,'2026-12-14');
  await withReviewModules(async load=>{
    const {ParentAlerts,ParentVariants,parentGroups}=await load('components/ParentAlerts.tsx');
    const grouped=parentGroups(list);assert.equal(grouped.length,2);
    assert.equal(grouped[0].children.length,3);assert.equal(grouped[0].alerts.length,1);
    const html=render(ParentAlerts,{items:list});
    assert.match(html,/过程异常 1/);assert.match(html,/异常子体.*1 \/ 3/);
    assert.doesNotMatch(html,/英国 · P/);
    assert.match(html,/毛利增长仍预警 1/);
    let selected;
    const variants=ParentVariants({group:grouped[0],open:(p,tab)=>{selected=[p.key,tab]}});
    const markup=renderToStaticMarkup(variants);
    assert.match(markup,/点击.*CTR.*CPC/);
    assert.equal((markup.match(/class="od-link"/g)||[]).length,3);
    const walk=node=>Array.isArray(node)?node.flatMap(walk):node?.props?[node,...walk(node.props.children)]:[];
    const controls=walk(variants).filter(x=>x.type==='button');
    controls.find(x=>x.props.children==='广告点击率下降').props.onClick();
    assert.deepEqual(selected,[item.key,'广告']);
    controls.filter(x=>x.props.className==='od-link').at(-1).props.onClick();
    assert.equal(selected[0],grouped[0].children.at(-1).key);
    const {judgeParent}=await load('utils/parentDiagnosis.ts');
    const prevKids=[row(400,'A','P',{sales_amount:800,sales_quantity:40}),row(200,'B','P',{sales_amount:400,sales_quantity:20}),row(180,'C','P',{sales_amount:360,sales_quantity:18})];
    const one=judgeParent(s.queue(w.productList([
      row(40,'A','P',{sales_amount:500,sales_quantity:25}),
      row(190,'B','P',{sales_amount:390,sales_quantity:19}),
      row(175,'C','P',{sales_amount:350,sales_quantity:17}),
    ],prevKids),31,finish));
    assert.ok(one.signals.some(x=>x.title==='父体毛利下降'));
    assert.ok(one.signals.some(x=>x.title==='单子体拖累'));
    assert.equal(one.lead.row.child_asin,'A');
    const many=judgeParent(s.queue(w.productList([
      row(250,'A','P',{sales_amount:700,sales_quantity:35}),
      row(80,'B','P',{sales_amount:300,sales_quantity:15}),
      row(70,'C','P',{sales_amount:280,sales_quantity:14}),
    ],prevKids),31,finish));
    assert.ok(many.signals.some(x=>x.title==='多子体同步下滑'));
    assert.ok(!many.signals.some(x=>x.title==='单子体拖累'));
  });
});
test('首页两个原表与广告、父体证据位同屏，已移除功能无入口',async()=>{
  await withReviewModules(async load=>{
    const {PLTable,TrafficTable,DashboardReports}=await load('components/TableRenderers.tsx');
    const props={current:data.current,last:data.comparison[0].base,year:null,target:data.current,onOpenDetail:()=>{}};
    const opened=[];
    const reports=DashboardReports({...props,open:k=>opened.push(k)});
    const [pl,ad]=reports.props.children;
    assert.equal(pl.type,PLTable);assert.equal(ad.type,TrafficTable);
    assert.equal(pl.props.current,data.current);assert.equal(ad.props.current,data.current);
    pl.props.onOpenDetail();ad.props.onOpenDetail();assert.deepEqual(opened,['PL','Traffic']);
    const html=render(desk.default,{view:'manage',data,targets,filters:{startDate:start,endDate:finish},reports,source:'本地'});
    assert.match(html,/经营报表/);
    assert.doesNotMatch(html,/经营结构 · P&amp;L 核心业绩/);
    const reportPage=render(management.default,{data,targets,filters:{startDate:start,endDate:finish},reports,inventory:[],products:[],
      controls:{section:'经营报表',adPage:'流量漏斗'}});
    assert.match(reportPage,/经营结构 · P&amp;L 核心业绩.*详细数据.*流量与广告效率.*详细数据/);
    assert.equal((reportPage.match(/>详细数据<|>\s+详细数据\s*</g)||[]).length,2);
    const bar=render(nav.WorkspaceNav,{desktop:true,active:'manage'});
    assert.doesNotMatch(bar+html,/运营团队|团队分工|行动复盘|新建行动|AI 顾问/);
    assert.match(bar,/商品诊断/);
  });
});

test('库存金额优先取原始分项成本，库龄与数量各自合计，缺价不计为零',async()=>{
  const {inventorySnapshotFields}=await import('../shared/source-fields.mjs');
  const age_raw=inventorySnapshotFields({category_level2:'小类',afn_fulfillable_quantity_price:'108.30',
    afn_inbound_shipped_quantity_price:'18.90',inv_age_181_to_270_days:4,inv_age_181_to_270_price:'67.20'});
  const raw={shop_name:'甲',country:'美国',brand:'品牌甲',asin:'X',parent_asin:'P',total_cost:142.5,unit_cost:10,
    fulfillable:6,inbound_shipped:1,inbound_receiving:1,unsellable:0,age_raw};
  const rows=u.cloudInventoryToRows([raw,{...raw,asin:'Y',shop_name:'乙,丙',total_cost:0,unit_cost:0,age_raw:null}]);
  const m=stock.stockSnapshot(rows,'cost'),q=stock.stockSnapshot(rows);
  assert.deepEqual([m.total,m.sellable,m.shipped,m.aged,m.priced,m.shared],[142.5,108.3,18.9,67.2,1,1]);
  assert.deepEqual([q.total,q.sellable,q.shipped,q.aged],[16,12,2,4]);
  assert.equal(rows[0].category_2,'小类');
  assert.equal(stock.stockSnapshot(rows.slice(1),'cost').total,null);
  const legacy=u.cloudInventoryToRows([{fulfillable:6,total_cost:18,total_onhand:9,age_raw:{age_365_plus:1}}]);
  assert.equal(stock.stockSnapshot(legacy,'cost').sellable,12);
  assert.equal(stock.stockSnapshot(legacy,'cost').aged,2);
  const zero=u.cloudInventoryToRows([{fulfillable:0,total_cost:0,total_onhand:0}]);
  assert.equal(stock.stockSnapshot(zero,'cost').total,0);
  const filters=scope.resetScope({startDate:start,endDate:finish});
  const html=render(management.default,{targets:[],filters,inventory:rows,data:{...data,stockDate:finish},products:[],
    controls:{section:'库存分析',adPage:'流量漏斗'}});
  const panel=html.slice(html.indexOf('aria-label="库存仪表盘"'));
  assert.match(panel,/aria-pressed="true">库存金额.*库存数量.*品牌.*站点.*二级类目.*父体.*子体.*143.*总库存缺成本 1 行.*品牌 · FBA 总库存排名.*品牌库龄结构.*品牌库存明细.*可售天数分布/);
  assert.doesNotMatch(panel,/142\.5/);
  assert.doesNotMatch(panel,/目标|达成率|同比|环比|NaN|Infinity/);
});
test('库存按各维度重组保持总额，逐级筛选保留无销量子体和共享仓',()=>{
  const base={brand:'甲',country:'美国',shop_name:'A',category_2:'厨房',parent_asin:'P',asin:'C',fulfillable:5,unit_cost:3};
  const rows=u.cloudInventoryToRows([base,{...base,asin:'D',fulfillable:2},{...base,shop_name:'B',brand:'乙'},
    {...base,shop_name:'X,Y',country:'英国,德国',parent_asin:'Q',asin:'E',fulfillable:4}]);
  for(const d of Object.keys(stock.stockDimensions)){
    for(const unit of ['cost','qty']){
      const {groups,summary}=stock.groupStock(rows,d,unit);
      assert.equal(groups.reduce((s,r)=>s+r.total,0),summary.total);
      assert.equal(summary.total,unit==='cost'?48:16);
      within(groups.reduce((s,r)=>s+r.share,0),1);
    }
  }
  const path=['brand','country','category_2','parent_asin'].map(d=>({dimension:d,id:JSON.stringify(stock.stockParts(rows[0],d))}));
  const selected=stock.selectStock(rows,path,'');
  assert.equal(stock.groupStock(selected,'asin','qty').groups.length,2);
  assert.equal(stock.groupStock(rows,'asin','qty').groups.length,4);
  assert.equal(stock.selectStock(rows,path,'d')[0].asin,'D');
  assert.equal(stock.selectStock(rows,path,'无匹配').length,0);
});

test('本地库存表按中文表头读取站点、二级类目和分项金额，筛选货值缺口',async()=>{
  const XLSX=await import('xlsx');
  const book=XLSX.utils.book_new();
  const source={品牌:'甲',店铺:'店一',站点:'美国',二级类目:'箱包',父体:'P',子体:'A',库存数量:10,库存金额:'1,000.20',FBA可售:9,FBA可售金额:899.5};
  XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([source,{...source,子体:'B',库存金额:'',FBA可售金额:''}]),'库存');
  const original=globalThis.FileReader;
  try{
    globalThis.FileReader=class {readAsBinaryString(result){this.onload({target:{result}})}};
    const {data:rows}=await withReviewModules(async load=>(await load('dataLoader.ts')).parseInventoryData(XLSX.write(book,{type:'binary',bookType:'xlsx'})));
    const r=rows[0];
    assert.deepEqual([r.country,r.category_2,r.parent_asin,r.asin],['美国','箱包','P','A']);
    const summary=stock.stockSnapshot(rows,'cost');
    assert.deepEqual([summary.total,summary.sellable,summary.shipped,summary.aged],[1000.2,899.5,null,null]);
    assert.deepEqual(stock.selectStock(rows,[],'','有货缺成本').map(r=>r.asin),['B']);
  }finally{
    if(original)globalThis.FileReader=original;
    else delete globalThis.FileReader;
  }
});
test('业绩详情和流量详情共用筛选，关闭后仍保留条件',async()=>{
  const {readFile}=await import('node:fs/promises');
  const app=await readFile(new URL('../App.tsx',import.meta.url),'utf8');
  const modal=await readFile(new URL('../components/DetailAnalysisModal.tsx',import.meta.url),'utf8');
  assert.match(app,/detailReady/);
  assert.match(app,/detailModalOpen \|\| detailReady/);
  assert.match(app,/onTypeChange=\{next => setDetailType\(next\)\}/);
  assert.match(modal,/viewKind = type === 'Inventory' \? 'inventory' : 'performance'/);
  assert.match(modal,/aria-label="详细数据报表"/);
  assert.match(modal,/维度拆解/);
});
test('缺快照保留分组可售量，同店子体跨日仅取末次归属与库存',()=>{
  const a=row(1,'A','P',{brand:'旧',fba_sellable_qty:100});
  const b={...a,date:finish,brand:'新',fba_sellable_qty:20};
  const grouped=stock.groupCoverage([a,b],31,'brand');
  assert.deepEqual(grouped.map(g=>[g.name,g.qty,g.cover]),[['新',20,31]]);
});
