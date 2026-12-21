import { timingSafeEqual } from 'node:crypto';

const numberFields = [
  'sales_quantity', 'order_quantity', 'sales_amount', 'gross_profit', 'fba_sellable_qty', 'sessions',
  'first_mile_cost', 'procurement_cost', 'storage_fee', 'fba_fee', 'refund_cost',
  'platform_commission', 'ad_spend', 'ad_sales', 'ad_orders', 'sp_spend', 'sp_sales',
  'sd_spend', 'sd_sales', 'sb_spend', 'sb_sales', 'sbv_spend', 'sbv_sales',
  'impressions', 'clicks', 'natural_orders', 'natural_clicks', 'rating', 'review_count',
  'fba_international_fee',
];

/** 明细只取看板真正用到的列：select=* 会多传一堆用不上的字段，几万行时体积和解析都翻倍 */
const DIMENSION_COLUMNS = [
  'sid', 'asin', 'country', 'shop_name', 'brand', 'manager',
  'sub_category', 'parent_asin', 'product_name', 'currency',
];

export const dataColumns = (granularity) => {
  const keyCols = granularity === true || granularity === 'month'
    ? ['period']
    : granularity === 'week'
      ? ['period', 'week_start']
      : ['date'];
  return [...keyCols, ...DIMENSION_COLUMNS, ...numberFields, 'market_metrics'].join(',');
};

/** 并发取的页数窗口：Supabase 单页上限 1000 行，窗口越大首屏越快、但别把连接打满 */
const PAGE_CONCURRENCY = 6;

function overflowError() {
  const error = new Error('too many rows');
  error.status = 413;
  error.publicMessage = '所选范围数据量过大，请缩短日期范围';
  return error;
}

export function authorized(req) {
  return tokenMatches(req, process.env.DASHBOARD_READ_TOKEN || '');
}

export function adminAuthorized(req) {
  return tokenMatches(req, process.env.DASHBOARD_ADMIN_TOKEN || '');
}

function tokenMatches(req, configured) {
  const supplied = String(req.headers.authorization || '').replace(/^Bearer /i, '');
  if (configured.length < 24 || supplied.length !== configured.length) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(configured));
}

export async function writeTable(path, method, body, query = {}, upsert = false) {
  const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!base || !key) throw new Error('Supabase server credentials are missing');
  const url = new URL(`${base}/rest/v1/${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const response = await fetch(url, {
    method,
    headers: {
      apikey: key,
      ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
      'Content-Type': 'application/json',
      Prefer: upsert ? 'resolution=merge-duplicates,return=minimal' : 'return=minimal',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`Supabase ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

export function respond(req, res, work) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
  if (!authorized(req)) return res.status(401).json({ error: 'unauthorized' });
  return Promise.resolve().then(work).catch((error) => {
    console.error('[cloud-data]', error);
    return res.status(error.status || 502).json({ error: 'cloud_data_error', message: error.publicMessage || '云端数据暂时不可用，请稍后重试' });
  });
}

/**
 * 拉一页或多页数据。
 *
 * @param {number} maxRows 最多返回多少行
 * @param {{rejectIfOverflow?: boolean}} [options]
 *   rejectIfOverflow=true 时，若实际数据超过 maxRows 会抛 413（给 /api/data 用：
 *   "这段日期太大了，请缩小范围"）。默认 false —— 取到 maxRows 就截断返回。
 *
 * 为什么必须区分：`fetchTable(t, p, 1)` 的调用方（freshness / admin）语义是
 * "取第一条"，表里本来就有成千上万行，如果默认做超限判定，它会立刻 413。
 * 旧实现正是把这两件事混在一起，导致 /api/freshness 永久 413。
 */
