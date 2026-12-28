import {reviewSales} from './review-sales.mjs';
import {fetchReportPages,readPatchDay,retryTransient,validateRunMode} from './report-pages.mjs';
import {orderIdentity,fetchByShop} from './sales-checks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FIELD_PATHS, extractProductLinks, hasMeaningfulCost, mergeOrderProfit, resolveField, storageAmount, toCostOnlyRow, toDataRow, validateSnapshot } from './mapper.mjs';
import { authorized, isValidDate, rangeParts, rowsForRange, splitRange } from '../../serverless/supabase.js';
import adminHandler from '../../api/admin.js';
import exportHandler from '../../api/export.js';
import targetsHandler from '../../api/targets.js';
import productImagesHandler from '../../api/product-images.js';
import dataHandler from '../../api/data.js';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function moduleUrl(file, transform = source => source) {
  const source = transform(await readFile(new URL('../../' + file, import.meta.url), 'utf8'));
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
}
const timingsUrl = await moduleUrl('utils/timings.ts');
const utilsUrl = await moduleUrl('utils.ts');
const { fetchCloudRows, fetchCloudInventory, fetchCloudTargets } = await import(await moduleUrl('cloudData.ts', source =>
  source.replace("'./utils/timings'", JSON.stringify(timingsUrl)).replace("'./utils'", JSON.stringify(utilsUrl)).replaceAll('import.meta.env.', '({}).')));

test('跨月明细从前端到接口逐段分页，保留完整月归档，不丢边界日', async t => {
  const token = 'read-only-test-token-long-enough';
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'only-test', DASHBOARD_READ_TOKEN: token };
  const before = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const key in env) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('/api/data?')) {
      const response = { setHeader() {}, status(code) { this.code = code; return this; },
        json(body) { return Response.json(body, { status: this.code }); } };
      return dataHandler({ url, method: 'GET', headers: { authorization: options.headers.Authorization } }, response);
    }
    const { pathname, searchParams: query } = new URL(url);
    const monthly = pathname.endsWith('/v_fact_month');
    const low = query.get(monthly ? 'period' : 'date').slice(4);
    const total = ({ '2026-10-15': 1343, '2026-11': 2001, '2026-12-01': 1050 })[low] || 0;
    const offset = Number(query.get('offset'));
    const count = Math.min(total - offset, Number(query.get('limit')));
    if (total) calls.push([low, offset]);
    const rows = Array.from({ length: count }, (_, i) => ({
      sid: 1, asin: String(offset + i), ...(monthly ? { period: low } : { date: low }),
    }));
    return Response.json(rows, { headers: { 'Content-Range': '*/' + total } });
  });
  let partial;
  const rows = await fetchCloudRows('2026-10-15', '2026-12-15', token, undefined, data => { partial = data; });
  assert.equal(partial.length, 4394);
  assert.equal(rows.filter(r => r.granularity === 'month').length, 2001);
  assert.deepEqual(calls, [['2026-10-15', 0], ['2026-10-15', 1000], ['2026-11', 0],
    ['2026-11', 1000], ['2026-11', 2000], ['2026-12-01', 0], ['2026-12-01', 1000]]);
});

test('业绩重页、短页或总数变化均拒绝展示，重试成功后只提示失败的对比期', async t => {
  let fault = 'duplicate', displayed = 0, warnings = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url, 'https://example.org').searchParams;
    if (q.get('from') !== '2026-12-15') return Response.json({}, { status: 503 });
    const offset = Number(q.get('offset'));
    const count = offset ? (fault === 'short' ? 0 : 1) : 1000;
    const rows = Array.from({ length: count }, (_, i) => ({ date: '2026-12-15', id: String(i + (fault === 'duplicate' ? 0 : offset)) }));
    return Response.json({ rows, parts: 1, total: offset && fault === 'changed' ? 1002 : 1001, granularity: 'day' });
  });
  const load = () => fetchCloudRows('2026-12-15', '2026-12-15', 'test', undefined,
    rows => { displayed = rows.length; }, undefined, () => warnings++);
  for (fault of ['duplicate', 'short', 'changed']) await assert.rejects(load(), /重复|缺失|更新中/);
  assert.equal(displayed, 0);
  fault = '';
  assert.equal((await load()).length, 1001);
  assert.equal(displayed, 1001);
  assert.equal(warnings, 1);
});

test('未结月可使用等长完整周对比，密码错误直接提示重新连接', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.headers.Authorization !== 'Bearer test') return Response.json({}, { status: 401 });
    const q = new URL(url, 'https://example.org').searchParams;
    calls.push([q.get('from'), q.get('to')]);
    const date = q.get('from');
    const granularity = date === '2026-11-01' ? 'week' : 'month';
    return Response.json({ parts: 1, total: 1, granularity, rows: [{ id: date, date, granularity }] });
  });
  const freshness = Promise.resolve({ latest_date: '2026-12-07', daily_first: '2026-11-01' });
  const rows = await fetchCloudRows('2026-12-01', '2026-12-31', 'test', undefined, undefined, freshness);
  assert.equal(rows.find(row => row.date === '2026-11-01').granularity, 'week');
  assert.ok(calls.some(([from, to]) => from === '2026-11-01' && to === '2026-11-07'));
  assert.equal(calls.length, 3);
  await assert.rejects(fetchCloudRows('2026-12-01', '2026-12-31', 'wrong'), /密码不正确/);
});

