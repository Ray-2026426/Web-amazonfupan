import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../utils/asin360.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const {
  DEFAULT_ASIN360_FIELDS, asin360Parents, asin360Value, asin360Weekday, buildAsin360Days,
  filterAsin360Parents, isAsin360Daily, pickAsin360Hit, readAsin360Columns, selectAsin360Rows,
} = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const row = (extra = {}) => ({
  id: extra.child_asin || 'B0CPL5MRXY',
  date: '2026-12-21',
  granularity: 'day',
  country: '美国',
  shop_name: 'AMZ-OG-Meo-NA鸣佑-US',
  sid: '4346',
  brand: 'Meo',
  manager: '李梦琳',
  sub_category: 'Ring Sizers',
  parent_asin: 'B0FPFKPHY7',
  child_asin: 'B0CPL5MRXY',
  product_name: '戒指条-黑-放大镜-美规数字-1pcs',
  sales_quantity: 405,
  order_quantity: 401,
  sales_amount: 1733.83,
  gross_profit: 274.01,
  fba_sellable_qty: 15414,
  sessions: 869,
  sessions_status: 'reported',
  page_views: 1088,
  first_mile_cost: 0,
  procurement_cost: 0,
  storage_fee: 0,
  fba_fee: 0,
  refund_cost: 43.62,
  platform_commission: 0,
  ad_spend: 109.24,
  ad_sales: 491.96,
  ad_orders: 102,
  impressions: 18391,
  clicks: 221,
  natural_orders: 299,
  natural_clicks: 648,
  rating: 4.6,
  review_count: 4864,
  sp_spend: 55.31, sp_sales: 213.36, sd_spend: 0, sd_sales: 0, sb_spend: 49.67, sb_sales: 270.2, sbv_spend: 4.26, sbv_sales: 8.4,
  ...extra,
});

test('默认列与领星 ASIN360 常用字段一致', () => {
  assert.deepEqual(DEFAULT_ASIN360_FIELDS, [
    'sales_quantity', 'sales_amount', 'avg_price', 'cvr', 'ad_cvr', 'natural_cvr',
    'cpc', 'ctr', 'acoas', 'ad_order_share',
  ]);
  assert.equal(asin360Weekday('2026-12-21'), '周一');
});

test('12月21日指标按领星 ASIN360 口径计算', () => {
  const { days, total } = buildAsin360Days([row()]);
  const day = days[0];
  assert.equal(asin360Value(day, 'avg_price').toFixed(2), '4.28');
  assert.equal((asin360Value(day, 'cvr') * 100).toFixed(2), '46.14');
  assert.equal((asin360Value(day, 'ad_cvr') * 100).toFixed(2), '46.15');
  assert.equal((asin360Value(day, 'natural_cvr') * 100).toFixed(2), '46.14');
  assert.equal(asin360Value(day, 'cpc').toFixed(2), '0.49');
  assert.equal((asin360Value(day, 'ctr') * 100).toFixed(2), '1.20');
  assert.equal((asin360Value(day, 'acoas') * 100).toFixed(2), '6.30');
  assert.equal((asin360Value(day, 'ad_order_share') * 100).toFixed(2), '25.44');
  assert.equal(asin360Value(total, 'cvr'), asin360Value(day, 'cvr'));
});

test('父体按天汇总子体，合计比率用合计分子分母重算', () => {
  const rows = [
    row({ child_asin: 'B0CPL5MRXY', sales_quantity: 300, order_quantity: 290, sales_amount: 1200, sessions: 600, ad_orders: 80, clicks: 160, impressions: 10000, ad_spend: 80, natural_orders: 210, natural_clicks: 440 }),
    row({ child_asin: 'B0DZT97DBS', sales_quantity: 105, order_quantity: 111, sales_amount: 533.83, sessions: 269, ad_orders: 22, clicks: 61, impressions: 8391, ad_spend: 29.24, natural_orders: 89, natural_clicks: 208 }),
    row({ date: '2026-12-20', child_asin: 'B0CPL5MRXY', sales_quantity: 100, order_quantity: 90, sales_amount: 400, sessions: 200, ad_orders: 20, clicks: 50, impressions: 4000, ad_spend: 20, natural_orders: 70, natural_clicks: 150 }),
  ];
  const parents = asin360Parents(rows);
  assert.equal(parents.length, 1);
  assert.equal(parents[0].parent, 'B0FPFKPHY7');
  assert.equal(parents[0].name, '戒指条-黑-放大镜-美规数字-1pcs');
  assert.equal(parents[0].children.length, 2);
  const parentRows = selectAsin360Rows(rows, parents[0]);
  const { days, total } = buildAsin360Days(parentRows);
  assert.deepEqual(days.map(day => day.date), ['2026-12-21', '2026-12-20']);
  assert.equal(days[0].sales_quantity, 405);
  assert.equal(days[0].order_quantity, 401);
  assert.equal((asin360Value(days[0], 'cvr') * 100).toFixed(2), '46.14');
  const avgDailyCvr = (asin360Value(days[0], 'cvr') + asin360Value(days[1], 'cvr')) / 2;
  assert.notEqual(asin360Value(total, 'cvr'), avgDailyCvr);
  assert.equal(asin360Value(total, 'cvr'), 491 / 1069);
  const childRows = selectAsin360Rows(rows, parents[0], 'B0DZT97DBS');
  assert.equal(buildAsin360Days(childRows).days[0].sales_quantity, 105);
});

test('流量待核时不计算 CVR，字段选择会丢掉无效项并在空选时回到默认', () => {
  const pending = buildAsin360Days([row({ sessions: 0, sessions_status: 'pending' })]).days[0];
  assert.equal(asin360Value(pending, 'cvr'), null);
  assert.equal(asin360Value(pending, 'sessions'), null);
  assert.equal(isAsin360Daily([row()], 'day'), true);
  assert.equal(isAsin360Daily([row({ granularity: 'month' })], 'month'), false);
  assert.deepEqual(readAsin360Columns('["cvr","nope"]'), ['cvr']);
  assert.deepEqual(readAsin360Columns('[]'), DEFAULT_ASIN360_FIELDS);
  assert.deepEqual(readAsin360Columns('bad'), DEFAULT_ASIN360_FIELDS);
});

test('搜索父体或子体都能定位到同一店铺商品', () => {
  const parents = asin360Parents([
    row(),
    row({ child_asin: 'B0DZT97DBS', product_name: '戒指条-粉' }),
    row({ shop_name: '另一店', sid: '1', parent_asin: 'B0OTHER0001', child_asin: 'B0OTHER0002' }),
  ]);
  assert.equal(filterAsin360Parents(parents, 'b0dz').length, 1);
  assert.equal(pickAsin360Hit(parents, 'B0FPFKPHY7').child, '');
  assert.equal(pickAsin360Hit(parents, 'B0DZT97DBS').child, 'B0DZT97DBS');
  assert.equal(pickAsin360Hit(parents, 'B0FPFKPHY7').parent.shop, 'AMZ-OG-Meo-NA鸣佑-US');
});
