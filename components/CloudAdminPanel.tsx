import React, { useEffect, useMemo, useState } from 'react';
import { getImageUploadState, startImageUpload, subscribeImageUpload } from './imageUploadTask';
import { parseTargetData } from '../dataLoader';
import { enrichTargetData, formatSalesProfitNumber } from '../utils';
import { dailyCsvHeader, dailyCsvRows, dailyExportMatrix, type ExportLabels } from '../dailyExport';
import { FIELD_GROUPS, FIELD_MAPPINGS } from '../shared/field-mapping.mjs';
import { useEscClose } from './useEscClose';
import { AlertCircle, CheckCircle2, Database, Download, Images, RefreshCw, RotateCcw, Save, Search, Settings2, ShieldCheck, Table2, Upload, X } from 'lucide-react';

type FieldMapping = { web_field: string; export_label: string; lingxing_field: string };
type Run = { id: number; started_at: string; range_from: string; range_to: string; status: string; rows_daily: number; error: string | null };
type Sample = { date: string; sid: string; asin: string; shop_name: string; product_name: string; sales_amount: number; gross_profit: number; ad_spend: number };
type QueueItem = { id: number; dates: string[]; status: string; created_at: string; processed_at: string | null; note: string | null };
type AdminData = {
  settings: { enabled: boolean; lookback_days: number } | null;
  fieldMappings: FieldMapping[];
  /** false = 云端还没建 field_mappings 表，当前显示的是内置默认值 */
  fieldMappingReady?: boolean;
  runs: Run[];
  syncRequests?: QueueItem[];
  sampleDate: string | null;
  data: Sample[];
  targetImport: { id: string; source_filename: string; expected_rows: number; activated_at: string; covered_shops?: number | null; covered_asins?: number | null; months?: string | null } | null;
  imageImport?: { id: string; source_filename: string; expected_rows: number; rows_count?: number | null; activated_at: string } | null;
};

const TOKEN_KEY = 'amazon-dashboard-admin-token';