test('45,518 行库存按固定日期并发读取，按页排序，中途换快照则放弃', async t => {
  let changed = false, active = 0, peak = 0;
  const total = 45518, date = '2026-12-15';
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url, 'https://example.org').searchParams;
    const offset = Number(q.get('offset'));
    if (offset) assert.equal(q.get('date'), date);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    const rows = Array.from({ length: Math.min(total - offset, 1000) }, (_, i) => ({ sid: 1, msku: offset + i }));
    return Response.json({ date: changed && offset === 2000 ? '2026-12-16' : date, total, rows,
      nextOffset: offset + rows.length < total ? offset + rows.length : null });
  });
  const result = await fetchCloudInventory('test');
  assert.equal(peak, 4);
  assert.equal(result.rows.length, total);
  assert.ok(result.rows.every((row, index) => row.msku === index));
  changed = true;
  await assert.rejects(fetchCloudInventory('test'), /更新中/);
});

test('订单利润行能提取 MSKU ↔ ASIN 对照（图片表按 SKU 导出时靠它翻译）', () => {
  const links = extractProductLinks([
    { sids: [1], msku: 'CF-PCQ-Yellow-1pcs', price_list: [{ asin: 'B0AAA', local_name: 'Chopper' }] },
    { sids: [1], price_list: [{ asin: 'B0BBB', msku: 'SN-Bag' }] },
    { sids: [1], price_list: [{ asin: 'B0CCC' }] },
  ]);
  assert.equal(links.size, 2);
  assert.equal(links.get('CF-PCQ-Yellow-1pcs|B0AAA').asin, 'B0AAA');
  assert.equal(links.get('CF-PCQ-Yellow-1pcs|B0AAA').sid, '1');
  assert.equal(links.get('SN-Bag|B0BBB').local_name, null);
});

test('默认字段映射：品名取 price_list 里销量最大的 local_name，二级分类取第 2 段', () => {
  const row = toDataRow({
    date: '2026-10-18', shop: { id: 1, name: '店铺', country: '美国' },
    row: {
      asin: 'B001', item_name: 'Long Amazon listing title',
      price_list: [{ volume: 1, local_name: '小号' }, { volume: 5, local_name: '大号' }],
      categories: ['B-GJ工具\\A戒指尺\\戒指测量'], amount: 100,
    },
  });
  assert.equal(row.product_name, '大号');
  assert.equal(row.sub_category, 'A戒指尺');
  assert.equal(row.sales_amount, 100);
});

test('映射路径解析支持数组、下标、层级与按销量取最大', () => {
  const row = {
    asin: 'B001',
    brands: ['品牌A'],
    parent_asins: [{ parent_asin: 'B0PARENT' }],
    seller_store_countries: [{ seller_name: '美国店', country: '美国' }],
    price_list: [{ volume: 1, local_name: '小号' }, { volume: 9, local_name: '大号' }],
    categories: ['B-工具\\A分类\\细分'],
  };
  assert.equal(resolveField(row, 'brands[]'), '品牌A');
  assert.equal(resolveField(row, 'parent_asins[].parent_asin'), 'B0PARENT');
  assert.equal(resolveField(row, 'seller_store_countries[0].country'), '美国');
  assert.equal(resolveField(row, 'price_list[].local_name@max(volume)'), '大号');
  assert.equal(resolveField(row, 'categories[]@level(2)'), 'A分类');
  assert.equal(resolveField(row, 'not_exists[]'), '');
  assert.equal(Object.keys(DEFAULT_FIELD_PATHS).length, 42);
  assert.equal(DEFAULT_FIELD_PATHS.bsr_rank, 'pp.cate_rank');
  assert.equal(DEFAULT_FIELD_PATHS.sub_rank, 'pp.small_cate_rank[0].rank');
  assert.equal(DEFAULT_FIELD_PATHS.gross_profit, 'op.gross_profit');
  assert.equal(DEFAULT_FIELD_PATHS.sales_amount, 'pp.amount');
  assert.equal(DEFAULT_FIELD_PATHS.storage_fee, 'op.total_stock_fee');
});

test('数值字段也走映射：pp 取产品表现，op 取订单利润并取绝对值', () => {
  const row = { asin: 'B001', volume: 10, amount: '1,234.5', spend: -20, ad_sales_amount: -300 };
  const cost = { gross_profit: -50, logistics_costs: 12, purchase_costs: 8 };
  const data = toDataRow({ date: '2026-10-18', shop: { id: 1, name: '店' }, row, cost });
  assert.equal(data.sales_quantity, 10);
  assert.equal(data.sales_amount, 1234.5);
  assert.equal(data.ad_spend, 20);
  assert.equal(data.ad_sales, 300);
  assert.equal(data.gross_profit, -50);
  assert.equal(data.first_mile_cost, 12);
  assert.equal(data.procurement_cost, 8);
  // 把销售额改指向订单利润的字段，取值来源随之改变
  const swapped = toDataRow({
    date: '2026-10-18', shop: { id: 1, name: '店' }, row, cost,
    fieldMap: { sales_amount: 'op.purchase_costs' },
  });
  assert.equal(swapped.sales_amount, 8);
});

