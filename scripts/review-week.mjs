import {loadReview} from './review-sample.mjs';
import path from 'node:path';
import fs from 'node:fs';
import z from 'node:zlib';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import assert from 'node:assert/strict';
const {scope,stock,cockpit,assignment,audit,traffic,desk,detail,contribution:c,workbench:w,signals:s,utils:u}=await loadReview();
// Frozen local acceptance set. Only the script is tracked, never the source or review rows.
const root=process.argv.slice(2).find(arg=>!arg.startsWith('--'))||process.cwd();
const table=k=>JSON.parse(z.gunzipSync(fs.readFileSync(path.join(root,'.tmp-telos',k+'.gz'))));
const index=traffic.trafficIndex(JSON.parse(fs.readFileSync(path.join(root,'reports/TELOS-领星MCP过程数据-20261201-12.json'))));
const targets=table('targets').filter(r=>r.month==='2026-12');
const weekly=traffic.enrichTraffic(table('weekly'),index,'week','2026-12-12');
const now=weekly.filter(r=>r.date==='2026-12-06'),prev=weekly.filter(r=>r.date==='2026-11-29');
const start='2026-12-06',end='2026-12-12';
const data={grain:'week',current:u.aggregateData(now),currentRows:now,comparable:prev,yearRows:[],through:new Date(2026,11,12),dayCount:7,hasCoverage:true,
comparison:[{label:'环比',period:{start:new Date(2026,10,29),end:new Date(2026,11,5)},rows:prev,base:u.aggregateData(prev)},{label:'同比',period:{start:new Date(2025,11,7),end:new Date(2025,11,13)},rows:[],base:null}]};
const products=s.queue(w.productList(now,prev),7,end);
const mapping=assignment.currentAssignments(now);
const reattributed=prev.map(mapping.apply);
const counts=mapping.audit(reattributed);
assert.deepEqual(reattributed.map(mapping.original),prev);
const reclassified={...data,comparison:[{...data.comparison[0],rows:reattributed},data.comparison[1]]};
for(const by of ['manager','parent_asin']){
  const projected=c.breakdown(reclassified,targets,by,'gross_profit',start,end);
  const base=projected.reduce((v,g)=>v+(g.base??0),0);
  assert.equal(Math.round(base*100),Math.round(data.comparison[0].base.gross_profit*100));
  for(const g of projected.filter(g=>g.prior)){
    const parts=c.groupProfitDrivers(g,false);
    const sum=(parts.volume??0)+(parts.unit??0)+parts.costOnly+parts.unallocated+parts.balance;
    assert.equal(Math.round(sum*100),Math.round(g.prior.delta*100));
  }
}
console.log('comparative assignment',counts);
const workbook = await audit.analysisWorkbook({data,targets,start,end,field:'gross_profit',by:'parent_asin',
  version:'本地 · USD · 领星原始毛利',scope:'完整业务周 · 按当时归属 · 仅周报库存，未叠加独立库存、退货及评论样本',selection:products,sources:{}});