/** 映射表字段较多，按分组展示，并支持关键字过滤 */
type Tab = 'overview' | 'quality' | 'fields' | 'targets' | 'images' | 'data';
const TABS: { key: Tab; label: string; icon: React.ReactNode }[] = [
  { key: 'overview', label: '概览', icon: <Settings2 className="h-3.5 w-3.5" /> },
  { key: 'quality', label: '数据质量', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
  { key: 'fields', label: '字段映射', icon: <Table2 className="h-3.5 w-3.5" /> },
  { key: 'targets', label: '目标表', icon: <Database className="h-3.5 w-3.5" /> },
  { key: 'images', label: '商品图片', icon: <Images className="h-3.5 w-3.5" /> },
  { key: 'data', label: '数据下载', icon: <Download className="h-3.5 w-3.5" /> },
];

type SalesCheck = {
  date:string; currency:string; product_amount:number; order_amount:number|null; checked_at:string;
  detail:{ shops:{sid:string;shop:string;product:number|null;orders:number|null;product_residual?:number;orders_residual?:number}[]; unknown:number; residual:number|null };
};
function SalesAudit({checks,token}:{checks: SalesCheck[]|null;token:string}) {
  type Item={asin:string;product:number|null;orders:number|null};
  const [detail,setDetail]=useState<{id:string;rows:Item[];message:string}>();
  const request=React.useRef<AbortController|null>(null);
  useEffect(()=>{setDetail(undefined);return ()=>request.current?.abort()},[checks,token]);
  async function inspect(c:SalesCheck,sid:string){
    request.current?.abort();
    const id=[c.date,c.checked_at,sid].join('|');
    if(detail?.id===id){setDetail(undefined);return}
    const controller=request.current=new AbortController();
    setDetail({id,rows:[],message:'读取中…'});
    try{
      const query=new URLSearchParams({from:c.date,to:c.date,batch:c.checked_at,sid});
      const response=await fetch('/api/coverage?'+query,{headers:{Authorization:'Bearer '+token},signal:controller.signal});
      const result=await response.json();
      if(!response.ok||!Array.isArray(result.rows))throw Error(result.message||'读取失败，请刷新后重试');
      if(!controller.signal.aborted)setDetail({id,rows:result.rows,message:result.rows.length?'差异与单侧记录':'无可下钻差异'});
    }catch(error){if(!controller.signal.aborted)setDetail({id,rows:[],message:String(error)})}
  }
  const fmt=(v:number|null)=>v==null?'—':Number(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const diff=(p:number|null,o:number|null)=>p==null||o==null?null:p-o;
  return <details className="my-3 text-xs">
    <summary className="cursor-pointer font-semibold">销售额跨表对账 · {checks==null?'读取失败，请核对表结构或权限':checks.length+' 天'}</summary>
    <p className="my-2">差额按产品表现减订单利润计算。缺记录或多店铺归属暂不分摊，差异原因待核。</p>
    {checks?.map(c=><details key={c.date} className="py-1">
      <summary className="cursor-pointer tabular-nums">{c.date} · {c.currency}　产品表现 {fmt(c.product_amount)}　订单利润 {fmt(c.order_amount)}　差额 {fmt(diff(c.product_amount,c.order_amount))}</summary>
      <p className="my-2">批次 {c.checked_at} · 待核明细 {c.detail.unknown} 条 · 订单利润未分配及尾差 {fmt(c.detail.residual)}</p>
      <div className="overflow-auto max-h-64"><table className="w-full text-right tabular-nums"><thead><tr><th className="text-left">店铺 / ID</th><th>产品表现</th><th>订单利润</th><th>差额</th></tr></thead>
        <tbody>{c.detail.shops.map(g=>{
          const active=detail?.id===[c.date,c.checked_at,g.sid].join('|');
          return <React.Fragment key={g.sid}>
            <tr><td className="text-left"><button type="button" disabled={!g.sid} aria-expanded={active} className="underline" onClick={()=>void inspect(c,g.sid)}>{g.shop} / {g.sid||'待核'}</button></td>
              <td>{fmt(g.product)}</td><td>{fmt(g.orders)}</td><td>{fmt(diff(g.product,g.orders))}</td></tr>
            {active&&<><tr><td colSpan={4} className="text-left py-2">{detail.message} · 未分到 ASIN 的产品表现 {fmt(g.product_residual)} / 订单利润 {fmt(g.orders_residual)}</td></tr>
              {detail.rows.map(r=><tr key={r.asin}><td className="text-left pl-4">{r.asin}</td><td>{fmt(r.product)}</td><td>{fmt(r.orders)}</td><td>{fmt(diff(r.product,r.orders))}</td></tr>)}</>}
          </React.Fragment>
        })}</tbody>
      </table></div>
    </details>)}
  </details>;
}
type CoverageDay = { date: string; rows: number; sales_amount: number; gross_profit: number; updated_at: string; diff_ratio?: number | null };
type DayStatus = 'ok' | 'empty' | 'missing' | 'anomaly' | 'watch';
type CalendarCell = { date: string; day: number; status: DayStatus; info?: CoverageDay } | null;

export const CloudAdminPanel: React.FC<{ onClose: () => void; onTargetsUpdated?: () => void; initialTab?: Tab }> = ({ onClose, onTargetsUpdated, initialTab }) => {
  useEscClose(true, onClose);
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) || '');
  const [password, setPassword] = useState('');
  const [data, setData] = useState<AdminData | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab || 'overview');
  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [targetFile, setTargetFile] = useState<File | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [progress, setProgress] = useState('');
  /** 图片上传是模块级任务：关掉面板也会继续，这里只是订阅它的状态 */
  const [uploadState, setUploadState] = useState(getImageUploadState());
  useEffect(() => subscribeImageUpload(setUploadState), []);
  /** 图片表体检结果：用来判断"图片为什么不显示"是没数据还是没匹配 */
  const [imageStats, setImageStats] = useState<{ total: number; with_asin: number; last_import: string | null } | null>(null);
  const [imageStatsError, setImageStatsError] = useState('');
  const uploadBusy = uploadState.status === 'parsing' || uploadState.status === 'uploading' || uploadState.status === 'activating';
  useEffect(() => {
    if (tab !== 'images' || !token) return;
    setImageStatsError('');
    void (async () => {
      try {
        const result = await request('POST', { action: 'images_stats' }) as { stats?: { total: number; with_asin: number; last_import: string | null } };
        setImageStats(result?.stats || null);
      } catch (error) {
        setImageStats(null);
        setImageStatsError(String(error instanceof Error ? error.message : error));
      }
    })();
  }, [tab, token, uploadState.status]);

  useEffect(() => {
    if (uploadState.status !== 'done') return;
    void (async () => {
      try { setData(await request('GET') as AdminData); } catch { /* 忽略：面板下次打开会重新拉 */ }
    })();
  }, [uploadState.status]);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exportMode, setExportMode] = useState<'day' | 'range'>('range');
  /** 日明细 / 按月汇总 */
  const [exportGranularity, setExportGranularity] = useState<'day' | 'month'>('day');
  const [draft, setDraft] = useState<Record<string, { export_label: string; lingxing_field: string }>>({});
  const [query, setQuery] = useState('');
  // 数据质量
  const [qualityDays, setQualityDays] = useState<30 | 90 | 400>(90);
  const [coverage, setCoverage] = useState<{ from: string; to: string; days: CoverageDay[]; sales:SalesCheck[]|null } | null>(null);
  const [coverageBusy, setCoverageBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  useEffect(() => {
    if (exportFrom) return;
    const today = localDate(new Date());
    setExportFrom(today);
    setExportTo(today);
  }, [exportFrom]);

  const request = async (method: 'GET' | 'POST', body?: object, requestedDate = date) => {
    const response = await fetch(`/api/admin${method === 'GET' && requestedDate ? `?date=${encodeURIComponent(requestedDate)}` : ''}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      sessionStorage.removeItem(TOKEN_KEY);
      setToken('');
      throw new Error('管理密码不正确');
    }
    if (!response.ok) throw new Error(result.message || `请求失败：${response.status}`);
    return result;
  };

  const load = async (requestedDate = date) => {
    setBusy(true);
    try {
      const result = await request('GET', undefined, requestedDate) as AdminData;
      setData(result);
      setMessage('');
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { if (token) void load(); }, [token]);

  /** 服务端数据回来后刷新映射草稿；保存后也会走一遍，等于「已保存」的确认 */
  useEffect(() => {
    if (!data) return;
    const next: Record<string, { export_label: string; lingxing_field: string }> = {};
    for (const item of FIELD_MAPPINGS) {
      const row = data.fieldMappings.find(saved => saved.web_field === item.web_field);
      next[item.web_field] = { export_label: row?.export_label ?? item.export_label, lingxing_field: row?.lingxing_field ?? item.lingxing_field };
    }
    setDraft(next);
  }, [data]);

  const exportLabels = useMemo<ExportLabels>(() => {
    const labels: ExportLabels = {};
    for (const item of data?.fieldMappings || []) labels[item.web_field] = item.export_label;
    return labels;
  }, [data]);

  const save = async (body: object, success: string) => {
    setBusy(true);
    try {
      await request('POST', body);
      const refreshed = await request('GET') as AdminData;
      setData(refreshed);
      setMessage(success);
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setBusy(false);
    }
  };

  const uploadTargets = async () => {
    if (!targetFile) return;
    setBusy(true);
    setMessage('');
    setProgress('正在解析目标表…');
    try {
      const parsed = await parseTargetData(targetFile);
      if (!parsed.debug.mappedColumns.child_asin || !parsed.debug.mappedColumns.wide_format_indicator) {
        throw new Error('目标表缺少“子ASIN”或横向月份目标列，请使用提供的目标表格式');
      }
      const rows = enrichTargetData(parsed.data, []).filter(row =>
        [row.sales_quantity_target, row.sales_amount_target, row.gross_profit_target, row.ad_spend_target].some(value => Number(value) !== 0),
      );
      if (!rows.length) throw new Error('目标表中没有非零目标数据');
      // 覆盖率摘要：上传时就算好，后台直接存，不用再扫几十万行
      const shopSet = new Set(rows.map(row => `${row.country || ''}|${row.shop_name || ''}`));
      const asinSet = new Set(rows.map(row => row.child_asin).filter(Boolean));
      const months = [...new Set(rows.map(row => row.month))].sort();
      const monthLabel = months.length ? `${months[0]} ~ ${months[months.length - 1]}` : '';
      const started = await request('POST', {
        action: 'targets_start',
        source_filename: targetFile.name,
        expected_rows: rows.length,
        covered_shops: shopSet.size,
        covered_asins: asinSet.size,
        months: monthLabel,
      }) as { import_id: string };
      const size = 400;
      for (let offset = 0; offset < rows.length; offset += size) {
        await request('POST', {
          action: 'targets_batch', import_id: started.import_id,
          rows: rows.slice(offset, offset + size).map((payload, index) => ({ row_no: offset + index, payload })),
        });
        setProgress(`已上传 ${Math.min(offset + size, rows.length)} / ${rows.length} 行`);
      }
      await request('POST', { action: 'targets_activate', import_id: started.import_id });
      const refreshed = await request('GET') as AdminData;
      setData(refreshed);
      setTargetFile(null);
      setProgress('');
      setMessage(`目标表已保存：${rows.length} 行，覆盖 ${shopSet.size} 个店铺 / ${asinSet.size} 个 ASIN${monthLabel ? `（${monthLabel}）` : ''}。`);
      onTargetsUpdated?.();
    } catch (error) {
      setProgress('');
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setBusy(false);
    }
  };

  /** 商品图片表：交给后台任务跑，关掉面板也会继续 */
  const uploadImages = () => {
    if (!imageFile) return;
    void startImageUpload(imageFile, request).then(started => {
      if (started) setImageFile(null);
    });
  };

  /** 服务端单次最多 31 天，按 31 天窗口切片后逐段拉取 */
  const buildChunks = (from: string, to: string) => {
    const chunks: { from: string; to: string }[] = [];
    let cursor = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    while (cursor.getTime() <= end.getTime()) {
      const chunkEnd = new Date(cursor);
      chunkEnd.setDate(chunkEnd.getDate() + 30);
      if (chunkEnd.getTime() > end.getTime()) chunkEnd.setTime(end.getTime());
      chunks.push({ from: localDate(cursor), to: localDate(chunkEnd) });
      cursor = new Date(chunkEnd);
      cursor.setDate(cursor.getDate() + 1);
    }
    return chunks;
  };

  const fetchRangeRows = async (from: string, to: string, granularity: 'day' | 'month') => {
    const rows: Record<string, unknown>[] = [];
    let offset = 0;
    for (let page = 0; page < 501; page++) {
      const suffix = granularity === 'month' ? '&granularity=month' : '';
      const response = await fetch(`/api/export?from=${from}&to=${to}&offset=${offset}${suffix}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || `下载失败：${response.status}`);
      rows.push(...(result.rows as Record<string, unknown>[]));
      if (result.nextOffset === null) return rows;
      offset = result.nextOffset;
    }
    throw new Error('单段数据量超过下载上限，请缩短日期范围');
  };

  const downloadDaily = async (format: 'csv' | 'xlsx') => {
    const from = exportFrom;
    const to = exportGranularity === 'month' ? (exportTo || exportFrom) : exportMode === 'day' ? exportFrom : exportTo;
    if (!from || !to || from > to) {
      setMessage('请先选择有效的下载日期');
      return;
    }
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
    const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7))) + 1;
    if (exportGranularity === 'month' && months > 60) {
      setMessage('按月汇总单次最多 60 个月');
      return;
    }
    if (format === 'xlsx' && exportGranularity === 'day' && days > 92) {
      setMessage('Excel 单次最多 92 天（约 8 万行）；更长的区间请用 CSV');
      return;
    }
    setBusy(true);
    setMessage('');
    setProgress(exportGranularity === 'month' ? '正在准备月度汇总…' : '正在准备每日明细…');
    try {
      const chunks = exportGranularity === 'month' ? [{ from, to }] : buildChunks(from, to);
      const fileBase = exportGranularity === 'month'
        ? `亚马逊月度汇总_${from.slice(0, 7)}_${to.slice(0, 7)}`
        : days === 1 ? `亚马逊每日业绩_${from}` : `亚马逊每日业绩_${from}_${to}`;
      const scope = exportGranularity === 'month' ? `${months} 个月` : `${days} 天`;

      if (format === 'csv') {
        const parts: BlobPart[] = ['\uFEFF', dailyCsvHeader(exportLabels)];
        let count = 0;
        for (let i = 0; i < chunks.length; i++) {
          const rows = await fetchRangeRows(chunks[i].from, chunks[i].to, exportGranularity);
          parts.push(dailyCsvRows(rows));
          count += rows.length;
          setProgress(`已读取 ${count} 行（第 ${i + 1}/${chunks.length} 段）…`);
        }
        const url = URL.createObjectURL(new Blob(parts, { type: 'text/csv;charset=utf-8' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${fileBase}.csv`;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMessage(`已下载 ${count} 行（${scope}）。`);
      } else {
        const all: Record<string, unknown>[] = [];
        for (let i = 0; i < chunks.length; i++) {
          const rows = await fetchRangeRows(chunks[i].from, chunks[i].to, exportGranularity);
          all.push(...rows);
          setProgress(`已读取 ${all.length} 行（第 ${i + 1}/${chunks.length} 段）…`);
        }
        const XLSX = await import('xlsx');
        const worksheet = XLSX.utils.aoa_to_sheet(dailyExportMatrix(all, exportLabels));
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, exportGranularity === 'month' ? '月度汇总' : '每日明细');
        XLSX.writeFile(workbook, `${fileBase}.xlsx`);
        setMessage(`已下载 ${all.length} 行（${scope}）。`);
      }
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setProgress('');
      setBusy(false);
    }
  };

  /* ---------------- 数据质量：按天覆盖 + 一键补数 ---------------- */

  const loadCoverage = async (range: number) => {
    const to = localDate(new Date());
    const start = new Date();
    start.setDate(start.getDate() - (range - 1));
    const from = localDate(start);
    setCoverageBusy(true);
    try {
      const response = await fetch(`/api/coverage?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${token}` } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || `读取失败：${response.status}`);
      setCoverage({ from: result.from ?? from, to: result.to ?? to, days: result.days ?? [], sales:result.sales??null });
      setSelected(new Set());
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setCoverageBusy(false);
    }
  };

  useEffect(() => {
    if (tab === 'quality' && token) void loadCoverage(qualityDays);
  }, [tab, qualityDays, token]);

  const coverageMap = useMemo(() => new Map((coverage?.days || []).map(day => [day.date, day])), [coverage]);

  /** 基准值：有数据的日子的销售额/行数中位数，用来识别「明显掉下来」的异常日 */
  const baseline = useMemo(() => {
    const valid = (coverage?.days || []).filter(day => Number(day.rows) > 0);
    const median = (values: number[]) => {
      if (!values.length) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    return {
      sales: median(valid.map(day => Number(day.sales_amount))),
      rows: median(valid.map(day => Number(day.rows))),
    };
  }, [coverage]);

  /**
   * 异常判定分两类——这是之前最容易被误解的地方：
   *   数据异常（红）：与领星对账差异 >2%、行数明显偏少 → 数据本身有问题，补数有意义
   *   经营异常（紫）：亏损日、销售额骤降 → 数据是对的，属于业务问题，补数不会变
   */
  const anomalyReasons = (info: CoverageDay | undefined): { data: string[]; business: string[] } => {
    if (!info) return { data: [], business: [] };
    const data: string[] = [];
    const business: string[] = [];
    const sales = Number(info.sales_amount);
    const profit = Number(info.gross_profit);
    const rows = Number(info.rows);
    if (info.diff_ratio !== null && info.diff_ratio !== undefined && Math.abs(Number(info.diff_ratio)) > 0.02) {
      data.push(`与领星毛利差异 ${(Number(info.diff_ratio) * 100).toFixed(1)}%`);
    }
    if (baseline.rows > 0 && rows > 0 && rows < baseline.rows * 0.5) {
      data.push(`行数仅为中位数的 ${((rows / baseline.rows) * 100).toFixed(0)}%`);
    }
    if (sales > 0 && profit < 0 && profit / sales < -0.1) {
      business.push(`当日亏损（毛利率 ${((profit / sales) * 100).toFixed(0)}%）`);
    }
    if (baseline.sales > 0 && sales > 0 && sales < baseline.sales * 0.4) {
      business.push(`销售额仅为中位数的 ${((sales / baseline.sales) * 100).toFixed(0)}%`);
    }
    return { data, business };
  };

  const calendar = useMemo<{ key: string; label: string; cells: CalendarCell[] }[]>(() => {
    if (!coverage) return [];
    const out: { key: string; label: string; cells: CalendarCell[] }[] = [];
    const end = new Date(`${coverage.to}T00:00:00`);
    let cursor = new Date(new Date(`${coverage.from}T00:00:00`).getFullYear(), new Date(`${coverage.from}T00:00:00`).getMonth(), 1);
    while (cursor <= end) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth();
      const lead = new Date(year, month, 1).getDay();
      const dim = new Date(year, month + 1, 0).getDate();
      const cells: CalendarCell[] = Array.from({ length: lead }, () => null);
      for (let day = 1; day <= dim; day++) {
        const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (date < coverage.from || date > coverage.to) { cells.push(null); continue; }
        const info = coverageMap.get(date);
        const reasons = anomalyReasons(info);
        const status: DayStatus = !info
          ? 'missing'
          : Number(info.sales_amount) === 0
            ? 'empty'
            : reasons.data.length
              ? 'anomaly'
              : reasons.business.length
                ? 'watch'
                : 'ok';
        cells.push({ date, day, status, info });
      }
      out.push({ key: `${year}-${month}`, label: `${year} 年 ${month + 1} 月`, cells });
      cursor = new Date(year, month + 1, 1);
    }
    return out;
  }, [coverage, coverageMap, baseline]);

  const counts = useMemo(() => {
    let ok = 0;
    let empty = 0;
    let anomaly = 0;
    let watch = 0;
    const missingDates: string[] = [];
    for (const month of calendar) {
      for (const cell of month.cells) {
        if (!cell) continue;
        if (cell.status === 'ok') ok += 1;
        else if (cell.status === 'empty') empty += 1;
        else if (cell.status === 'anomaly') anomaly += 1;
        else if (cell.status === 'watch') watch += 1;
        else missingDates.push(cell.date);
      }
    }
    return { ok, empty, anomaly, watch, missing: missingDates.length, missingDates };
  }, [calendar]);

  const toggleDate = (date: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(date)) next.delete(date);
    else next.add(date);
    return next;
  });

  const dispatchBackfill = async (dates: string[]) => {
    if (!dates.length) {
      setMessage('先选择要补的日期');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/backfill', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dates }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || `触发失败：${response.status}`);
      setMessage(result.queued
        ? `已加入补数队列（${result.count} 天：${result.from} ~ ${result.to}），后台任务会在 10 分钟内开始；跑完刷新这页即可看到新状态。`
        : `已提交 ${result.count} 天的补数任务（${result.from} ~ ${result.to}）。跑完后刷新这页即可看到新状态。`);
      setSelected(new Set());
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setBusy(false);
    }
  };

  const selectedList = [...selected].sort();

  const dayClass = (status: DayStatus, active: boolean) => {
    const tone = status === 'ok'
      ? 'bg-emerald-50 text-emerald-700 ring-emerald-100 hover:ring-emerald-300'
      : status === 'empty'
        ? 'bg-amber-50 text-amber-700 ring-amber-100 hover:ring-amber-300'
        : status === 'anomaly'
          ? 'bg-rose-50 text-rose-700 ring-rose-100 hover:ring-rose-300'
          : status === 'watch'
            ? 'bg-violet-50 text-violet-700 ring-violet-100 hover:ring-violet-300'
            : 'bg-slate-50 text-slate-400 ring-slate-200 hover:ring-slate-300';
    return `relative h-9 rounded-lg text-[11px] font-medium ring-1 transition ${tone} ${active ? 'ring-2 ring-slate-900' : ''}`;
  };

  const cardClass = 'rounded-2xl border border-slate-100 bg-white p-4';
  const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100';
  const primaryClass = 'inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40';
  const ghostClass = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900 disabled:opacity-40';
  const sectionTitle = 'text-[13px] font-semibold text-slate-800';
  const sectionHint = 'mt-1 text-[11px] leading-relaxed text-slate-400';

  const statusPill = (status: string) => (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${status === 'ok' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/70' : 'bg-rose-50 text-rose-700 ring-rose-200/70'}`}>
      {status === 'ok' ? '成功' : '失败'}
    </span>
  );

  const latestRun = data?.runs?.[0];

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="云端数据管理">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-slate-50 shadow-2xl ring-1 ring-slate-900/5">
        <header className="flex items-center justify-between gap-4 border-b border-slate-100 bg-white px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold tracking-tight text-slate-900">云端数据</h2>
            {latestRun && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-100">
                <span className={`h-1.5 w-1.5 rounded-full ${latestRun.status === 'ok' ? 'bg-emerald-500' : latestRun.status === 'failed' ? 'bg-rose-500' : 'bg-sky-500'}`} />
                {new Date(latestRun.started_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </header>

        {!token ? (
          <form className="mx-auto w-full max-w-sm space-y-3 px-6 py-12" onSubmit={event => { event.preventDefault(); const value = password.trim(); if (value) { sessionStorage.setItem(TOKEN_KEY, value); setToken(value); setPassword(''); } }}>
            <p className="text-sm text-slate-600">输入单独的管理密码。它与看板只读密码不同。</p>
            <input className={inputClass} type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="管理密码" aria-label="管理密码" />
            <button className={`${primaryClass} w-full justify-center`} type="submit">进入</button>
            {message && <p className="text-sm text-rose-600" role="alert">{message}</p>}
          </form>
        ) : <>
          <nav className="flex flex-wrap items-center gap-1 border-b border-slate-200/70 bg-white px-4 py-2">
            {TABS.map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ${tab === item.key ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2">
              <button className={ghostClass} onClick={() => void load()} disabled={busy}><RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />刷新</button>
              <button className={ghostClass} onClick={() => { sessionStorage.removeItem(TOKEN_KEY); setToken(''); setData(null); setCoverage(null); }}>退出</button>
            </div>
          </nav>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
            {message && <p className="rounded-xl border border-sky-100 bg-sky-50 px-4 py-2.5 text-xs text-sky-900" role="status">{message}</p>}
            {progress && <p className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600" role="status">{progress}</p>}
            {!data ? <p className="p-8 text-center text-sm text-slate-500">{busy ? '正在读取云端配置…' : '暂无数据，请检查数据库配置。'}</p> : <>

              {tab === 'overview' && <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <section className={cardClass}>
                    <h3 className={sectionTitle}>自动同步</h3>
                    
                    <div className="mt-4 space-y-4">
                      <label className="flex items-center justify-between gap-3 text-sm text-slate-700">
                        <span>启用每日自动同步</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={data.settings?.enabled ?? true}
                          onClick={() => setData({ ...data, settings: { enabled: !(data.settings?.enabled ?? true), lookback_days: data.settings?.lookback_days ?? 3 } })}
                          className={`relative h-6 w-11 rounded-full transition ${(data.settings?.enabled ?? true) ? 'bg-emerald-500' : 'bg-slate-300'}`}
                        >
                          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${(data.settings?.enabled ?? true) ? 'left-[22px]' : 'left-0.5'}`} />
                        </button>
                      </label>
                      <label className="flex items-center justify-between gap-3 text-sm text-slate-700">
                        <span>每天回补最近</span>
                        <span className="flex items-center gap-2">
                          <input
                            className="w-16 rounded-lg border border-slate-200 px-2 py-1.5 text-center text-sm outline-none focus:border-sky-400"
                            type="number" min="1" max="14"
                            value={data.settings?.lookback_days ?? 3}
                            onChange={event => setData({ ...data, settings: { enabled: data.settings?.enabled ?? true, lookback_days: Number(event.target.value) } })}
                          />
                          <span className="text-xs text-slate-500">天</span>
                        </span>
                      </label>
                      <button className={`${primaryClass} w-full justify-center`} disabled={busy} onClick={() => save({ action: 'settings', ...data.settings }, '同步设置已保存')}>保存设置</button>
                    </div>
                  </section>

                  <section className={cardClass}>
                    <h3 className={sectionTitle}>数据现状</h3>
                    
                    <dl className="mt-4 space-y-3 text-sm">
                      <div className="flex items-center justify-between"><dt className="text-slate-500">最新数据日</dt><dd className="font-mono text-slate-900">{data.sampleDate || '—'}</dd></div>
                      <div className="flex items-center justify-between"><dt className="text-slate-500">最近状态</dt><dd>{latestRun ? statusPill(latestRun.status) : '—'}</dd></div>
                      <div className="flex items-center justify-between"><dt className="text-slate-500">最近写入行数</dt><dd className="font-mono text-slate-900">{latestRun?.rows_daily ?? '—'}</dd></div>
                    </dl>
                  </section>
                </div>

                <section className={cardClass}>
                  <h3 className={sectionTitle}>最近同步记录</h3>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] uppercase tracking-wide text-slate-400">
                        <tr><th className="py-2 pr-3 font-medium">开始时间</th><th className="py-2 pr-3 font-medium">数据日期</th><th className="py-2 pr-3 font-medium">状态</th><th className="py-2 font-medium">日明细行数</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.runs.map(run => (
                          <tr key={run.id} className="text-slate-700">
                            <td className="py-2.5 pr-3">{new Date(run.started_at).toLocaleString('zh-CN')}</td>
                            <td className="py-2.5 pr-3 font-mono">{run.range_from} ～ {run.range_to}</td>
                            <td className="py-2.5 pr-3">{statusPill(run.status)}</td>
                            <td className="py-2.5 font-mono">{run.rows_daily ?? 0}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!data.runs.length && <p className="py-6 text-center text-xs text-slate-400">尚无同步记录</p>}
                  </div>
                </section>
              </div>}

              {tab === 'quality' && <section className={cardClass}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className={sectionTitle}>数据质量</h3>
                    
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs">
                      {([30, 90, 400] as const).map(range => (
                        <button
                          key={range}
                          type="button"
                          onClick={() => setQualityDays(range)}
                          className={`rounded-lg px-2.5 py-1.5 font-medium transition ${qualityDays === range ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                          近 {range} 天
                        </button>
                      ))}
                    </div>
                    <button className={ghostClass} disabled={coverageBusy} onClick={() => void loadCoverage(qualityDays)}>
                      <RefreshCw className={`h-3.5 w-3.5 ${coverageBusy ? 'animate-spin' : ''}`} />刷新
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-100"><CheckCircle2 className="h-3 w-3" />正常 {counts.ok}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 ring-1 ring-rose-100" title="数据本身有问题：与领星对账差异过大、行数明显偏少"><AlertCircle className="h-3 w-3" />数据异常 {counts.anomaly}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-violet-700 ring-1 ring-violet-100" title="数据是对的，属于经营问题（亏损、掉量），补数不会变，请看经营雷达"><AlertCircle className="h-3 w-3" />经营异常 {counts.watch}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 ring-1 ring-amber-100"><AlertCircle className="h-3 w-3" />销售额为 0 {counts.empty}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">缺失 {counts.missing}</span>
                  <div className="ml-auto flex flex-wrap gap-2">
                    <button
                      className={primaryClass}
                      disabled={busy || selectedList.length === 0}
                      onClick={() => void dispatchBackfill(selectedList)}
                    >
                      {selectedList.length === 1 ? `补这一天（${selectedList[0]}）` : selectedList.length > 1 ? `补选中的 ${selectedList.length} 天` : '补选中的日期'}
                    </button>
                    <button
                      className={ghostClass}
                      disabled={busy || counts.missing === 0}
                      onClick={() => void dispatchBackfill(counts.missingDates)}
                    >
                      补齐缺失的 {counts.missing} 天
                    </button>
                  </div>
                </div>

                {coverageBusy && !coverage && <p className="py-10 text-center text-xs text-slate-400">正在读取每日覆盖…</p>}

                {coverage && <div className="mt-4">
                  <SalesAudit token={token} checks={coverage.sales}/>
                  <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] text-slate-400">
                    {['日', '一', '二', '三', '四', '五', '六'].map(label => <span key={label}>{label}</span>)}
                  </div>
                  <div className="max-h-[46vh] space-y-4 overflow-y-auto pr-1">
                    {calendar.map(month => (
                      <div key={month.key}>
                        <p className="mb-1.5 text-[11px] font-medium text-slate-400">{month.label}</p>
                        <div className="grid grid-cols-7 gap-1">
                          {month.cells.map((cell, index) => cell ? (
                            <button
                              key={cell.date}
                              type="button"
                              onClick={() => toggleDate(cell.date)}
                              className={dayClass(cell.status, selected.has(cell.date))}
                              title={cell.info
                                ? [
                                    `${cell.date} · ${cell.info.rows} 行 · 销售额 ${formatSalesProfitNumber(Number(cell.info.sales_amount))} · 毛利 ${formatSalesProfitNumber(Number(cell.info.gross_profit))}`,
                                    ...anomalyReasons(cell.info).data.map(reason => `⚠ 数据异常：${reason}`),
                                    ...anomalyReasons(cell.info).business.map(reason => `◆ 经营异常（数据正确）：${reason}`),
                                  ].join('\n')
                                : `${cell.date} · 云端无数据`}
                            >
                              {cell.day}
                            </button>
                          ) : <span key={`blank-${month.key}-${index}`} />)}
                        </div>
                      </div>
                    ))}
                  </div>
                  {!calendar.length && <p className="py-10 text-center text-xs text-slate-400">这个区间还没有任何数据</p>}
                </div>}
              </section>}

              {tab === 'fields' && <section className={cardClass}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className={sectionTitle}>字段映射（{FIELD_MAPPINGS.length} 个字段）</h3>
                    
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        className="w-44 rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-2.5 text-xs text-slate-700 outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                        placeholder="搜索字段 / 路径"
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        aria-label="搜索字段"
                      />
                    </div>
                    <button className={ghostClass} disabled={busy} onClick={() => save({ action: 'field_mapping_reset' }, '已全部恢复默认映射')}>
                      <RotateCcw className="h-3.5 w-3.5" />全部恢复默认
                    </button>
                  </div>
                </div>

                <div className="mt-5 max-h-[52vh] overflow-auto rounded-xl border border-slate-100">
                  {data.fieldMappingReady === false && (
                    <p className="sticky top-0 z-10 flex items-start gap-2 border-b border-amber-200/70 bg-amber-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-800">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      云端还没有字段映射表，下面是内置默认值。请先在 Supabase SQL Editor 执行 db/schema.sql（可重复执行），保存才会生效。
                    </p>
                  )}
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead className="sticky top-0 z-[5] bg-white text-[11px] uppercase tracking-wide text-slate-400 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                      <tr>
                        <th className="w-[26%] px-3 py-2.5 font-medium">下载表格字段名</th>
                        <th className="w-[20%] px-3 py-2.5 font-medium">Web 展示字段</th>
                        <th className="w-[38%] px-3 py-2.5 font-medium">领星字段名（路径）</th>
                        <th className="px-3 py-2.5 font-medium" />
                      </tr>
                    </thead>
                    <tbody>
                      {FIELD_GROUPS.map(group => {
                        const keyword = query.trim().toLowerCase();
                        const rows = FIELD_MAPPINGS.filter(item => item.group === group.key).filter(item => {
                          if (!keyword) return true;
                          const row = draft[item.web_field];
                          return [item.web_label, row?.export_label, row?.lingxing_field]
                            .filter(Boolean)
                            .some(text => String(text).toLowerCase().includes(keyword));
                        });
                        if (!rows.length) return null;
                        return (
                          <React.Fragment key={group.key}>
                            <tr className="bg-slate-50/80">
                              <td colSpan={4} className="px-3 py-1.5 text-[11px] font-semibold text-slate-500">{group.label}</td>
                            </tr>
                            {rows.map(item => {
                              const key = item.web_field;
                              const row = draft[key] || { export_label: item.export_label, lingxing_field: item.lingxing_field };
                              const saved = data.fieldMappings.find(entry => entry.web_field === key);
                              const changed = !saved || saved.export_label !== row.export_label || saved.lingxing_field !== row.lingxing_field;
                              return (
                                <tr key={key} className="border-t border-slate-100 align-middle hover:bg-slate-50/60">
                                  <td className="px-3 py-2">
                                    <input
                                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                                      value={row.export_label}
                                      onChange={event => setDraft(prev => ({ ...prev, [key]: { ...row, export_label: event.target.value } }))}
                                      aria-label={`${item.web_label} 的下载列名`}
                                    />
                                  </td>
                                  <td className="px-3 py-2">
                                    <div className="flex flex-col">
                                      <span className="font-medium text-slate-800">{item.web_label}</span>
                                      <span className="font-mono text-[10px] text-slate-400">{key}</span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2">
                                    <input
                                      className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 outline-none transition focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-100"
                                      value={row.lingxing_field}
                                      onChange={event => setDraft(prev => ({ ...prev, [key]: { ...row, lingxing_field: event.target.value } }))}
                                      spellCheck={false}
                                      aria-label={`${item.web_label} 的领星字段路径`}
                                    />
                                  </td>
                                  <td className="px-3 py-2">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        className={ghostClass}
                                        disabled={busy || !changed}
                                        onClick={() => save({ action: 'field_mapping', web_field: key, export_label: row.export_label, lingxing_field: row.lingxing_field }, `${item.web_label} 映射已保存`)}
                                      >
                                        <Save className="h-3.5 w-3.5" />保存
                                      </button>
                                      <button
                                        className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                                        disabled={busy}
                                        title="恢复该字段默认值"
                                        onClick={() => save({ action: 'field_mapping_reset', web_field: key }, `${item.web_label} 已恢复默认`)}
                                      >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-[11px] leading-relaxed text-slate-500">
                  路径写法：<code className="font-mono text-slate-700">brands[]</code> 取数组第一个非空值 ·
                  <code className="ml-1 font-mono text-slate-700">parent_asins[].parent_asin</code> 取子字段 ·
                  <code className="ml-1 font-mono text-slate-700">seller_store_countries[0].country</code> 指定下标 ·
                  <code className="ml-1 font-mono text-slate-700">price_list[].local_name@max(volume)</code> 取销量最大的一条 ·
                  <code className="ml-1 font-mono text-slate-700">categories[]@level(2)</code> 按分隔符取第 2 段。<br />
                  比率列（CVR、销量CVR、CTR、广告CVR、CPC、ROAS、ACOS、ACoAS、ASoAS、自然CVR）由分子分母现算，不参与映射；成本与广告金额自动取绝对值。
                </div>
              </section>}

              {tab === 'quality' && <section className={`${cardClass} mt-4`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className={sectionTitle}>补数任务</h3>
                    
                  </div>
                  <button className={ghostClass} disabled={busy} onClick={() => void load(date || data.sampleDate || '')}>刷新</button>
                </div>
                {(data.syncRequests || []).length ? (
                  <div className="mt-3 space-y-1.5">
                    {(data.syncRequests || []).map(item => (
                      <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2 text-[11px]">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                          item.status === 'done' ? 'bg-emerald-50 text-emerald-700'
                            : item.status === 'running' ? 'bg-sky-50 text-sky-700'
                              : item.status === 'failed' ? 'bg-rose-50 text-rose-700'
                                : 'bg-amber-50 text-amber-700'
                        }`}>
                          {item.status === 'done' ? '已完成' : item.status === 'running' ? '进行中' : item.status === 'failed' ? '失败' : '排队中'}
                        </span>
                        <span className="text-slate-600">
                          {item.dates.length} 天{Array.isArray(item.dates) && item.dates.length ? `（${item.dates[0]} ~ ${item.dates[item.dates.length - 1]}）` : ''}
                        </span>
                        <span className="text-slate-400">{new Date(item.created_at).toLocaleString('zh-CN', { hour12: false })}</span>
                        {item.note && <span className="text-rose-500">{item.note}</span>}
                        {item.status === 'failed' && (
                          <button
                            type="button"
                            className="ml-auto rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-sky-300 hover:text-sky-700"
                            onClick={() => void dispatchBackfill(item.dates)}
                          >
                            重新提交
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : <p className={`${sectionHint} mt-2`}>暂无补数记录。</p>}
              </section>}

              {tab === 'targets' && <div className="space-y-4">
                <section className={cardClass}>
                  <h3 className={sectionTitle}>当前生效的目标表</h3>
                  {data.targetImport ? (
                    <>
                      <p className={`${sectionHint} text-slate-700`}>{data.targetImport.source_filename} · {data.targetImport.expected_rows} 行 · {new Date(data.targetImport.activated_at).toLocaleString('zh-CN')} 上传</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
                          覆盖店铺 {data.targetImport.covered_shops ?? '—'}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
                          覆盖 ASIN {data.targetImport.covered_asins ?? '—'}
                        </span>
                        {data.targetImport.months && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
                            月份 {data.targetImport.months}
                          </span>
                        )}
                      </div>
                      <p className={`${sectionHint} mt-2`}>任何没有出现在目标表里的店铺 / ASIN，其达成率都会显示为空，而不是 0%。</p>
                    </>
                  ) : <p className={sectionHint}>尚未上传目标表。</p>}
                </section>
                <section className={cardClass}>
                  <h3 className={sectionTitle}>上传或替换</h3>
                  
                  <input className={`${inputClass} mt-4 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700`} type="file" accept=".xlsx,.xls,.csv" onChange={event => setTargetFile(event.target.files?.[0] || null)} />
                  <button className={`${primaryClass} mt-3`} disabled={busy || !targetFile} onClick={() => void uploadTargets()}>
                    <Upload className="h-3.5 w-3.5" />上传并启用
                  </button>
                </section>
              </div>}

              {tab === 'images' && <div className="space-y-4">
                <section className={cardClass}>
                  <h3 className={sectionTitle}>图片表体检</h3>
                  {imageStatsError ? (
                    <p className="mt-2 rounded-lg border border-rose-100 bg-rose-50 px-3 py-2 text-[11px] leading-relaxed text-rose-700">
                      {imageStatsError}
                    </p>
                  ) : imageStats ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-3">
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[10px] text-slate-400">图片行数</div>
                        <div className="text-sm font-semibold text-slate-800">{imageStats.total}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[10px] text-slate-400">已匹配 ASIN</div>
                        <div className={`text-sm font-semibold ${imageStats.with_asin > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{imageStats.with_asin}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <div className="text-[10px] text-slate-400">最近上传</div>
                        <div className="text-sm font-semibold text-slate-800">{imageStats.last_import ? new Date(imageStats.last_import).toLocaleDateString('zh-CN') : '—'}</div>
                      </div>
                      {imageStats.total > 0 && imageStats.with_asin === 0 && (
                        <p className="sm:col-span-3 text-[11px] text-amber-700">
                          图片存进去了，但一条都没匹配到 ASIN：点下方「重新匹配 ASIN」（需要先同步过订单利润，SKU↔ASIN 对照才有数据）。
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] text-slate-400">读取中…</p>
                  )}
                </section>

                <section className={cardClass}>
                  <h3 className={sectionTitle}>当前生效的图片表</h3>
                  {data.imageImport ? (
                    <p className={`${sectionHint} text-slate-700`}>
                      {data.imageImport.source_filename} · {data.imageImport.rows_count ?? data.imageImport.expected_rows} 行 · {new Date(data.imageImport.activated_at).toLocaleString('zh-CN')} 上传
                    </p>
                  ) : <p className={sectionHint}>还没有上传过图片表。上传后所有设备打开看板都会自动带上图片，不需要再传。</p>}
                </section>
                <section className={cardClass}>
                  <h3 className={sectionTitle}>上传或替换</h3>
                  
                  <input className={`${inputClass} mt-4 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700`} type="file" accept=".xlsx,.xls,.csv" onChange={event => setImageFile(event.target.files?.[0] || null)} />
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button className={primaryClass} disabled={uploadBusy || !imageFile} onClick={uploadImages}>
                      <Upload className="h-3.5 w-3.5" />{uploadBusy ? '后台上传中…' : '上传并启用'}
                    </button>
                    <button
                      className={ghostClass}
                      disabled={busy || !data.imageImport}
                      onClick={async () => {
                        setBusy(true); setMessage('');
                        try {
                          await request('POST', { action: 'images_relink' });
                          setData(await request('GET') as AdminData);
                          setMessage('已重新匹配 ASIN');
                        } catch (error) {
                          setMessage(String(error instanceof Error ? error.message : error));
                        } finally { setBusy(false); }
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />重新匹配 ASIN
                    </button>
                  </div>
                  {uploadState.status !== 'idle' && (
                    <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className={`h-1.5 w-1.5 rounded-full ${uploadState.status === 'error' ? 'bg-rose-500' : uploadState.status === 'done' ? 'bg-emerald-500' : 'bg-sky-500 animate-pulse'}`} />
                      <span>{uploadState.status === 'parsing' ? `解析中… ${uploadState.fileName}` : uploadState.status === 'uploading' ? `上传 ${uploadState.done} / ${uploadState.total}` : uploadState.status === 'activating' ? '正在启用…' : uploadState.status === 'done' ? `完成：${uploadState.message}` : `失败：${uploadState.message}`}</span>
                      {uploadState.status === 'uploading' && (
                        <span className="ml-auto h-1 w-24 overflow-hidden rounded-full bg-slate-100">
                          <span className="block h-full rounded-full bg-sky-500 transition-all" style={{ width: `${uploadState.total ? (uploadState.done / uploadState.total) * 100 : 0}%` }} />
                        </span>
                      )}
                    </div>
                  )}
                </section>
              </div>}

              {tab === 'data' && <div className="space-y-4">
                <section className={cardClass}>
                  <h3 className={sectionTitle}>抽查明细</h3>
                  
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input className={`${inputClass} w-auto`} type="date" value={date || data.sampleDate || ''} onChange={event => setDate(event.target.value)} />
                    <button className={primaryClass} disabled={busy} onClick={() => void load(date || data.sampleDate || '')}>查询</button>
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] uppercase tracking-wide text-slate-400">
                        <tr><th className="py-2 pr-3 font-medium">店铺</th><th className="py-2 pr-3 font-medium">ASIN</th><th className="py-2 pr-3 font-medium">品名</th><th className="py-2 pr-3 font-medium text-right">销售额</th><th className="py-2 pr-3 font-medium text-right">毛利</th><th className="py-2 font-medium text-right">广告花费</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.data.map(row => (
                          <tr key={`${row.date}|${row.sid}|${row.asin}`} className="text-slate-700">
                            <td className="py-2.5 pr-3">{row.shop_name}</td>
                            <td className="py-2.5 pr-3 font-mono text-[11px]">{row.asin}</td>
                            <td className="max-w-[240px] truncate py-2.5 pr-3">{row.product_name}</td>
                            <td className="py-2.5 pr-3 text-right font-mono">{formatSalesProfitNumber(Number(row.sales_amount))}</td>
                            <td className="py-2.5 pr-3 text-right font-mono">{formatSalesProfitNumber(Number(row.gross_profit))}</td>
                            <td className="py-2.5 text-right font-mono">{Number(row.ad_spend).toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!data.data.length && <p className="py-6 text-center text-xs text-slate-400">这一天没有明细</p>}
                  </div>
                </section>

                <section className={cardClass}>
                  <h3 className={sectionTitle}>下载明细</h3>
                  
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs">
                      {([['day', '日明细'], ['month', '按月汇总']] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => { setExportGranularity(value); if (value === 'month') setExportMode('range'); }}
                          className={`rounded-lg px-3 py-1.5 font-medium transition ${exportGranularity === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {exportGranularity === 'day' && (
                      <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs">
                        {([['day', '单日'], ['range', '时间段']] as const).map(([mode, label]) => (
                          <button key={mode} type="button" onClick={() => setExportMode(mode)} className={`rounded-lg px-3 py-1.5 font-medium transition ${exportMode === mode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{label}</button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input className={`${inputClass} w-auto`} type="date" value={exportFrom} onChange={event => setExportFrom(event.target.value)} aria-label={exportMode === 'day' ? '下载日期' : '下载起始日期'} />
                    {exportMode === 'range' && <><span className="text-xs text-slate-400">至</span><input className={`${inputClass} w-auto`} type="date" value={exportTo} onChange={event => setExportTo(event.target.value)} aria-label="下载结束日期" /></>}
                    <button className={primaryClass} disabled={busy} onClick={() => void downloadDaily('csv')}><Download className="h-3.5 w-3.5" />CSV</button>
                    <button className={ghostClass} disabled={busy} onClick={() => void downloadDaily('xlsx')}><Download className="h-3.5 w-3.5" />Excel</button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {([['昨天', 1], ['近7天', 7], ['近30天', 30], ['全部（2025-01-01 起）', 0]] as const).map(([label, nights]) => (
                      <button
                        key={label}
                        type="button"
                        className="rounded-lg px-2 py-1 text-[11px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                        onClick={() => {
                          const end = new Date();
                          end.setDate(end.getDate() - (nights === 1 ? 1 : 0));
                          const start = new Date(end);
                          if (nights === 0) {
                            setExportFrom('2025-01-01');
                            setExportTo(localDate(end));
                            setExportMode('range');
                          } else if (nights === 1) {
                            setExportFrom(localDate(end));
                            setExportMode('day');
                          } else {
                            start.setDate(end.getDate() - (nights - 1));
                            setExportFrom(localDate(start));
                            setExportTo(localDate(end));
                            setExportMode('range');
                          }
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </section>
              </div>}

            </>}
          </div>
        </>}
      </div>
    </div>
  );
};