test('只有成本、当天无销量的 ASIN 会补成零销量行，且成本取绝对值', () => {
  const cost = {
    gross_profit: -12.5, refund_amount: 3, logistics_costs: -4,
    fulfillment_fee: 0, fba_storage_fee: 1.5, purchase_costs: 0, selling_fee: 0,
  };
  const row = toCostOnlyRow({
    shop: { id: 7, name: '店铺', country: '美国' }, asin: 'B000000007', cost, date: '2026-10-03',
    meta: { product_name: '品名A' },
  });
  assert.equal(row.sales_amount, 0);
  assert.equal(row.sales_quantity, 0);
  assert.equal(row.gross_profit, -12.5);
  assert.equal(row.refund_cost, 3);
  assert.equal(row.first_mile_cost, 4);
  assert.equal(row.storage_fee, 1.5);
  assert.equal(row.product_name, '品名A');
  assert.equal(row.id, '7|B000000007|2026-10-03');
});

test('全零成本的 ASIN 不补行；补行后日毛利合计与订单利润一致', () => {
  assert.equal(hasMeaningfulCost({ gross_profit: 0, refund_amount: 0, logistics_costs: 0, fulfillment_fee: 0, fba_storage_fee: 0, purchase_costs: 0, selling_fee: 0 }), false);
  assert.equal(hasMeaningfulCost({ gross_profit: 0.01 }), true);

  const opRows = [
    { sids: [1], price_list: [{ asin: 'A', local_name: '甲' }], gross_profit: 10 },
    { sids: [1], price_list: [{ asin: 'B', local_name: '乙' }], gross_profit: -4 },
  ];
  const costMap = mergeOrderProfit(opRows);
  const used = new Set(['1|A']); // A 当天有销量，B 只有成本
  let total = 0;
  for (const [key, cost] of costMap) {
    if (used.has(key)) {
      total += cost.gross_profit;
    } else {
      const asin = key.split('|')[1];
      total += toCostOnlyRow({ shop: { id: 1 }, asin, cost, date: '2026-10-03' }).gross_profit;
    }
  }
  assert.equal(total, 6);
});

test('仓储费用取领星仓储费合计，长期仓储不能漏掉', () => {
  assert.equal(storageAmount({ fba_storage_fee: -3.28, shared_long_term_storage_fee: -43.22, total_stock_fee: -46.50 }), -46.50);
  assert.equal(storageAmount({ fba_storage_fee: -3.28, shared_long_term_storage_fee: -43.22 }), -46.50);
  const costs = mergeOrderProfit([{
    sids: [1], price_list: [{ asin: 'A' }],
    fba_storage_fee: -3.28, shared_fba_storage_fee: 0, shared_long_term_storage_fee: -43.22, total_stock_fee: -46.50,
  }]);
  assert.equal(costs.get('1|A').total_stock_fee, 46.50);
  assert.equal(costs.get('1|A').fba_storage_fee, 46.50);
  const mapped = toDataRow({
    date: '2026-12-19', shop: { id: 1, name: '店' }, row: { asin: 'A', amount: 10 }, cost: costs.get('1|A'),
  });
  assert.equal(mapped.storage_fee, 46.50);
  const legacyMap = toDataRow({
    date: '2026-12-19', shop: { id: 1, name: '店' }, row: { asin: 'A', amount: 10 }, cost: costs.get('1|A'),
    fieldMap: { storage_fee: 'op.fba_storage_fee' },
  });
  assert.equal(legacyMap.storage_fee, 46.50);
  assert.equal(hasMeaningfulCost({ total_stock_fee: -1.2 }), true);
});

test('产品表现补上 SKU/MSKU，流量未回填时自然点击不保留负数', () => {
  const row = toDataRow({
    date: '2026-12-24', shop: { id: 4346, name: '店', country: '美国' },
    row: {
      asin: 'B0CPL5MRXY', volume: 238, amount: 999.6, sessions_total: 0, nature_click: -79, clicks: 79,
      price_list: [
        { volume: 0, local_sku: 'OLD', seller_sku: 'OLD-MSKU', local_name: '旧' },
        { volume: 238, local_sku: 'GJ-RingSizer-BeltF-US-BK-1pcs', seller_sku: 'Meo-us-ringsizer-1-lens', local_name: '戒指条' },
      ],
    },
  });
  assert.equal(row.sku, 'GJ-RingSizer-BeltF-US-BK-1pcs');
  assert.equal(row.msku, 'Meo-us-ringsizer-1-lens');
  assert.equal(row.natural_clicks, 0);
  assert.equal(row.sessions_status, 'pending');
});

test('FBA 国际运费单独归集，供看板「毛利修正」使用', () => {
  const costs = mergeOrderProfit([{
    sids: [1], price_list: [{ asin: 'A' }], gross_profit: 10, shared_fba_international_inbound_fee: -7.5,
  }]);
  assert.equal(costs.get('1|A').fba_international_inbound_fee, 7.5);
  const row = toDataRow({ date: '2026-10-01', shop: { id: 1, name: '店' }, row: { asin: 'A' }, cost: costs.get('1|A') });
  assert.equal(row.fba_international_fee, 7.5);
});