const bytes=await workbook.xlsx.writeBuffer();
const excel = (await import('exceljs')).default;
const readBack=await new excel.Workbook().xlsx.load(bytes);
const exported=readBack.getWorksheet('子体明细');
assert.equal(exported.rowCount,products.length+1);
for(const sheetName of ['父体汇总','子体明细']){
  const sheet=readBack.getWorksheet(sheetName);
  const column=sheet.getRow(1).values.indexOf('毛利额');
  const values=sheet.getColumn(column).values.slice(2);
  assert.equal(Math.round(values.reduce((v,n)=>v+(n??0),0)*100),Math.round(data.current.gross_profit*100));
}
for (const [i,p] of products.entries()){
  const r=exported.getRow(i+2);
  assert.equal(r.getCell(2).value,p.row.child_asin);
  assert.equal(r.getCell(4).value,p.row.shop_name);
  if(!p.now.rows)assert.equal(r.getCell(7).value,null);
}
console.log('Excel round-trip matched',products.length,'products');
// Independently verify the two proposed US pilot cases in both worksheets and diagnostics.
const parentSheet=readBack.getWorksheet('父体汇总');
const cell=(sheet,r,name)=>r.getCell(sheet.getRow(1).values.indexOf(name)).value;
const cents=v=>Math.round(v*100);
const sampleRef=JSON.parse(fs.readFileSync(path.join(root,'reports/TELOS-验收基准-20261217.json'),'utf8'));
for(const [parentId,childId,profit,volume,unit,fee,feeAmount] of sampleRef.parents){
  const parentRow=parentSheet.getRows(2,parentSheet.rowCount-1).find(r=>r.getCell(1).value===parentId);
  assert.match(parentRow.getCell(parentSheet.getRow(1).values.indexOf('销量影响')).numFmt,/0[.]00/);
  for(const [column,expected] of [['环比增减',profit],['销量影响',volume],['单件毛利影响',unit]])
    assert.equal(cents(cell(parentSheet,parentRow,column)),expected);
  const p=products.find(p=>p.row.parent_asin===parentId&&p.row.country==='美国'&&p.row.child_asin===childId);
  const driver=c.profitDrivers(p.currentRows,p.previousRows);
  assert.equal(cents(driver.bridge.pieces.find(item=>item.name===fee).amount),feeAmount);
  const evidence=renderToStaticMarkup(React.createElement(detail.default,{p,initialTab:'毛利',start,end,source:'本地'}));
  assert.ok(evidence.includes(fee)&&evidence.includes(Math.abs(feeAmount/100).toLocaleString('en-US',{minimumFractionDigits:2})));
  console.log('verified weekly case',parentId,childId,fee,feeAmount/100);
}
for(const lens of Object.keys(cockpit.lenses)){
  const {groups,total}=cockpit.cockpit(data,targets,start,end,lens);
  for(const field of ['gross_profit','sales_amount','sales_quantity']){
    assert.equal(cents(total.stats[field].actual),cents(data.current[field]));
    assert.equal(cents(groups.reduce((sum,g)=>sum+(g.stats[field].actual??0),0)),cents(data.current[field]));
  }
  for(const g of groups){
    const {sales_amount,gross_profit,gross_margin,ad_share}=g.stats;
    if(sales_amount.actual>0){
      assert.equal(gross_margin.actual,gross_profit.actual/sales_amount.actual);
      assert.equal(ad_share.actual,g.current.reduce((v,r)=>v+r.ad_spend,0)/sales_amount.actual);
    }
  }
}
const base=scope.resetScope({startDate:start,endDate:end});
const scopedStock=u.assignInventory(table('inventory'),now);
assert.equal(stock.inventoryScope(scopedStock,now,base).length,scopedStock.length);
const weeklyStock=u.applyStockSnapshot(now,scopedStock);
const health=stock.stockHealth(weeklyStock,7);
assert.equal(health.qty,u.aggregateData(weeklyStock).fba_sellable_qty);
let drillChecks=0;
for(const lens of Object.keys(cockpit.lenses)){
  const {groups}=cockpit.cockpit(data,targets,start,end,lens);
  for(const g of groups.filter(g=>g.current.length)){
    const f=scope.descend(base,lens,g.parts).after;
    const match=scope.scopeMatcher(f);
    assert.deepEqual(now.filter(match),g.current);
    assert.deepEqual(prev.filter(match),g.bases[0]);
    assert.deepEqual(targets.filter(match),g.targets);
    if(lens==='siteParent'){
      const current=weeklyStock.filter(match);
      const inventory=stock.inventoryScope(scopedStock,current,f);
      const fromScoped=stock.stockHealth(u.applyStockSnapshot(g.current,inventory),7);
      assert.equal(fromScoped.qty,stock.stockHealth(current,7).qty);
    }
    drillChecks++;
  }
}
console.log('Grouped sales, prior, targets and inventory verified',drillChecks,'groups,',scopedStock.length,'stock rows');
const times=[];
const corrected=u.applyFbaFeeCorrection(now,true);
console.log('raw and corrected',data.current.gross_profit,u.aggregateData(corrected).gross_profit);
for(let i=0;i<12;i++){
  const before=performance.now();
  const html=renderToStaticMarkup(React.createElement(desk.default,{view:'manage',data,targets,historySource:{weekly},filters:{startDate:start,endDate:end,countries:[],shops:[],brands:[],managers:[],subCategories:[],parentAsins:[],childAsins:[],productNames:[]},actions:[],issues:[],source:'本地'}));
  times.push(Math.round(performance.now()-before));
  assert.ok(!html.includes('NaN')&&!html.includes('Infinity')&&html.includes('库存仪表盘')&&html.includes('达成率')&&html.includes('销售额趋势')&&html.includes('role="slider"')&&html.includes('原表暂算'));
}
const by=k=>c.breakdown(data,targets,k,'gross_profit',start,end);
const amount=g=>g.reduce((v,r)=>v+(r.actual||0),0);
const left=by('parent_asin'),right=by('child_asin');
const net=data.current.gross_profit-data.comparison[0].base.gross_profit;
const totals=c.reconcile(left,net);
const ranked=left.filter(g=>g.prior).sort((a,b)=>a.prior.delta-b.prior.delta);
const parent=ranked[0];
const children=c.breakdown(data,targets,'child_asin','gross_profit',start,end,{by:'parent_asin',id:parent.id});
const worst=children.filter(g=>g.prior).sort((a,b)=>a.prior.delta-b.prior.delta)[0];
const bridge=c.profitDrivers(worst.current,worst.previous);
console.log({net,totals,worstParent:parent.name,drop:parent.prior.delta,offset:ranked.at(-1).name,growth:ranked.at(-1).prior.delta,
  child:worst.name,childDelta:worst.prior.delta,volume:bridge?.bridge?.volume,unit:bridge?.bridge?.unit});