export async function fetchTable(table, params, maxRows = 60000, options = {}) {
  const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!base || !key) throw new Error('Supabase server credentials are missing');

  const { rejectIfOverflow = false, offset: baseOffset = 0, onTotal } = options;
  // 需要判超限时多取 1 行，用来区分「刚好 maxRows 行」和「超过 maxRows 行」
  const target = rejectIfOverflow ? maxRows + 1 : maxRows;
  const pageSize = Math.max(1, Math.min(1000, target));
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };

  const loadPage = async (offset, limit, extraHeaders) => {
    const query = new URLSearchParams(params);
    query.set('limit', String(limit));
    query.set('offset', String(baseOffset + offset));
    const request = () => fetch(`${base}/rest/v1/${table}?${query}`, { headers: { ...headers, ...extraHeaders } });
    let response = await request();
    // Staged deployment: older tables do not have the optional traffic metadata yet.
    const select = query.get('select');
    if (response.status === 400 && select?.endsWith(',market_metrics')) {
      query.set('select', select.slice(0, -',market_metrics'.length));
      response = await request();
    }
    if (!response.ok) throw new Error(`Supabase ${table}: HTTP ${response.status}`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error(`Supabase ${table}: invalid response`);
    // 有些 fetch 实现/测试桩没有 headers，取不到总数时按 null 处理（回退到短页即止）
    const contentRange = typeof response.headers?.get === 'function' ? response.headers.get('content-range') : null;
    return { page, total: parseTotal(contentRange) };
  };

  // 第一页顺便问一次总数（Prefer: count=exact → Content-Range: 0-999/12345），
  // 这样后面只需并发取真正存在的页，也能在超限时立刻 413、不必把几万行拉完再报错。
  const first = await loadPage(0, pageSize, { Prefer: 'count=exact' });
  const rows = first.page.slice();
  onTotal?.(first.total);
  const total = first.total == null ? null : Math.max(0,first.total - baseOffset);

  if (rejectIfOverflow && total !== null && total > maxRows) throw overflowError();
  if (rows.length < pageSize) {
    if (rejectIfOverflow && rows.length > maxRows) throw overflowError();
    return rows.slice(0, maxRows);
  }

  /**
   * 多页数据：之前是一页一页串行取，几万行就是几十次串行往返，首屏全被这里拖住。
   * 页与页之间没有依赖（offset 是确定的），改成固定窗口并发取。
   */
  const hardLimit = total === null ? target : Math.min(target, total);
  let nextOffset = pageSize;
  let done = false;
  while (!done && nextOffset < hardLimit) {
    const batch = [];
    for (let i = 0; i < PAGE_CONCURRENCY; i += 1) {
      const offset = nextOffset + i * pageSize;
      const limit = Math.min(pageSize, hardLimit - offset);
      if (offset >= hardLimit || limit <= 0) break;
      batch.push({ offset, limit });
    }
    if (!batch.length) break;
    const pages = await Promise.all(batch.map((chunk) => loadPage(chunk.offset, chunk.limit)));
    for (let i = 0; i < pages.length; i += 1) {
      rows.push(...pages[i].page);
      // 数据在半路变少（同步写库）时以实际返回为准，避免把空页当数据
      if (pages[i].page.length < batch[i].limit) { done = true; break; }
    }
    nextOffset += batch.length * pageSize;
  }

  if (rejectIfOverflow && rows.length > maxRows) throw overflowError();
  return rows.slice(0, maxRows);
}

/** Content-Range 形如 "0-999/12345"；拿不到或为 "*" 时返回 null */
function parseTotal(contentRange) {
  if (!contentRange) return null;
  const slash = contentRange.lastIndexOf('/');
  if (slash < 0) return null;
  const value = Number(contentRange.slice(slash + 1));
  return Number.isFinite(value) ? value : null;
}

export async function fetchPage(table, params, limit = 1000, offset = 0, onTotal) {
  const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!base || !key) throw new Error('Supabase server credentials are missing');
  const query = new URLSearchParams(params);
  query.set('limit', String(limit));
  query.set('offset', String(offset));
  const response = await fetch(`${base}/rest/v1/${table}?${query}`, {
    headers: { apikey: key, ...(onTotal ? {Prefer: 'count=exact'} : {}), ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) },
  });
  if (!response.ok) throw new Error(`Supabase ${table}: HTTP ${response.status}`);
  onTotal?.(parseTotal(response.headers?.get?.('content-range')));
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error(`Supabase ${table}: invalid response`);
  return rows;
}

export function asDataRow(row, granularity) {
  const date = granularity === 'month'
    ? `${row.period}-01`
    : granularity === 'week'
      ? row.week_start
      : row.date;
  const data = { ...row, granularity, id: `${row.sid}|${row.asin}|${date}`, date, child_asin: row.asin };
  data.missing_fields = numberFields.filter(key => row[key] == null);
  for (const key of numberFields) data[key] = Number(row[key] ?? 0);
  if (row.order_quantity == null) delete data.order_quantity;
  const metrics = row.market_metrics || {};
  for (const key of ['ads_missing','stock_missing','sessions_status','page_views','bsr_rank','bsr_category','sub_rank','sub_rank_category','rank_date','sub_rank_date']) {
    if (metrics[key] != null) data[key] = metrics[key];
  }
  if (row.fba_sellable_qty == null) data.stock_missing = true;
  if (['ad_orders','ad_sales','ad_spend','clicks','impressions'].some(k => row[k] == null)) data.ads_missing = true;
  delete data.market_metrics;
  if (!data.sessions_status && row.sessions == null) data.sessions_status = 'missing';
  return data;
}

