import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../utils.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const utils = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const emptyFilters = {
  startDate: '',
  endDate: '',
  countries: [],
  shops: [],
  brands: [],
  managers: [],
  subCategories: [],
  parentAsins: [],
  childAsins: [],
  productNames: [],
  query: '',
  queryField: 'asin',
  queryFuzzy: true,
};

const target = (month, sales) => ({
  month,
  country: '美国',
  brand: 'B',
  manager: 'M',
  shop_name: 'S',
  sub_category: '',
  parent_asin: '',
  child_asin: '',
  product_name: '',
  sales_quantity_target: 0,
  sales_amount_target: sales,
  gross_profit_target: 0,
  ad_spend_target: 0,
});

test('periodKeyOf buckets a date by the selected granularity', () => {
  assert.equal(utils.periodKeyOf('2026-10-23', 'day'), '2026-10-23');
  assert.equal(utils.periodKeyOf('2026-10-23', 'week'), '2026-W43');
  assert.equal(utils.periodKeyOf('2026-10-23', 'month'), '2026-10');
  // 同一天在各粒度下必须落在同一个桶，日粒度不能被截断成月
  assert.equal(utils.periodKeyOf('2026-10-01', 'day'), '2026-10-01');
  assert.equal(utils.periodKeyOf('2026-10-31', 'day'), '2026-10-31');
});

test('period labels describe the unit used by the dashboard', () => {
  assert.equal(utils.periodUnitLabel('day'), '天');
  assert.equal(utils.periodUnitLabel('week'), '周');
  assert.equal(utils.periodUnitLabel('month'), '个月');
  assert.equal(utils.periodModeName('day'), '日度');
  assert.equal(utils.periodModeShort('week'), '周');
  assert.equal(utils.periodCompareLabel('day', 'mom'), '日环');
  assert.equal(utils.periodCompareLabel('day', 'yoy'), '日同');
  assert.equal(utils.periodCompareLabel('month', 'mom'), '环');
});

test('a single day gets its share of the monthly target', () => {
  // 2026-10 有 31 天，月目标 310 → 单日目标 10
  const oneDay = utils.getDailyAllocatedTarget([target('2026-10', 310)], new Date(2026, 9, 23), new Date(2026, 9, 23), emptyFilters);
  assert.equal(oneDay.sales_amount, 10);
});

test('a day range spanning two months prorates each month separately', () => {
  // 10-31 一天（10 月 31 天，310/31 = 10）+ 11-01（11 月 30 天，300/30 = 10）
  const rows = utils.getDailyAllocatedTarget(
    [target('2026-10', 310), target('2026-11', 300)],
    new Date(2026, 9, 31),
    new Date(2026, 10, 1),
    emptyFilters,
  );
  assert.equal(rows.sales_amount, 20);
});

test('a month range still returns the whole monthly target', () => {
  const targets = [target('2026-10', 310)];
  const month = utils.getTargetForSelection(targets, new Date(2026, 9, 1), new Date(2026, 9, 31), emptyFilters, 1);
  assert.equal(month.sales_amount, 310);
});

test('daily target grouping gives each date its own share', () => {  const targets = [target('2026-10', 310)];
  const byDate = utils.groupAllocatedTargetsByDimension(
    targets,
    ['year_month'],
    new Date(2026, 9, 22),
    new Date(2026, 9, 23),
    'day',
  );
  assert.equal(byDate.get('2026-10-22').sales_amount, 10);
  assert.equal(byDate.get('2026-10-23').sales_amount, 10);
  // 键必须与业绩行的聚合键一致，否则明细里目标列会消失
  assert.equal(utils.periodKeyOf('2026-10-23', 'day'), '2026-10-23');
});

test('daily target grouping without a date dimension sums the whole range', () => {
  const targets = [target('2026-10', 310)];
  const total = utils.groupAllocatedTargetsByDimension(
    targets,
    ['country'],
    new Date(2026, 9, 22),
    new Date(2026, 9, 23),
    'day',
  );
  assert.equal(total.get('美国').sales_amount, 20);
});

test('weekly target grouping still allocates by natural week', () => {
  const targets = [target('2026-10', 310)];
  const byWeek = utils.groupAllocatedTargetsByDimension(
    targets,
    ['year_month'],
    new Date(2026, 9, 19),
    new Date(2026, 9, 25),
    'week',
  );
  // 2026-10-19 起的自然周跨 7 天，每天 10
  const week = byWeek.get(utils.periodKeyOf('2026-10-19', 'week'));
  assert.equal(week.sales_amount, 70);
});

