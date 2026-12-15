import type { DataRow, TargetRow } from './types';
import { alignedRange, calculatePeriodDates, formatDate, getPeriodProgress } from './utils';

export const CLOUD_API_URL = (import.meta.env.VITE_CLOUD_API_URL || '').replace(/\/$/, '');
export const CLOUD_ENABLED = import.meta.env.VITE_CLOUD_SYNC_ENABLED === 'true' || Boolean(CLOUD_API_URL);
const TOKEN_KEY = 'amazon-dashboard-read-token';

export const getCloudToken = () => localStorage.getItem(TOKEN_KEY) || '';
export const saveCloudToken = (token: string) => localStorage.setItem(TOKEN_KEY, token.trim());
export const clearCloudToken = () => localStorage.removeItem(TOKEN_KEY);

async function request<T>(path: string, token: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${CLOUD_API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (response.status === 401) throw new Error('云端访问密码不正确');
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || `云端接口错误 ${response.status}`);
  }
  return response.json() as Promise<T>;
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
): Promise<DataRow[]> {
  const periods = calculatePeriodDates(startDate, endDate);
  const load = ({ start, end }: { start: Date; end: Date }) =>
    request<{ rows: DataRow[] }>(`/api/data?from=${formatDate(start)}&to=${formatDate(end)}`, token, signal);

  const seen = new Map<string, DataRow>();
  const push = (rows: DataRow[]) => {
    for (const row of rows) seen.set(`${row.date}|${row.id}`, row);
  };

  // 先只要当前期：这是表格/下钻的主数据，等到它就能出图
  const current = await load(periods.current);
  push(current.rows);
  if (onPartial && !signal?.aborted) onPartial([...seen.values()]);

  // 对比区间并行补上
  const dates=await freshness;
  const through=getPeriodProgress(periods.current.start,periods.current.end,dates?.latest_date).through;
  const comparison=async (base:typeof periods.last)=>{
    const aligned=alignedRange(periods.current,base,through);
    if(aligned && aligned.end<base.end && dates?.daily_first && formatDate(aligned.start)>=dates.daily_first){
      // Short requests keep large day-level responses below the serverless response limit.
      const details:DataRow[]=[];
      for(let day=new Date(aligned.start);day<=aligned.end;day.setDate(day.getDate()+1)){
        const batch=await load({start:day,end:day}).catch(error=>{
          if(signal?.aborted)throw error;
          return {rows:[]};
        });
        if(!batch.rows.length)return load(base);
        details.push(...batch.rows);
      }
      return {rows:details};
    }
    return load(base);
  };
  const comparisons = await Promise.allSettled([comparison(periods.last), comparison(periods.year)]);
  for (const result of comparisons) {
    if (result.status === "fulfilled") push(result.value.rows);
  }
  return [...seen.values()];
}

export async function fetchCloudTargets(startDate: string, endDate: string, token: string, signal?: AbortSignal): Promise<{ active: boolean; rows: TargetRow[] }> {
  const from = startDate.slice(0, 7);
  const to = endDate.slice(0, 7);
  const rows: TargetRow[] = [];
  let offset = 0;
  for (let page = 0; page < 101; page++) {
    const result = await request<{ active: boolean; rows: TargetRow[]; nextOffset: number | null }>(
      `/api/targets?from=${from}&to=${to}&offset=${offset}`, token, signal,
    );
    if (!result.active) return { active: false, rows: [] };
    rows.push(...result.rows);
    if (result.nextOffset === null) return { active: true, rows };
    offset = result.nextOffset;
  }
  throw new Error('目标表数据量超出单次读取上限，请缩短日期范围');
}

/** Pin every page to the first snapshot. Never publish a partial list as the full inventory. */
export async function fetchCloudInventory(token:string, signal?:AbortSignal) {
  type Page = {date:string|null; total?:number|null; nextOffset?:number|null; rows:Record<string,unknown>[]};
  const load = (date:string,offset:number) => request<Page>('/api/inventory?offset='+offset+(date?'&date='+date:''),token,signal);
  const first = await load('',0);
  if (!first.date || !first.rows.length) throw Error('尚无库存快照');
  if (first.nextOffset === undefined) throw Error('库存接口版本过旧，无法核实完整性');
  const rows = [...first.rows];
  const date = first.date;
  let next = first.nextOffset;
  while (next!=null) {
    if (next!==rows.length || next>500000) throw Error('库存分页异常');
    const page = await load(date,next);
    if (page.date!==date || page.total!==first.total || !page.rows.length) throw Error('库存快照更新中，请稍后刷新');
    rows.push(...page.rows);
    next = page.nextOffset;
  }
  if ((first.total!=null && rows.length!==first.total) ||
      new Set(rows.map(row=>JSON.stringify([row.sid,row.msku,row.item_key]))).size!==rows.length) throw Error('库存分页有重复或缺失');
  return {rows,date};
}
