import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { toDataRow, aggregateRows } from './sync/mapper.mjs';
import { asDataRow } from '../serverless/supabase.js';

async function load(name) {
  const source = await readFile(new URL('../utils/' + name + '.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions:{ module:ts.ModuleKind.ESNext, target:ts.ScriptTarget.ES2022 }}).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
}
const { trafficIndex, enrichTraffic } = await load('traffic');
const { addTask, phase, productList, management, orderCvr } = await load('workbench');
const sample = (data={}) => toDataRow({shop:{id:1,name:'shop',country:'美国'},date:'2026-12-01',
  row:{asin:'B000000001',volume:1,amount:100,order_items:1,sessions:3,sessions_mobile:7,sessions_total:10,
    page_views_total:16,cate_rank:100,rank_category:'Home',small_cate_rank:[{category:'Bins',rank:4}],...data}});
const a=sample();
const b={...sample({cate_rank:80,small_cate_rank:[],sessions_total:12}),date:'2026-12-02',rank_date:'2026-12-02'};
const pack=rows=>trafficIndex({source:'lingxing-mcp',rows});
const monthly={...a,sales_quantity:2,sessions:9,gross_profit:12};
const patch=rows=>enrichTraffic([monthly],pack(rows),'month','2026-12-02')[0];

test('领星总会话优先，浏览器分量不得单独作为总流量，真实零保留',()=>{
  assert.equal(sample({sessions_total:23}).sessions,23);
  assert.equal(sample({sessions_total:null}).sessions,10);
  assert.equal(sample({sessions_total:null,sessions_mobile:undefined}).sessions_status,'missing');
  assert.equal(sample({sessions_total:0}).sessions_status,'pending');
  assert.equal(sample({sessions_total:0,volume:0}).sessions_status,'reported');
  assert.deepEqual([a.bsr_rank,a.bsr_category,a.sub_rank,a.sub_rank_category],[100,'Home',4,'Bins']);
});
test('日转月、周时只加总可加指标，独立保留大小类最近值与日期',()=>{
  for(const mode of ['month','week']){
    const [r]=aggregateRows([b,a],mode).rows;
    assert.deepEqual([r.sessions,r.page_views,r.bsr_rank,r.sub_rank,r.sub_rank_date],[22,32,80,4,a.date]);
  }
  const p=patch([b,a]);
  assert.deepEqual([p.sessions,p.page_views,p.rank_change,p.sub_rank,p.gross_profit],[22,32,20,4,12]);
  assert.equal(patch([a,{...b,bsr_category:'Books'}]).rank_change,undefined);
});
test('缺日、跨店、跨站、重复、非领星、销量不一致均不可覆盖',()=>{
  assert.equal(patch([a]),monthly);
  assert.equal(patch([a,{...b,country:'英国'}]),monthly);
  assert.equal(patch([a,{...b,shop_name:'shop two'}]),monthly);
  assert.throws(()=>pack([a,a]));
  assert.throws(()=>trafficIndex({source:'other',rows:[a]}));
  const blocked=patch([a,{...b,sales_quantity:3}]);
  assert.equal(blocked.traffic_conflict,true);
  assert.equal(blocked.sessions,monthly.sessions);
});
test('已知部分流量缺失时保留已报量，不据此计算订单转化',()=>{
  const [p]=productList([patch([a,{...b,sessions:0,sessions_status:'pending'}])],[]);
  assert.equal(p.now.sessions,10);
  assert.equal(orderCvr(p.now),null);
  assert.equal(orderCvr(productList([a,b],[])[0].now),2/22);
  assert.equal(productList([a,{...b,shop_name:'shop2'}],[]).length,2);
});
test('云端读取保留粒度、真实零、日期和排名，不覆盖收入',()=>{
  const r=asDataRow({period:'2026-12',asin:'A',sid:'1',sales_amount:10,sessions:0,
    market_metrics:{sales_amount:50,bsr_rank:14,sub_rank:2,sessions_status:'pending',sub_rank_date:'2026-12-10'}},'month');
  assert.deepEqual([r.date,r.granularity,r.sales_amount,r.sub_rank,r.sub_rank_date,r.sessions_status],['2026-12-01','month',10,2,'2026-12-10','pending']);
});
test('管理端保留无目标与只有目标的分组，不虚构达成率',()=>{
  const list=management([{...a,manager:'A'}],[],[{manager:'B'}],'manager',()=>({gross_profit:5,sales_amount:10}));
  assert.equal(list.length,2);
  assert.ok(list.every(g=>g.gap===null));
});
test('同一范围未结案行动去重，逾期、执行完成和复盘归档分开',()=>{
  const draft={issueId:'a',owner:'A',dueDate:'2026-12-02'};
  const initial=addTask([],draft,1);
  assert.equal(initial,addTask(initial,draft,2));
  assert.equal(phase(initial[0],'2026-12-03'),'已逾期');
  const done={...initial[0],status:'done'};
  assert.equal(phase(done,''),'待复盘');
  const reviewed={...done,reviewedAt:42,resultType:'effective'};
  assert.equal(phase(reviewed,''),'已复盘');
  assert.equal(addTask([reviewed],draft,3).length,2);
});

const { queue, matches }=await load('signals');
const product=(overrides={},prior=[])=>queue(productList([{...a,gross_profit:100,ad_spend:0,ad_sales:0,ad_orders:0,clicks:0,impressions:0,ads_missing:false,stock_missing:false,...overrides}],prior),12,'2026-12-12')[0];
test('无需发生亏损即可独立发出广告、评分、库存、转化和退款预警',()=>{
  const p=product({sales_quantity:24,order_quantity:0,sessions:200,fba_sellable_qty:4,
    rating:3.8,review_count:30,ad_spend:60,clicks:30,impressions:5000,refund_cost:45});
  for(const key of ['广告','评分','库存','转化','退款','盈利中预警','优先处理'])assert.ok(matches(p,key),key);
  assert.equal(p.cover,2);
  assert.ok(p.signals.every(s=>s.next&&s.evidence&&s.check));
  assert.equal(p.acos,null);
});
test('广告使用广告订单而非全店订单，不能将缺字段或极小样本当成预警',()=>{
  const ad={order_quantity:30,ad_orders:0,clicks:25,ad_spend:40};
  assert.ok(matches(product(ad),'广告'));
  assert.ok(!matches(product({...ad,ads_missing:true}),'广告'));
  assert.ok(!matches(product({...ad,ad_spend:1}),'广告'));
  assert.ok(!matches(product({rating:2,review_count:1}),'评分'));
  assert.ok(!matches(product({sales_quantity:7,stock_missing:true}),'库存'));
  assert.ok(!matches(product({sales_quantity:5,sessions:0,sessions_status:'pending'}),'转化'));
});
const days=Array.from({length:12},(_,i)=>({date:'2026-12-'+String(i+1).padStart(2,'0'),sales_quantity:1,
  sessions_status:'reported',sessions:i<6?80:30,order_quantity:i<6?10:1,
  rating:i<6?4.6:4.3,ad_spend:i<6?10:20,ad_sales:10,ad_orders:i<6?4:1,clicks:10,impressions:1000}));
test('连续日数据按对等窗口监控，缺日、缺广告列和流量待核分开处理',()=>{
  const data={rating:4.3,review_count:22,processDays:days};
  const p=product(data);
  assert.equal(p.trend.a.sessions,480);
  assert.equal(p.trend.b.sessions,180);
  for(const k of ['流量','订单转化下降','广告转化下降','CPC 上涨','评分下滑'])assert.ok(matches(p,k),k);
  assert.equal(product({...data,processDays:days.filter((_,i)=>i!==8)}).trend,undefined);
  assert.equal(product({...data,traffic_conflict:true}).trend,undefined);
  const missing=product({...data,processDays:days.map(d=>({...d,clicks:undefined}))});
  assert.ok(!matches(missing,'广告转化下降')&&matches(missing,'订单转化下降'));
  const pending=product({...data,processDays:days.map(d=>({...d,sessions_status:'pending'}))});
  assert.ok(!matches(pending,'订单转化下降')&&matches(pending,'广告转化下降'));
});
test('两类排名分别判断，轻微变动不触发，反向排序不误报',()=>{
  const p=product({sales_quantity:10,bsr_rank:3000,rank_change:-1000,sub_rank:50,sub_rank_change:20});
  assert.ok(matches(p,'大类排名下滑'));
  assert.ok(!matches(p,'小类排名下滑'));
  assert.ok(!matches(product({sales_quantity:20,bsr_rank:3000,rank_change:-100}),'排名'));
});
test('日汇总按最后有效快照取评论数及星级，成本行不覆盖',()=>{
  const rows=aggregateRows([{...b,rating:4.1,review_count:103},{...a,rating:4.5,review_count:100},{...a,date:'2026-12-03',sessions_status:'cost_only',rating:0,review_count:0}],'month').rows;
  assert.equal(rows[0].review_count,103);
  assert.equal(rows[0].rating,4.1);
});
test('评分和广告日明细严格校验，不能更改区间财务或已报评论',()=>{
  assert.throws(()=>pack([{...a,rating:5.2}]));
  assert.throws(()=>pack([{...a,clicks:-1}]));
  assert.throws(()=>pack([{...a,ad_sales:'45'}]));
  const [r]=enrichTraffic([{...monthly,rating:4.2,review_count:13,ad_spend:34}],pack([a,{...b,rating:4.1,review_count:600,ad_spend:200}]),'month','2026-12-02');
  assert.deepEqual([r.rating,r.review_count,r.ad_spend,r.processDays.length],[4.2,13,34,2]);
});