test('日度目标 = 月目标 ÷ 当月天数（销量/销售额/毛利/广告同一套口径）', () => {
  const monthly = { '2026-10': { sales_quantity: 310, sales_amount: 3100, gross_profit: 620, ad_spend: 155 } };
  // 10 月有 31 天：每项都是月目标的 1/31
  assert.equal(utils.allocateDailyTargetsFromMonths('2026-10-01', monthly).sales_amount, 100);
  assert.equal(utils.allocateDailyTargetsFromMonths('2026-10-23', monthly).sales_amount, 100);
  assert.equal(utils.allocateDailyTargetsFromMonths('2026-10-23', monthly).sales_quantity, 10);
  assert.equal(utils.allocateDailyTargetsFromMonths('2026-10-23', monthly).gross_profit, 20);
  assert.equal(utils.allocateDailyTargetsFromMonths('2026-10-23', monthly).ad_spend, 5);

  // 趋势图用的旧字段名也要能拿到同样的数
  const legacy = { '2026-10': { sq: 310, sa: 3100, gp: 620, ad: 155 } };
  const day = utils.allocateDailyTargetsLegacy('2026-10-23', legacy);
  assert.deepEqual(day, { sq: 10, sa: 100, gp: 20, ad: 5 });

  // 11 月只有 30 天，同样月目标下日目标更大
  const november = { '2026-11': { sales_quantity: 0, sales_amount: 3000, gross_profit: 0, ad_spend: 0 } };
  assert.equal(utils.allocateDailyTargetsFromMonths('2026-11-05', november).sales_amount, 100);
});

test('毛利修正：勾选后只把 FBA 国际运费的绝对值加回毛利', () => {
  const rows = [
    { date: '2026-10-01', gross_profit: 100, sales_amount: 1000, fba_international_fee: -20 },
    { date: '2026-10-01', gross_profit: 50, sales_amount: 500 },
  ];
  // 不勾选：原样返回，毛利不变
  const off = utils.applyFbaFeeCorrection(rows, false);
  assert.equal(off[0].gross_profit, 100);
  // 勾选：加回绝对值（-20 → +20），没有运费的行走原值
  const on = utils.applyFbaFeeCorrection(rows, true);
  assert.equal(on[0].gross_profit, 120);
  assert.equal(on[1].gross_profit, 50);
  // 聚合与毛利率跟着修正后的毛利走
  const agg = utils.aggregateData(on);
  assert.equal(agg.gross_profit, 170);
  assert.equal(agg.gross_margin, 170 / 1500);
  // 不修改原始行，避免切换开关时数据被反复加回去
  assert.equal(rows[0].gross_profit, 100);
});

test('跨日评论和库存按店铺站点各取最后快照，独立于行顺序',()=>{
  const a={date:'2026-12-01',country:'美国',child_asin:'A',shop_name:'店铺',rating:4.5,review_count:100,fba_sellable_qty:10};
  const b={...a,date:'2026-12-02',rating:4,review_count:110,fba_sellable_qty:4};
  const t=utils.aggregateData([b,a,{...a,country:'加拿大',review_count:10}]);
  assert.equal(t.review_count,120);
  assert.equal(t.average_rating,485/120);
  assert.equal(t.fba_sellable_qty,14);
});

test('目标分摊与展示都取整', () => {
  const monthly = { '2026-10': { sales_quantity: 1000, sales_amount: 1000, gross_profit: 0, ad_spend: 0 } };
  const day = utils.allocateDailyTargetsFromMonths('2026-10-05', monthly);
  // 1000 ÷ 31 = 32.2580645… → 取整为 32
  assert.equal(day.sales_quantity, 32);
  assert.equal(day.sales_amount, 32);
  assert.equal(utils.formatNumber(32.258064516), '32');
  assert.equal(utils.formatNumber(10), '10');
});

test('没有上传图片表时，按 ASIN 兜底亚马逊图床', () => {
  // 合法 ASIN → 直接拼出主图
  assert.equal(utils.amazonImageUrl('B08N5WRWNW'), 'https://m.media-amazon.com/images/P/B08N5WRWNW.01._SL160_.jpg');
  // 非 10 位字母数字 → 不生成，避免请求垃圾地址
  assert.equal(utils.amazonImageUrl('B0SAMPLE'), null);
  assert.equal(utils.amazonImageUrl(''), null);
  // lookup 为空时走兜底；有上传数据时上传优先
  assert.equal(
    utils.resolveProductImage(null, { asin: 'B07FZ8S74R' }),
    'https://m.media-amazon.com/images/P/B07FZ8S74R.01._SL160_.jpg',
  );
  const lookup = { bySku: new Map([['b07fz8s74r', 'https://my-cdn/x.jpg']]), byProductName: new Map() };
  assert.equal(utils.resolveProductImage(lookup, { asin: 'B07FZ8S74R' }), 'https://my-cdn/x.jpg');
});