const monthly=table('monthly').filter(r=>r.child_asin===sampleRef.child&&r.date==='2026-12-01'&&r.country==='美国');
const example=s.queue(w.productList(traffic.enrichTraffic(monthly,index,'month',end),[]),12,end)[0];
assert.ok(example.signals.some(signal=>signal.title==='订单减少待查'));
const html=renderToStaticMarkup(React.createElement(detail.default,{p:example,initialTab:'流量',start:'2026-12-01',end,source:'本地'}));
for(const v of ['-57','-21.88','-35.12'])assert.ok(html.includes(v));
console.log('monthly product and daily evidence matched',example.now.units);

const groups=Map.groupBy(now,r=>c.identity(r,'parent_asin'));
let errors=0;
for(const g of left){
  const children=Map.groupBy(groups.get(g.id)||[],r=>c.identity(r,'child_asin'));
  const total=[...children.values()].reduce((v,rows)=>v+c.sumRows(rows,'gross_profit'),0);
  if(Math.round(total*100)!==Math.round((g.actual||0)*100))errors++;
}
const selected=products.filter(p=>p.priority<=2).slice(0,20);
const omitted=products.filter(p=>p.priority>2&&p.delta<0).sort((a,b)=>a.delta-b.delta).slice(0,10);
const sample=[...selected,...omitted].map((p,i)=>[i<selected.length?'优先队列':'未预警降额',p.row.manager,p.row.country,p.row.shop_name,p.row.parent_asin,p.row.child_asin,p.row.sub_category,p.row.product_name,p.prev.rows?p.prev.profit:'',p.now.profit,p.delta,p.now.units,p.now.spend,p.eligibility,p.signals.map(x=>x.title).join(' / '),p.signals[0]?.next||'核实是否符合预期','待人工复核','','']);
const lines=[['抽查来源','负责人','站点','店铺','父体','子体','品类','品名','上周毛利 USD','本周毛利 USD','环比变动 USD','销量','广告费 USD','转化样本','触发项','建议核对','结论','复核人','备注'],...sample];
const csv=lines.map(r=>r.map(v=>typeof v==='number'?Number(v.toFixed(2)):'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"').join(',')).join('\r\n');
assert.equal(errors,0);
assert.equal(sample.length,30);
assert.equal(new Set([...selected,...omitted].map(p=>p.key)).size,30);
for(const total of [amount(left),amount(right)])assert.equal(Math.round(total*100),Math.round(data.current.gross_profit*100));
const output=path.join(root,'reports','TELOS-真实周样本复核-20261206至12.csv');
if(!fs.existsSync(output))fs.writeFileSync(output,'\ufeff'+csv,{flag:'wx'});
else if(fs.readFileSync(output,'utf8')!=='\ufeff'+csv)console.warn('复核表已有修改，保留现有文件');
console.log('Node SSR p75 ms',times.slice().sort((a,b)=>a-b)[Math.ceil(times.length*.75)-1]);
console.log({times,products:products.length,rows:[now.length,prev.length],sample:sample.length,parents:groups.size,errors,sourceGP:data.current.gross_profit,parentsGP:amount(left),childGP:amount(right),unmatched:products.filter(p=>!p.now.rows).length,plan:c.targetValue(targets,'gross_profit',start,end,true),conflicts:c.planConflicts(targets,'gross_profit',start,end).length});

if(process.argv.includes('--save-export')){
  const file=path.join(root,'reports','TELOS-周经营父子体分解-20261206至12.xlsx');
  fs.writeFileSync(file,bytes,{flag:'wx'});
  console.log('已保存经复核的分表',file);
}
