import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FIELD_PATHS, extractProductLinks, hasMeaningfulCost, mergeOrderProfit, resolveField, toCostOnlyRow, toDataRow, validateSnapshot } from './mapper.mjs';
import { authorized, isValidDate, rowsForRange, splitRange } from '../../serverless/supabase.js';
import adminHandler from '../../api/admin.js';
import exportHandler from '../../api/export.js';
import targetsHandler from '../../api/targets.js';
import productImagesHandler from '../../api/product-images.js';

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
    if (target.pathname.endsWith('/target_rows')) return { ok: true, json: async () => [{ payload: { month: '2026-10', sales_amount_target: 100 } }] };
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
 const {inventoryIdentity,distinctInventory}=await import('./stock-identity.mjs');
 const item={sku:'LOCAL',seller_sku:'SELLER',asin:'A',fnsku:'1',product_brand_text:'Brand'};
 const row={sid:'1',...inventoryIdentity(item,{country:'美国'}),fulfillable:3};
 assert.equal(row.msku,'SELLER');
 const other={...row,...inventoryIdentity({...item,fnsku:'2'},{country:'美国'})};
 const result=distinctInventory([row,row,other],true);
 assert.equal(result.length,2);assert.equal(result[0].expected_rows,2);
 assert.throws(()=>distinctInventory([row,other],false));
 assert.throws(()=>distinctInventory([row,{...row,fulfillable:5}],true));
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