test('selected interval and elapsed target use the same cross-month allocation', () => {
  const { current } = utils.calculatePeriodDates('2026-11-29', '2026-12-02');
  const monthly = [target('2026-11', 3000), target('2026-12', 6200)];
  const { ratio, through } = utils.getPeriodProgress(current.start, current.end, '2026-11-30');
  assert.equal(ratio, 0.5);
  const interval = utils.getDailyAllocatedTarget(monthly, current.start, current.end, emptyFilters, false);
  const elapsed = utils.getDailyAllocatedTarget(monthly, current.start, through, emptyFilters, false);
  assert.equal(interval.sales_amount, 600);
  assert.equal(elapsed.sales_amount, 200);
  assert.equal(utils.getAchievementRatio(150, interval.sales_amount), 0.25);
  assert.equal(utils.getAchievementRatio(150, elapsed.sales_amount), 0.75);
  for (const mode of ['day', 'week', 'month']) {
    const groups = utils.groupAllocatedTargetsByDimension(monthly, ['year_month'], current.start, current.end, mode, false);
    assert.equal([...groups.values()].reduce((sum, item) => sum + item.sales_amount, 0), 600);
  }
});

test('interval progress distinguishes future, unknown and leap-year dates', () => {
  const { current } = utils.calculatePeriodDates('2024-02-01', '2024-02-29');
  assert.equal(utils.getPeriodProgress(current.start, current.end, '2024-02-15').ratio, 15 / 29);
  assert.deepEqual(utils.getPeriodProgress(current.start, current.end, '2024-01-31'), { ratio: 0, through: null });
  assert.deepEqual(utils.getPeriodProgress(current.start, current.end, '2026-02-29'), { ratio: null, through: null });
  assert.equal(utils.getAchievementRatio(150, 0), null);
});

test('whole-month actuals do not stand in for an earlier partial month', () => {
  const row = { date: '2026-11-01', granularity: 'month' };
  const full = utils.calculatePeriodDates('2026-11-01', '2026-11-30').current;
  const partial = utils.calculatePeriodDates('2026-11-01', '2026-11-15').current;
  assert.equal(utils.rowWithinPeriod(row, full, '2026-11-30', 'day'), true);
  assert.equal(utils.rowWithinPeriod(row, partial, '2026-11-30', 'day'), false);
  assert.equal(utils.rowWithinPeriod(row, partial, '2026-11-15', 'day'), true);
});

test('coverage checks detect missing dates while accepting bounded monthly snapshots', () => {
  const { current } = utils.calculatePeriodDates('2026-11-01', '2026-11-03');
  const rows = [{ date: '2026-11-01' }, { date: '2026-11-03' }];
  assert.equal(utils.hasPeriodCoverage(rows, current.start, current.end, '2026-11-03', 'day'), false);
  assert.equal(utils.hasPeriodCoverage([...rows, { date: '2026-11-02' }], current.start, current.end, '2026-11-03', 'day'), true);
  assert.equal(utils.hasPeriodCoverage([{ date: '2026-11-01', granularity: 'month' }], current.start, current.end, '2026-11-03', 'day'), true);
  assert.equal(utils.hasPeriodCoverage([{ date: '2026-11-01', granularity: 'month' }], current.start, current.end, '2026-11-30', 'day'), false);
});

test('a parent with no uploaded photos can look up its child ASIN', () => {
  const imageLookup = utils.buildProductImageLookup([], [
    { parent_asin: 'B000000001', child_asin: 'B000000002', sales_quantity: 1 },
    { parent_asin: 'B000000001', child_asin: 'B000000003', sales_quantity: 5 },
  ]);
  assert.equal(imageLookup.parentChild.get('b000000001'), 'B000000003');
  const summed = utils.buildProductImageLookup([], [
    { parent_asin: 'B000000001', child_asin: 'B000000002', sales_quantity: 4 },
    { parent_asin: 'B000000001', child_asin: 'B000000002', sales_quantity: 4 },
    { parent_asin: 'B000000001', child_asin: 'B000000003', sales_quantity: 5 },
  ]);
  assert.equal(summed.parentChild.get('b000000001'), 'B000000002');
});

