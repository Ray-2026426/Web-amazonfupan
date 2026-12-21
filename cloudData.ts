import {recordApi} from './utils/timings';
import type { DataRow, TargetRow } from './types';
import { alignedRange, calculatePeriodDates, formatDate, getPeriodProgress, hasPeriodCoverage } from './utils';

export const CLOUD_API_URL = (import.meta.env.VITE_CLOUD_API_URL || '').replace(/\/$/, '');
export const CLOUD_ENABLED = import.meta.env.VITE_CLOUD_SYNC_ENABLED === 'true' || Boolean(CLOUD_API_URL);
const TOKEN_KEY = 'amazon-dashboard-read-token';

export const getCloudToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const saveCloudToken = (token: string) => localStorage.setItem(TOKEN_KEY, token.trim());
export const clearCloudToken = () => localStorage.removeItem(TOKEN_KEY);

async function request<T>(path: string, token: string, signal?: AbortSignal): Promise<T> {
  const start = performance.now();
  const response = await fetch(`${CLOUD_API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (response.status === 401) throw new Error('云端访问密码不正确');
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || `云端接口错误 ${response.status}`);
  }
  const result = await response.json() as T;
  recordApi(path, performance.now() - start);
  return result;
}

export interface CloudFreshness {
  first_date: string | null;
  daily_first?: string | null;
  latest_date: string | null;
  days: number;
  latestRun: { status: string; business_date: string; finished_at: string | null; error_message: string | null } | null;
}

export const fetchCloudFreshness = (token: string, signal?: AbortSignal) =>
  request<CloudFreshness>('/api/freshness', token, signal);

export async function fetchDeskDays(from:string, to:string, token:string, signal:AbortSignal) {
  type Pack = {
    dimensions:Omit<import('./utils').ScopedRow,'date'>[];
    points:[number,string,number,number,number,number,number][];
  };
  const pack = await request<Pack>(`/api/trend?mode=desk&from=${from}&to=${to}`, token, signal);
  return pack.points.map(([id,date,sales_amount,sales_quantity,gross_profit,ad_spend,fba_international_fee]) => {
    if (!pack.dimensions[id] || date<from || date>to) throw Error('日趋势数据无效');
    return {...pack.dimensions[id],date,sales_amount,sales_quantity,gross_profit,ad_spend,fba_international_fee};
  });
}

export type CloudAggregate = {
  rows: number;
  sales_quantity: number;
  order_quantity: number;
  sales_amount: number;
  gross_profit: number;
  sessions: number;
  first_mile_cost: number;
  procurement_cost: number;
  storage_fee: number;
  fba_fee: number;
  refund_cost: number;
  platform_commission: number;
  ad_spend: number;
  ad_sales: number;
  ad_orders: number;
  sp_spend: number;
  sp_sales: number;
  sd_spend: number;
  sd_sales: number;
  sb_spend: number;
  sb_sales: number;
  sbv_spend: number;
  sbv_sales: number;
  impressions: number;
  clicks: number;
  natural_orders: number;
  natural_clicks: number;
  fba_international_fee: number;
  rating: number;
  review_count: number;
  fba_sellable_qty: number;
};

/** 服务端聚合：首屏 KPI 用这个，几百字节，不必等十几万行明细（支持维度筛选） */
export async function fetchCloudAggregate(
  startDate: string,
  endDate: string,
  token: string,
  signal?: AbortSignal,
  filters?: Record<string, string[]>,
): Promise<{ current: CloudAggregate; last: CloudAggregate | null; year: CloudAggregate | null }> {
  const periods = calculatePeriodDates(startDate, endDate);
  const query = [
    `from=${formatDate(periods.current.start)}`,
    `to=${formatDate(periods.current.end)}`,
    `compareFrom=${formatDate(periods.last.start)}`,
    `compareTo=${formatDate(periods.last.end)}`,
    `yearFrom=${formatDate(periods.year.start)}`,
    `yearTo=${formatDate(periods.year.end)}`,
  ];
  const PARAM_OF: Record<string, string> = {
    countries: 'country', shops: 'shop', brands: 'brand', managers: 'manager',
    subCategories: 'sub', parentAsins: 'pasin', productNames: 'pname',
  };
  if (filters) {
    for (const [field, param] of Object.entries(PARAM_OF)) {
      const values = filters[field];
      if (Array.isArray(values) && values.length) query.push(`${param}=${encodeURIComponent(values.join(','))}`);
    }
  }
  return request<{ current: CloudAggregate; last: CloudAggregate | null; year: CloudAggregate | null }>(`/api/aggregate?${query.join('&')}`, token, signal);
}

// 首页给出总数后按固定顺序取后续页，每批最多四个请求。
async function remainingPages<T>(firstSize: number, total: number, load: (offset: number) => Promise<T[]>) {
  const rows: T[] = [];
  if (total === 0) return rows;
  if (!Number.isSafeInteger(total) || total < firstSize || !firstSize) throw Error('云端分页总数异常');
  for (let start = firstSize; start < total; start += firstSize * 4) {
    const pending: Promise<T[]>[] = [];
    for (let i = 0; i < 4 && start + i * firstSize < total; i++) {
      const offset = start + i * firstSize;
      pending.push(load(offset).then(page => {
        if (page.length !== Math.min(firstSize, total - offset)) throw Error('云端分页有缺失，请刷新重试');
        return page;
      }));
    }
    for (const page of await Promise.all(pending)) rows.push(...page);
  }
  return rows;
}

async function loadRange(start: Date, end: Date, token: string, signal?: AbortSignal) {
  type Page = { rows: DataRow[]; parts: number; total: number; granularity: string };
  const url = `/api/data?from=${formatDate(start)}&to=${formatDate(end)}`;
  const rows: DataRow[] = [];
  let parts = 1;
  for (let part = 0; part < parts; part++) {
    const load = (offset: number, grain = '') =>
      request<Page>(`${url}&part=${part}&offset=${offset}&grain=${grain}`, token, signal);
    const first = await load(0);
    if (part === 0 && first.parts === undefined && first.total === undefined) return { rows: first.rows };
    if (part === 0) parts = first.parts;
    if (!Number.isInteger(parts) || parts < 1 || parts > 3 || first.parts !== parts ||
        first.total > 60000 || first.rows.length !== Math.min(first.total, 1000)) throw Error('业绩分页异常');
    const more = await remainingPages(first.rows.length, first.total, async offset => {
      const page = await load(offset, first.granularity);
      if (page.parts !== parts || page.total !== first.total || page.granularity !== first.granularity)
        throw Error('业绩数据更新中，请刷新重试');
      return page.rows;
    });
    rows.push(...first.rows);
    for (const row of more) rows.push(row);
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw Error('业绩分页有重复，请刷新重试');
  return { rows };
}

/**
 * 明细三段（当前期 / 上期 / 去年同期）分批返回。
 *
 * 当前期先到就先回调 `onPartial`，页面可以立刻画本周期的表格和下钻；
 * 上期与去年同期的行随后补齐（只影响对比列）。等三段全部到齐才返回完整结果。
 */
export async function fetchCloudRows(
  startDate: string,
  endDate: string,
  token: string,
  signal?: AbortSignal,
  onPartial?: (rows: DataRow[]) => void,
  freshness?: Promise<CloudFreshness>,
  onComparisonError?: () => void,
): Promise<DataRow[]> {
  const periods = calculatePeriodDates(startDate, endDate);
  const load = ({ start, end }: { start: Date; end: Date }) =>
    loadRange(start, end, token, signal);

  const seen = new Map<string, DataRow>();
  const push = (rows: DataRow[]) => {
    for (const row of rows) seen.set(`${row.date}|${row.id}`, row);
  };

  // 未结月界面会选到月末。若仍按整月去取月汇总，最近几天缺访问量时整月都会被标成待补。
  const dates=await freshness;
  const latest=dates?.latest_date || '';
  const currentEnd=formatDate(periods.current.end);
  const currentRange=latest && currentEnd>latest && latest>=formatDate(periods.current.start)
    ? { start: periods.current.start, end: new Date(`${latest}T00:00:00`) }
    : periods.current;

  // 先只要当前期：这是表格/下钻的主数据，等到它就能出图
  const current = await load(currentRange);
  push(current.rows);
  if (onPartial && !signal?.aborted) onPartial([...seen.values()]);

  // 对比区间并行补上
  const through=getPeriodProgress(periods.current.start,periods.current.end,dates?.latest_date).through;
  const comparison=async (base:typeof periods.last)=>{
    const aligned=alignedRange(periods.current,base,through);
    if(aligned && aligned.end<base.end && dates?.daily_first && formatDate(aligned.start)>=dates.daily_first){
      const details = await load(aligned);
      return hasPeriodCoverage(details.rows, aligned.start, aligned.end, dates.latest_date || '', 'day')
        ? details : load(base);
    }
    return load(base);
  };
  const comparisons = await Promise.allSettled([comparison(periods.last), comparison(periods.year)]);
  if (signal?.aborted) throw signal.reason;
  if (comparisons.some(result => result.status === 'rejected')) onComparisonError?.();
  for (const result of comparisons) {
    if (result.status === "fulfilled") push(result.value.rows);
  }
  return [...seen.values()];
}

export async function fetchCloudTargets(startDate: string, endDate: string, token: string, signal?: AbortSignal): Promise<{ active: boolean; rows: TargetRow[] }> {
  const from = startDate.slice(0, 7);
  const to = endDate.slice(0, 7);
  const rows: TargetRow[] = [];
  let batch:string|undefined,total:number|undefined,last=-1;
  let offset = 0;
  for (let page = 0; page < 101; page++) {
    const result = await request<{ active: boolean; batch:string; total:number; firstRow:number; lastRow:number; rows: TargetRow[]; nextOffset: number | null }>(
      `/api/targets?from=${from}&to=${to}&offset=${offset}`, token, signal,
    );
    if (!result.active && !page) return { active: false, rows: [] };
    if(!page){batch=result.batch;total=result.total}
    if(!result.active || !batch || batch!==result.batch || !Number.isSafeInteger(total) || total<0 || total!==result.total ||
      !Array.isArray(result.rows) || result.rows.length!==Math.min(1000,total-offset) ||
      result.rows.some(r=>!r?.month || r.month<from || r.month>to) ||
      (result.rows.length && (!Number.isSafeInteger(result.firstRow)||!Number.isSafeInteger(result.lastRow)||
        result.firstRow<=last || result.lastRow-result.firstRow+1<result.rows.length)) ||
      result.nextOffset!==(offset+result.rows.length<total?offset+result.rows.length:null))
        throw new Error('目标表批次已变化或分页不完整，请重试');
    last=result.lastRow;
    rows.push(...result.rows);
    if (result.nextOffset === null) return { active: true, rows };
    offset = result.nextOffset;
  }
  throw new Error('目标表数据量超出单次读取上限，请缩短日期范围');
}

/** Pin every page to the first snapshot. Never publish a partial list as the full inventory. */
export async function fetchCloudInventory(token:string, signal?:AbortSignal, requestedDate='') {
  type Page = {date:string|null; total?:number|null; nextOffset?:number|null; rows:Record<string,unknown>[]};
  const load = (date:string,offset:number) => request<Page>('/api/inventory?offset='+offset+(date?'&date='+date:''),token,signal);
  const first = await load(requestedDate,0);
  if(requestedDate && first.date!==requestedDate) throw Error('库存快照日期不匹配');
  if (!first.date || !first.rows.length) throw Error('尚无库存快照');
  if (first.nextOffset === undefined) throw Error('库存接口版本过旧，无法核实完整性');
  const rows = [...first.rows];
  const date = first.date;
  let next = first.nextOffset;
  if (first.total != null && next != null) {
    const total = first.total;
    if (total > 500000 || next !== rows.length || next >= total) throw Error('库存分页异常');
    const more = await remainingPages(rows.length, total, async offset => {
      const page = await load(date, offset);
      const end = offset + page.rows.length;
      if (page.date !== date || page.total !== total || page.nextOffset !== (end < total ? end : null))
        throw Error('库存快照更新中，请稍后刷新');
      return page.rows;
    });
    for (const row of more) rows.push(row);
  } else {
    while (next != null) {
      if (next !== rows.length || next > 500000) throw Error('库存分页异常');
      const page = await load(date, next);
      if (page.date !== date || page.total !== first.total || !page.rows.length || page.nextOffset === undefined)
        throw Error('库存快照更新中，请稍后刷新');
      rows.push(...page.rows);
      next = page.nextOffset;
    }
  }
  if ((first.total!=null && rows.length!==first.total) ||
      new Set(rows.map(row=>JSON.stringify([row.sid,row.msku,row.item_key]))).size!==rows.length) throw Error('库存分页有重复或缺失');
  return {rows,date};
}

export async function fetchProductDays(row: DataRow, end: string, signal: AbortSignal) {
  const from = new Date(Date.parse(end)-27*86400000).toISOString().slice(0,10);
  const query=new URLSearchParams({from,to:end,sid:String(row.sid),asin:row.child_asin});
  const result=await request<{rows: DataRow[]}>('/api/data?'+query,getCloudToken(),signal);
  if(result.rows.some(d=>String(d.sid)!==String(row.sid)||d.child_asin!==row.child_asin||d.country!==row.country||d.currency!==row.currency||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||d.date<from||d.date>end) ||
    new Set(result.rows.map(d=>d.date)).size!==result.rows.length)throw Error('商品日记录不匹配');
  return result.rows;
}