test('云端字段映射改变下一次同步的取值', () => {
  const fieldMap = new Map([
    ['product_name', 'item_name'],
    ['brand', 'brands[]'],
  ]);
  const data = toDataRow({
    date: '2026-10-18', shop: { id: 7, name: '店铺' },
    row: {
      asin: 'B007', item_name: '用 Amazon 标题当品名', brands: ['新品牌'],
      price_list: [{ volume: 1, local_name: '原来的品名' }], amount: 50,
    },
    fieldMap,
  });
  assert.equal(data.product_name, '用 Amazon 标题当品名');
  assert.equal(data.brand, '新品牌');
});

test('成本按 sid|asin 归并，不再依赖已下线的成本匹配规则', () => {
  const costs = mergeOrderProfit([{
    sids: [7], price_list: [{ local_sku: 'SKU-1', asin: 'B000000007' }], gross_profit: 23,
  }]);
  assert.equal(costs.get('7|B000000007').gross_profit, 23);
  const data = toDataRow({
    date: '2026-10-18', shop: { id: 7, name: '店铺' },
    row: { asin: 'B000000007', amount: 50 }, cost: costs.get('7|B000000007'),
  });
  assert.equal(data.gross_profit, 23);
});

test('failed shop queries reject a publishable snapshot', () => {
  const result = validateSnapshot({
    dailyRows: [{ shop_name: '店铺', sales_amount: 100, gross_profit: 20 }],
    rawPPRows: 1, shops: [{ id: 1 }], dates: ['2026-10-18'], currency: 'USD', failedShopCalls: 1,
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(','), /店铺查询失败/);
});

test('long ranges keep partial months at daily grain', () => {
  assert.deepEqual(splitRange('2026-01-15', '2026-03-20'), [
    { granularity: 'day', from: '2026-01-15', to: '2026-01-31' },
    { granularity: 'month', from: '2026-02-01', to: '2026-02-28' },
    { granularity: 'day', from: '2026-03-01', to: '2026-03-20' },
  ]);
  assert.equal(isValidDate('2026-02-30'), false);
});

test('recent months and weeks stay on daily rows until traffic catches up', () => {
  assert.deepEqual(rangeParts('2026-12-01', '2026-12-31', '2026-12-21'), [
    { granularity: 'day', from: '2026-12-01', to: '2026-12-31' },
  ]);
  assert.deepEqual(rangeParts('2026-11-01', '2026-11-30', '2026-12-21'), [
    { granularity: 'month', from: '2026-11-01', to: '2026-11-30' },
  ]);
  assert.deepEqual(rangeParts('2026-12-13', '2026-12-19', '2026-12-21'), [
    { granularity: 'day', from: '2026-12-13', to: '2026-12-19' },
  ]);
  assert.deepEqual(splitRange('2026-10-15', '2026-12-31', '2026-12-21').at(-1), {
    granularity: 'day', from: '2026-12-01', to: '2026-12-31',
  });
});

test('historical partial reads keep daily bounds and credentials server-side', async () => {
  const oldFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const oldToken = process.env.DASHBOARD_READ_TOKEN;
  const calls = [];
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test-only';
  process.env.DASHBOARD_READ_TOKEN = 'read-only-token-long-enough';
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return { ok: true, json: async () => [] };
  };
  try {
    assert.equal(authorized({ headers: { authorization: 'Bearer read-only-token-long-enough' } }), true);
    assert.equal(authorized({ headers: { authorization: 'Bearer wrong' } }), false);
    await rowsForRange('2026-10-01', '2026-10-18');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].url.searchParams.getAll('date'), ['gte.2026-10-01', 'lte.2026-10-18']);
    assert.equal(calls[0].options.headers.apikey, 'sb_secret_test-only');
    assert.equal(calls[0].options.headers.Authorization, undefined);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = oldKey;
    if (oldToken === undefined) delete process.env.DASHBOARD_READ_TOKEN; else process.env.DASHBOARD_READ_TOKEN = oldToken;
  }
});