test('未结月等天对比、短月与日均基期独立处理，不用整月冒充同期',()=>{
  const p=utils.calculatePeriodDates('2026-12-01','2026-12-31');
  const through=new Date(2026,11,12);
  assert.equal(utils.formatDate(utils.alignedRange(p.current,p.last,through).end),'2026-11-12');
  assert.equal(utils.formatDate(utils.alignedRange(p.current,p.year,through).end),'2025-12-12');
  assert.equal(utils.alignedRange(p.current,p.last,p.current.end),p.last);
  const q=utils.calculatePeriodDates('2026-03-01','2026-03-31');
  assert.equal(utils.alignedRange(q.current,q.last,new Date(2026,2,30)),null);
  assert.equal(utils.compareAmount(120,300,12,30),0);
  assert.equal(utils.compareAmount(-40,-80),0.5);
  assert.equal(utils.compareAmount(10,0),null);
  assert.equal(utils.compareAmount(10,null),null);
});
test('不同店铺同一子 ASIN 保留各自品牌、站点，不能覆盖原库存归属',()=>{
  const sales=['A','B'].map((s,i)=>({child_asin:'CHILD',parent_asin:'P',date:'2026-12-01',brand:s,manager:'M'+s,shop_name:s,country:i?'德国':'美国',sub_category:'家居'}));
  const rows=utils.assignInventory(['A','B','C','B'].map((shop_name,i)=>({shop_name,asin:'CHILD',brand:i===3?'原表':'Unknown'})),sales);
  assert.deepEqual(rows.map(r=>r.brand),['A','B','未归属','原表']);
  assert.equal(rows[1].country,'德国');
  assert.equal(rows[0].category_2,'家居');
  assert.equal(utils.filterInventoryData(rows,{...emptyFilters,brands:['B']}).length,1);
});

test('欧洲大陆站点库存按德国仓去重，英国仓单独相加',()=>{
 const row=(shop_name,country,qty)=>({shop_name,country,asin:'X',msku:'M',fnsku:'F',sku:'M',fba_total_qty:qty,fba_sellable_qty:qty,fba_total_cost:qty*10});
 const merged=utils.collapseEuSharedInventory([
  row('OG-EU-DE','德国',10),row('OG-EU-FR','法国',10),row('OG-EU-IT','意大利',10),
  row('OG-EU-UK','英国',4),row('OG-NA-US','美国',7)
 ]);
 assert.equal(merged.length,3);
 assert.equal(merged.reduce((sum,item)=>sum+item.fba_total_qty,0),21);
 const eu=merged.find(item=>item.shop_name.includes('OG-EU-DE'));
 assert.ok(eu.shop_name.includes('OG-EU-FR')&&eu.shop_name.includes('OG-EU-IT'));
 assert.equal(utils.filterInventoryData(merged,{...emptyFilters,countries:['法国']}).some(item=>item.fba_total_qty===10),true);
 const sales=utils.applyStockSnapshot([
  {shop_name:'OG-EU-DE',child_asin:'X',fba_sellable_qty:1},
  {shop_name:'OG-EU-FR',child_asin:'X',fba_sellable_qty:1},
  {shop_name:'OG-EU-UK',child_asin:'X',fba_sellable_qty:1}
 ],merged);
 assert.deepEqual(sales.map(item=>item.fba_sellable_qty),[10,10,4]);
 assert.ok(sales[0].stockPools?.length&&sales[1].stockPools?.length);
});
test('欧洲共享仓不漏站点，跨站合计不重复，多 MSKU 加总，缺快照保留原值',()=>{
 const rows=['DE','FR','US'].map(shop_name=>({shop_name,country:shop_name,child_asin:'X',date:'2026-12-01',fba_sellable_qty:7,brand:'brand'}));
 const stock=utils.assignInventory([{shop_name:'FR,DE',asin:'X',fba_sellable_qty:50},{shop_name:'FR',asin:'X',fba_sellable_qty:5}],rows);
 const sales=utils.applyStockSnapshot(rows,stock);
 assert.deepEqual(sales.map(r=>r.fba_sellable_qty),[50,55,7]);
 assert.equal(utils.aggregateData(sales).fba_sellable_qty,62);
 assert.equal(utils.filterInventoryData(stock,{...emptyFilters,countries:['DE']}).length,1);
 assert.equal(stock[0].brand,'brand');
});
