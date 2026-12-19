import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadReview } from './review-sample.mjs';
import { salesCheck, fetchByShop, valueOfAmount } from './sync/sales-checks.mjs';
import { asDataRow } from '../serverless/supabase.js';
import { toDataRow, aggregateRows } from './sync/mapper.mjs';
import trendHandler from '../api/trend.js';
import dataHandler from '../api/data.js';
import coverageHandler from '../api/coverage.js';

const {scope,stock,scopeUI,cockpit:cp,cloud,board,assignment,viewUrl,facts,audit,nav,timings,advisor,contribution:c,workbench:w,signals:s,evidence:e,desk,detail,waterfall,utils:u}=await loadReview(true);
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
  assert.match(manage,/二级类目 × 站点.*站点 × 父体.*销售额趋势.*品牌构成.*流量与转化.*广告效率.*毛利环比拆解.*库存仪表盘.*品牌对比/);
  assert.doesNotMatch(manage,/贡献明细与导出|预警与行动|本期毛利减少前五|预警规则与数据口径|查看分组|cx-queues/);
  const details=render(board.default,{data,targets,products:[],start,finish});
  assert.match(details,/展开证据/);
  assert.match(details,/展开变体/);
  assert.doesNotMatch(manage,/NaN|Infinity|距计划|较上周/);
  const operate=render(desk.default,{view:'operate',data,targets,filters:{startDate:start,endDate:finish},actions:[],issues:[],source:'本地'});
  assert.match(operate,/店铺商品/);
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
  for(const view of ['diagnose','tasks']){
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
test('report-only navigation retains filters and removes pilot entry points',()=>{
    const props={active:'overview',desktop:true,children:'已有筛选',tasks:1};
    const html=render(nav.WorkspaceNav,{...props,reportsOnly:true});
    assert.match(html,/标准报表/);
    assert.match(html,/已有筛选/);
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
  const search=new URLSearchParams(viewUrl.toQuery('week',{startDate:start,endDate:finish,managers:['新负责人']},true));
  assert.equal(search.get('basis'),'current');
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


test('五个视角按组合键聚合，站点、父体和类目互不串组，保留仅目标和仅历史对象',()=>{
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
    if(lens==='brand')assert.equal(groups.length,1);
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
  const html=render(scopeUI.WorkbenchScope,{scope:{filters:f,path:steps}});
  assert.match(html,/筛选.*整体.*品牌 甲.*类目A.*美国.*父体 P.*上一级/);
  assert.doesNotMatch(html,/查看分组|侧边栏/);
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
  assert.match(html,/父体分析 · P.*甲.*2 个店铺子体.*库存仪表盘.*店铺子体对比.*点击子体查看商品诊断/);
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
  const props={view:'manage',targets:[],filters,actions:[],inventory};
  const historical=render(desk.default,{...props,data:make([a],[])});
  assert.match(historical,/业绩表末次记录/);assert.doesNotMatch(historical,/实际在途|库龄结构/);
  const current=render(desk.default,{...props,data:{...make([a],[]),stockDate:finish}});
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