test('admin API requires its own password and saves a field mapping server-side', async () => {
  const oldFetch = globalThis.fetch;
  const oldAdmin = process.env.DASHBOARD_ADMIN_TOKEN;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const calls = [];
  process.env.DASHBOARD_ADMIN_TOKEN = 'separate-admin-token-long-enough';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test-only';
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return { ok: true, status: 204, text: async () => '' };
  };
  const response = () => ({
    code: 200, body: null,
    setHeader() { return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  });
  try {
    const denied = response();
    await adminHandler({ method: 'POST', headers: { authorization: 'Bearer wrong' }, body: { action: 'settings' } }, denied);
    assert.equal(denied.code, 401);
    assert.equal(calls.length, 0);
    const allowed = response();
    await adminHandler({ method: 'POST', headers: { authorization: 'Bearer separate-admin-token-long-enough' }, body: { action: 'field_mapping', web_field: 'product_name', export_label: '品名', lingxing_field: 'item_name' } }, allowed);
    assert.equal(allowed.code, 200);
    assert.equal(calls[0].url.pathname, '/rest/v1/field_mappings');
    assert.equal(calls[0].options.headers.apikey, 'sb_secret_test-only');
    assert.equal(JSON.parse(calls[0].options.body).lingxing_field, 'item_name');
    const rejected = response();
    await adminHandler({ method: 'POST', headers: { authorization: 'Bearer separate-admin-token-long-enough' }, body: { action: 'field_mapping', web_field: 'not_a_field', export_label: 'x', lingxing_field: 'y' } }, rejected);
    assert.equal(rejected.code, 400);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of [['DASHBOARD_ADMIN_TOKEN', oldAdmin], ['SUPABASE_URL', oldUrl], ['SUPABASE_SECRET_KEY', oldKey]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('target upload remains staged until all rows are received and activation is requested', async () => {
  const oldFetch = globalThis.fetch;
  const oldAdmin = process.env.DASHBOARD_ADMIN_TOKEN;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const calls = [];
  process.env.DASHBOARD_ADMIN_TOKEN = 'separate-admin-token-long-enough';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test-only';
  globalThis.fetch = async (url, options = {}) => {
    const target = new URL(url);
    calls.push({ target, options });
    if (target.pathname.endsWith('/target_imports') && options.method !== 'POST') {
      const rows = target.searchParams.get('offset') === '0' ? [{ id: target.searchParams.get('id')?.slice(3), status: 'staging', expected_rows: 1 }] : [];
      return { ok: true, json: async () => rows };
    }
    return { ok: true, status: 204, text: async () => '' };
  };
  const response = () => ({ code: 200, body: null, setHeader() { return this; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  const auth = { authorization: 'Bearer separate-admin-token-long-enough' };
  try {
    const start = response();
    await adminHandler({ method: 'POST', headers: auth, body: { action: 'targets_start', source_filename: '目标.xlsx', expected_rows: 1 } }, start);
    assert.equal(start.code, 200);
    assert.match(start.body.import_id, /^[0-9a-f-]{36}$/);
    const batch = response();
    await adminHandler({ method: 'POST', headers: auth, body: { action: 'targets_batch', import_id: start.body.import_id, rows: [{ row_no: 0, payload: { month: '2026-10', shop_name: '店铺', sales_amount_target: 100 } }] } }, batch);
    assert.equal(batch.code, 200);
    assert.equal(calls.find(call => call.target.pathname.endsWith('/target_rows')).options.method, 'POST');
    const activate = response();
    await adminHandler({ method: 'POST', headers: auth, body: { action: 'targets_activate', import_id: start.body.import_id } }, activate);
    assert.equal(activate.code, 200);
    assert.equal(calls.at(-1).target.pathname, '/rest/v1/rpc/activate_target_import');
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of [['DASHBOARD_ADMIN_TOKEN', oldAdmin], ['SUPABASE_URL', oldUrl], ['SUPABASE_SECRET_KEY', oldKey]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('daily export and target reads require separate passwords and paginate by date', async () => {
  const oldFetch = globalThis.fetch;
  const oldAdmin = process.env.DASHBOARD_ADMIN_TOKEN;
  const oldRead = process.env.DASHBOARD_READ_TOKEN;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const calls = [];
  process.env.DASHBOARD_ADMIN_TOKEN = 'separate-admin-token-long-enough';
  process.env.DASHBOARD_READ_TOKEN = 'read-only-token-long-enough';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test-only';
  globalThis.fetch = async (url) => {
    const target = new URL(url);
    calls.push(target);
    if (target.pathname.endsWith('/target_imports')) return { ok: true, json: async () => target.searchParams.get('offset') === '0' ? [{ id: '00000000-0000-4000-8000-000000000001' }] : [] };
    if (target.pathname.endsWith('/target_rows')) return { ok: true, headers:new Headers({'content-range':'0-0/1'}), json: async () => [{ row_no:0, payload: { month: '2026-10', sales_amount_target: 100 } }] };
    return { ok: true, json: async () => [{ date: '2026-10-19', sales_amount: 50 }] };
  };
  const response = () => ({ code: 200, body: null, setHeader() { return this; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  try {
    const invalid = response();
    await exportHandler({ method: 'GET', headers: { authorization: 'Bearer separate-admin-token-long-enough' }, url: '/api/export?from=2026-09-01&to=2026-10-19' }, invalid);
    assert.equal(invalid.code, 400);
    assert.equal(calls.length, 0);
    const daily = response();
    await exportHandler({ method: 'GET', headers: { authorization: 'Bearer separate-admin-token-long-enough' }, url: '/api/export?from=2026-10-19&to=2026-10-19' }, daily);
    assert.equal(daily.code, 200);
    assert.equal(daily.body.rows.length, 1);
    assert.deepEqual(calls[0].searchParams.getAll('date'), ['gte.2026-10-19', 'lte.2026-10-19']);
    const targets = response();
    await targetsHandler({ method: 'GET', headers: { authorization: 'Bearer read-only-token-long-enough' }, url: '/api/targets?from=2026-10&to=2026-10&offset=0' }, targets);
    assert.equal(targets.code, 200);
    assert.equal(targets.body.rows[0].sales_amount_target, 100);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of [['DASHBOARD_ADMIN_TOKEN', oldAdmin], ['DASHBOARD_READ_TOKEN', oldRead], ['SUPABASE_URL', oldUrl], ['SUPABASE_SECRET_KEY', oldKey]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('按月汇总导出走 v_fact_month，并把 period 映射成 date', async () => {
  const oldFetch = globalThis.fetch;
  const oldAdmin = process.env.DASHBOARD_ADMIN_TOKEN;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SECRET_KEY;
  const calls = [];
  process.env.DASHBOARD_ADMIN_TOKEN = 'separate-admin-token-long-enough';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test-only';
  globalThis.fetch = async (url) => {
    const target = new URL(url);
    calls.push(target);
    return { ok: true, json: async () => [{ period: '2026-09', sid: '7', asin: 'A', sales_amount: 100 }] };
  };
  const response = () => ({ code: 200, body: null, setHeader() { return this; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  try {
    const monthly = response();
    await exportHandler({
      method: 'GET',
      headers: { authorization: 'Bearer separate-admin-token-long-enough' },
      url: '/api/export?from=2026-01-01&to=2026-09-30&granularity=month&offset=0',
    }, monthly);
    assert.equal(monthly.code, 200);
    // 月汇总行的 date 用 period，前端才能派生「年份 / 月份」
    assert.equal(monthly.body.rows[0].date, '2026-09');
    assert.equal(calls[0].pathname, '/rest/v1/v_fact_month');
    assert.deepEqual(calls[0].searchParams.getAll('period'), ['gte.2026-01', 'lte.2026-09']);

    const tooLong = response();
    await exportHandler({
      method: 'GET',
      headers: { authorization: 'Bearer separate-admin-token-long-enough' },
      url: '/api/export?from=2020-01-01&to=2026-09-30&granularity=month',
    }, tooLong);
    assert.equal(tooLong.code, 400);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of [['DASHBOARD_ADMIN_TOKEN', oldAdmin], ['SUPABASE_URL', oldUrl], ['SUPABASE_SECRET_KEY', oldKey]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('product image lookup validates and deduplicates ASINs before querying Supabase', async () => {
  const oldFetch = globalThis.fetch;
  const names = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'DASHBOARD_READ_TOKEN'];
  const previous = names.map(name => process.env[name]);
  [process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, process.env.DASHBOARD_READ_TOKEN] =
    ['https://example.supabase.co', 'sb_secret_test-only', 'product-image-read-token-long'];
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return { ok: true, json: async () => [{ asin: 'B012345678', image_url: 'https://example.com/product.jpg' }] };
  };
  const get = async (query, token = 'product-image-read-token-long') => {
    const response = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await productImagesHandler({ method: 'GET', url: '/api/product-images?' + query, headers: { authorization: 'Bearer ' + token } }, response);
    return response;
  };
  try {
    assert.equal((await get('asins=B012345678', 'wrong')).code, 401);
    assert.equal((await get('asins=B012345678,invalid')).code, 400);
    const tooMany = Array.from({ length: 81 }, (_, i) => 'B' + String(i).padStart(9, '0'));
    assert.equal((await get('asins=' + tooMany.join(','))).code, 400);
    assert.equal(calls.length, 0);
    assert.equal((await get('asins=b012345678,B012345678')).body.count, 1);
    assert.equal(calls[0].url.pathname, '/rest/v1/rpc/lookup_product_image_urls');
    assert.equal(calls[0].url.searchParams.get('p_asins'), '{B012345678}');
    assert.equal(calls[0].options.headers.apikey, 'sb_secret_test-only');
  } finally {
    globalThis.fetch = oldFetch;
    names.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i]; });
  }
});

test('库存快照按 MSKU、ASIN 和 FNSKU 区分，属性冲突不得取最大一行',async()=>{
 const {inventoryIdentity,distinctInventory,inventoryOnHand}=await import('./stock-identity.mjs');
 const item={sku:'LOCAL',seller_sku:'SELLER',asin:'A',fnsku:'1',product_brand_text:'Brand'};
 const row={sid:'1',...inventoryIdentity(item,{country:'美国'}),fulfillable:3};
 assert.equal(row.msku,'SELLER');
 const other={...row,...inventoryIdentity({...item,fnsku:'2'},{country:'美国'})};
 const result=distinctInventory([row,row,other],true);
 assert.equal(result.length,2);assert.equal(result[0].expected_rows,2);
 assert.throws(()=>distinctInventory([row,other],false));
 assert.throws(()=>distinctInventory([row,{...row,fulfillable:5}],true));
 assert.equal(inventoryOnHand({total_onhand_quantity:0,quantity:0,total:229,afn_fulfillable_quantity:229}),229);
 assert.equal(inventoryOnHand({total_onhand_quantity:0,quantity:0,total:0,afn_fulfillable_quantity:6,afn_reserved_quantity:1}),7);
});
test('库存接口固定日期，跨过旧的 20000 行上限并拒绝未写完的快照',async()=>{
 const handler=(await import('../../api/inventory.js')).default;
 const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'only-test',DASHBOARD_READ_TOKEN:'inventory-test-password-12345'};
 const before={...process.env},original=globalThis.fetch;
 Object.assign(process.env,env);
 let expected=40568;
 globalThis.fetch=async value=>{
    const query=new URL(value).searchParams;
    assert.equal(query.get('date'),'eq.2026-12-13');
    assert.equal(query.get('order'),'sid.asc,msku.asc,asin.asc,fnsku.asc');
    const from=Number(query.get('offset'));
    const n=Math.min(40568-from,Number(query.get('limit')));
    return {ok:true,headers:{get:()=>from+'-'+(from+n-1)+'/40568'},json:async()=>Array.from({length:n},(_,i)=>({msku:from+i,expected_rows:expected}))};
 };
 const get=async offset=>{
    const response={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}};
    await handler({method:'GET',url:'/api/inventory?date=2026-12-13&offset='+offset,headers:{authorization:'Bearer '+env.DASHBOARD_READ_TOKEN}},response);
    return response;
 };
 try{
    let offset=0,total=0;
    do{ const page=await get(offset);assert.equal(page.code,200);assert.equal(page.body.rows[0].msku,offset);
      total+=page.body.rows.length;offset=page.body.nextOffset;
    }while(offset!=null);
    assert.equal(total,40568);
    expected=50000;assert.equal((await get(0)).code,503);
 }finally{globalThis.fetch=original;for(const k in env)if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k]}
});

test('跨越日明细清理边界的自然周优先读取周归档，不与残留日明细重复',async()=>{
 const original=globalThis.fetch;
 const before={...process.env};
 const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'only-test'};
 Object.assign(process.env,env);
 try{
    globalThis.fetch=async url=>{
      const u=new URL(url);
      assert.equal(u.pathname,'/rest/v1/v_fact_week');
      assert.equal(u.searchParams.get('week_start'),'eq.2026-11-08');
      return {ok:true,json:async()=>[{week_start:'2026-11-08',sid:'1',asin:'TEST',sales_quantity:17}]};
    };
    const [week]=await rowsForRange('2026-11-08','2026-11-14');
    assert.equal(week.granularity,'week');
    assert.equal(week.sales_quantity,17);
 }finally{globalThis.fetch=original;for(const k in env)if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k]}
});

test('目标分页校验批次、范围、行号和行数，拒绝短页及跨批混用', async t=>{
  const item={month:'2026-12',sales_amount_target:10};
  const first={active:true,batch:'A',total:1001,rows:Array(1000).fill(item),firstRow:0,lastRow:999,nextOffset:1000};
  const last={active:true,batch:'A',total:1001,rows:[item],firstRow:1000,lastRow:1000,nextOffset:null};
  let patch={};
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.endsWith('offset=0')?first:{...last,...patch}));
  const read=()=>fetchCloudTargets('2026-12-01','2026-12-12','test');
  assert.equal((await read()).rows.length,1001);
  for (patch of [{batch:'B'},{total:1002},{active:false},{rows:[]},{firstRow:999},{rows:[{month:'2026-11'}]}]){
    await assert.rejects(read(),/目标表批次/);
  }
});

test('领星短页按实收偏移，空页重试且订单利润保留字符串参数',async()=>{
  const offsets=[];
  const result=await fetchReportPages('query_order_profit_list',{},{
    retry:async n=>assert.equal(n,1),call:async(_tool,{offset,length})=>{
      assert.equal(length,'200');
      offsets.push(offset);
      return {total:'3',list:offsets.length===2?[]:[{msku:'M'+offset}]};
    }
  });
  assert.equal(result.list.length,3);
  assert.deepEqual(offsets,['0','1','1','2']);
});
test('店铺分页偶发缺总数时重取，非瞬时错误立即停止',async()=>{
  let calls=0;
  const waits=[];
  const ok=await retryTransient(async()=>{
    calls+=1;
    if(calls===1)throw Error('query_product_performance_asin_lists 分页不完整：总行数缺失或无效');
    return {total:1};
  },{wait:async n=>{waits.push(n)}});
  assert.equal(ok.total,1);
  assert.equal(calls,2);
  assert.deepEqual(waits,[1]);
  await assert.rejects(()=>retryTransient(async()=>{throw Error('店铺参数无效')},{wait:async()=>{}}),/店铺参数无效/);
});
test('订单利润逐店回补仅重试失败店铺，重试前的页不计入最终金额', async () => {
  const seen = [], waits = [];
  const result = await fetchByShop([{id: 1}, {id: 2}], async sid => {
    seen.push(sid);
    if (seen.length === 2) throw Error('query_order_profit_list 分页不完整：总行数缺失或无效');
    return { total: 1, list: [{ sid, amount: 7 }], total_sum: { amount: 7, gross_profit: 3 } };
  }, { wait: async attempt => waits.push(attempt) });
  assert.deepEqual(seen, ['1', '2', '2']);
  assert.deepEqual(waits, [1]);
  assert.equal(result.list.length, 2);
  assert.deepEqual(result.total_sum, { amount: 14, gross_profit: 6 });
});

test('订单利润持续缺页则整轮失败，认证失败不重试', async () => {
  for (const [message, expected] of [['分页不完整：总行数缺失或无效', 3], ['网关错误 code=102', 1]]) {
    let count = 0;
    await assert.rejects(fetchByShop([{id: 2}], async () => {
      count++;
      throw Error(message);
    }, { wait: async () => {} }), error => error.message === message);
    assert.equal(count, expected);
  }
});

test('领星分页总数或汇总变化、重复行、空页未补齐均拒绝发布',async()=>{
  const run=pages=>fetchReportPages('query_product_performance_asin_lists',{},{
    call:async()=>pages.shift(),retry:async()=>{}});
  const a={total:2,total_sum:{amount:10},list:[{asin:'A'}]};
  const b={total:2,list:[{asin:'B'}]};
  for(const pages of [[a,a],[a,{...b,total:3}],[a,{...b,total_sum:{amount:20}}],
      [{list:[]}],[a,...Array(3).fill({total:2,list:[]})]])await assert.rejects(run(pages),/分页不完整/);
});
test('成本禁止按首行分摊，逐店限定不能混入别店，单值 sid 有效',async()=>{
  const both={sids:[1],price_list:[{asin:'A'},{asin:'B'}],gross_profit:12};
  const other={sids:[1],price_list:[{asin:'A',sid:2}],gross_profit:4};
  for(const r of [both,other]){
    assert.throws(()=>mergeOrderProfit([r]),/唯一/);
    assert.equal(extractProductLinks([{...r,msku:'one'}]).size,0);
  }
  assert.equal(orderIdentity({sid:20,asin:'XYZ'}).sid,'20');
  assert.equal(mergeOrderProfit([{sids:'123',asin:'XYZ',gross_profit:1}]).get('123|XYZ').gross_profit,1);
  const fallback=await fetchByShop([{id:123}],async()=>({list:[{asin:'AAA'}]}));
  assert.equal(orderIdentity(fallback.list[0]).sid,'123');
  await assert.rejects(fetchByShop([{id:1}],async()=>({list:[other]})),/其他店铺/);
});
test('订单利润里的占位 ASIN 归入未归属成本，真实商品编号不受影响',()=>{
  assert.equal(orderIdentity({sid:1,asin:'-'}).asin,null);
  assert.equal(orderIdentity({sid:1,asin:'-'}).asinCount,0);
  assert.equal(orderIdentity({sids:[1],price_list:[{asin:'B0REALASIN'}],asin:'-'}).asin,'B0REALASIN');
  const costs=mergeOrderProfit([
    {sids:[1],asin:'-',gross_profit:-2.27},
    {sids:[1],asin:'B0REALASIN',gross_profit:10},
  ]);
  assert.equal(costs.get('1|__UNASSIGNED__').gross_profit,-2.27);
  assert.equal(costs.get('1|B0REALASIN').gross_profit,10);
  const row=toCostOnlyRow({shop:{id:1,name:'店'},asin:'__UNASSIGNED__',cost:costs.get('1|__UNASSIGNED__'),date:'2026-12-17'});
  assert.equal(row.product_name,'未归属成本');
  assert.equal(row.sessions_status,'cost_only');
});

test('日表替换前检查每一天、唯一商品和店铺范围，拒绝部分样本覆盖正式数据',()=>{
  const r={date:'2026-12-10',sid:1,asin:'A',gross_profit:1};
  const run=(rows,dates=[r.date])=>validateSnapshot({dailyRows:rows,shops:[{id:1}],dates}).ok;
  assert.equal(run([r]),true);
  assert.equal(run([r,r]),false);
  assert.equal(run([{...r,sid:2}]),false);
  assert.equal(run([{...r,asin:'-'}]),false);
  assert.equal(run([{...r,asin:'__UNASSIGNED__',sessions_status:'cost_only'}]),true);
  assert.equal(run([{...r,asin:'__UNASSIGNED__'}]),false);
  assert.equal(run([r],[r.date,'2026-12-11']),false);
  for(const opts of [{shopLimit:1,upload:true},{fixtures:true,upload:true},{dryRun:true,patch:true},{patch:true,shopLimit:2}])
    assert.throws(()=>validateRunMode(opts));
  assert.doesNotThrow(()=>validateRunMode({upload:true,fixtures:true,dryRun:true}));
});

test('补丁按精确总数读取，服务器限制每页行数时继续加载，遇到范围漂移中止',async()=>{
  const date='2026-12-10',currency='USD';
  const read=(overrides={})=>readPatchDay({baseUrl:'https://example.test',date,currency,
    request:async(url,opts)=>{
      const q=new URL(url).searchParams;
      assert.equal(q.get('order'),'sid.asc,asin.asc');
      assert.equal(opts.headers.Prefer,'count=exact');
      const i=+q.get('offset');
      return Response.json([{sid:1,asin:'A'+i,date,currency,...(i?overrides:{})}],
        {headers:{'content-range':i+'-'+i+'/'+(i&&overrides.total||3)}});
    }});
  assert.equal((await read()).length,3);
  for(const x of [{total:4},{asin:'A0'},{currency:'CAD'},{date:'2026-11-10'}])await assert.rejects(read(x));
});

test('重复批次只记一次销售额，缺数和失败批次不混入，保留真实零值',()=>{
  const run=(day,a,b)=>({at:'2026-12-'+day+'T02:00:00Z',currency:'USD',failedShopCalls:0,
    report:{ok:true,reconciliations:[{date:'2026-12-10',actualAmount:a,expectedAmount:b}]}});
  const first=run(11,100,80),last=run(12,130,110.15);
  const [item]=reviewSales([last,first,last,{...run(14,0,0),failedShopCalls:1},run(13,null,220)],'2026-12-10','2026-12-12');
  assert.equal(item.history.length,2);
  assert.equal(item.latest.gap,1985);
  assert.equal(item.gapChange,-15);
  assert.equal(item.orderChange,3015);
  assert.throws(()=>reviewSales([first,run(11,0,80)],'2026-12-10','2026-12-12'),/不同金额/);
});