export function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const nextMonth = (date) => {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
};
const monthEnd = (date) => new Date(Date.parse(`${nextMonth(date)}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

const shiftDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
/** 领星访问量通常晚 1～2 天。最近几天仍可能缺流量，这时不能改读月/周汇总，否则整段都会被标成待补。 */
export const trafficUnsettled = (to, today = new Date().toISOString().slice(0, 10)) => to >= shiftDays(today, -4);

/** At most two partial months use daily rows; whole months use the database's month view. */
export function splitRange(from, to, today) {
  const parts = [];
  let cursor = from;
  if (!from.endsWith('-01')) {
    const end = monthEnd(from) < to ? monthEnd(from) : to;
    parts.push({ granularity: 'day', from, to: end });
    cursor = nextMonth(from);
  }
  if (cursor > to) return parts;
  const lastMonthStart = `${to.slice(0, 7)}-01`;
  const monthlyEnd = to === monthEnd(to) ? to : new Date(Date.parse(`${lastMonthStart}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  while (cursor <= monthlyEnd) {
    const chunkEnd = monthEnd(cursor) < monthlyEnd ? monthEnd(cursor) : monthlyEnd;
    if (trafficUnsettled(chunkEnd, today)) {
      parts.push({ granularity: 'day', from: cursor, to: chunkEnd });
    } else {
      const last = parts.at(-1);
      if (last?.granularity === 'month') last.to = chunkEnd;
      else parts.push({ granularity: 'month', from: cursor, to: chunkEnd });
    }
    cursor = nextMonth(cursor);
  }
  if (to !== monthEnd(to) && lastMonthStart >= cursor) parts.push({ granularity: 'day', from: lastMonthStart, to });
  return parts;
}

export function rangeParts(from, to, today) {
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  const unsettled = trafficUnsettled(to, today);
  if (!unsettled && days === 7 && new Date(from + 'T00:00:00Z').getUTCDay() === 0) {
    return [{ granularity: 'week', from, to }];
  }
  if (!unsettled && from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthEnd(to)) {
    return [{ granularity: 'month', from, to }];
  }
  return days <= 45 ? [{ granularity: 'day', from, to }] : splitRange(from, to, today);
}

async function readPart({ granularity, from, to }, limit, options) {
  const monthly = granularity === 'month';
  const weekly = granularity === 'week';
  const table = monthly ? 'v_fact_month' : weekly ? 'v_fact_week' : 'fact_daily';
  const field = monthly ? 'period' : weekly ? 'week_start' : 'date';
  const bounds = weekly ? [[field, 'eq.' + from]] : [
    [field, 'gte.' + (monthly ? from.slice(0, 7) : from)],
    [field, 'lte.' + (monthly ? to.slice(0, 7) : to)],
  ];
  const rows = await fetchTable(table, [
    ['select', dataColumns(granularity)], ...bounds,
    ['currency', 'eq.' + (process.env.LINGXING_CURRENCY || 'USD')],
    ['order', field + '.asc,sid.asc,asin.asc'],
  ], limit, options);
  return rows.map(row => asDataRow(row, granularity));
}

// 翻页始终沿用原始区间和粒度，避免拆日期后把周/月归档读成残缺日明细。
export async function rangePage(from, to, part, offset, dailyFallback = false) {
  const parts = rangeParts(from, to);
  const segment = parts[part];
  if (!Number.isSafeInteger(part) || !segment || !Number.isSafeInteger(offset) || offset < 0 || offset > 60000) {
    throw Object.assign(new Error('invalid page'), { status: 400, publicMessage: '业绩分页参数无效' });
  }
  const size = 1000;
  let total = null;
  const options = { offset, onTotal: count => { total = count; } };
  const weekly = segment.granularity === 'week';
  if (weekly && dailyFallback && offset) segment.granularity = 'day';
  let rows = await readPart(segment, size, options);
  if (weekly && !offset && !rows.length) {
    segment.granularity = 'day';
    rows = await readPart(segment, size, options);
  }
  if (total === null || rows.length !== Math.min(size, total - offset)) {
    throw Object.assign(new Error('incomplete page'), { status: 503, publicMessage: '业绩数据更新中，请刷新重试' });
  }
  if (total > 60000) throw overflowError();
  return { rows, total, granularity: segment.granularity, parts: parts.length };
}

// 兼容未指定分页的旧客户端。
export async function rowsForRange(from, to) {
  const rows = [];
  for (const part of rangeParts(from, to)) {
    const options = { rejectIfOverflow: true };
    let batch = await readPart(part, 60000, options);
    if (part.granularity === 'week' && !batch.length) {
      batch = await readPart({ ...part, granularity: 'day' }, 60000, options);
    }
    rows.push(...batch);
  }
  return rows;
}
