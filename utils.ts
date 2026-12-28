
import type { DataRow, TargetRow, FilterState, AggregatedData, InventoryRow, InventoryAggregated, ProductImageRow, PeriodMode } from './types';

/** SKU / 品名 → 图片链接 对照表（由用户上传的商品图片表构建） */
export interface ProductImageLookup {
    bySku: Map<string, string>;
    byProductName: Map<string, string>;
    /** 父 ASIN → 该父体下销量最高子体的 ASIN（用它的图代表父体） */
    byParent?: Map<string, string>;
    parentChild?: Map<string, string>;
}

/** 统一键：去空格、小写、全角转半角，便于品名/SKU 对齐 */
export const normImageKey = (s: string): string => {
    let t = s.trim().toLowerCase().replace(/\s+/g, ' ');
    t = t.replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    return t;
};

export const buildProductImageLookup = (rows: ProductImageRow[], salesRows: DataRow[] = []): ProductImageLookup => {
    const bySku = new Map<string, string>();
    const byProductName = new Map<string, string>();
    const ambiguousNames = new Set<string>();
    for (const row of rows) {
        const url = row.image_url?.trim();
        if (!url) continue;
        if (row.sku) bySku.set(normImageKey(row.sku), url);
        // 本地 SKU 与看板的 ASIN 不是一套编号：有 asin 时同时按 ASIN 建索引
        if (row.asin) bySku.set(normImageKey(row.asin), url);
        if (row.product_name) {
            const name = normImageKey(row.product_name);
            const previous = byProductName.get(name);
            if (previous && previous !== url) ambiguousNames.add(name);
            else byProductName.set(name, url);
        }
    }

    /**
     * 父 ASIN 没有自己的图：取该父体下**销量最高**的子 ASIN 的图来代表。
     * 这样列表按父体聚合时也有图，而不是一片占位符。
     */
    for (const name of ambiguousNames) byProductName.delete(name);
    const byParent = new Map<string, string>();
    const parentChild = new Map<string, string>();
    if (salesRows.length) {
        // 按父体累计销量，取合计最高的子体，避免某一天冲高就盖过真正的热销子体。
        const totals = new Map<string, Map<string, number>>();
        for (const row of salesRows) {
            const parent = row.parent_asin || '';
            const child = row.child_asin || '';
            if (!parent || !/^[A-Z0-9]{10}$/i.test(child) || normImageKey(parent) === normImageKey(child)) continue;
            const key = normImageKey(parent);
            const byChild = totals.get(key) || new Map<string, number>();
            const code = child.trim().toUpperCase();
            byChild.set(code, (byChild.get(code) || 0) + (Number(row.sales_quantity) || 0));
            totals.set(key, byChild);
        }
        for (const [parent, byChild] of totals) {
            let pick = '';
            let qty = -1;
            for (const [asin, n] of byChild) {
                if (n > qty) { pick = asin; qty = n; }
            }
            if (!pick) continue;
            parentChild.set(parent, pick);
            if (bySku.has(parent)) continue;
            const url = bySku.get(normImageKey(pick));
            if (url) byParent.set(parent, url);
        }
    }

    return { bySku, byProductName, byParent, parentChild };
};

/**
 * 亚马逊图床：只要有 ASIN 就能拼出主图，不需要上传任何图片表。
 * 实测 https://m.media-amazon.com/images/P/{ASIN}.01._SL160_.jpg 直接 200（image/jpeg）。
 * 少数变体/下架 ASIN 会 404，前端用 onError 兜底成占位块。
 */
export const amazonImageUrl = (asin: string | undefined | null, size: 60 | 160 | 500 = 160): string | null => {
    const code = String(asin || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(code)) return null;
    return `https://m.media-amazon.com/images/P/${code}.01._SL${size}_.jpg`;
};

/** 按 SKU/ASIN 优先，再按品名匹配图片；都没有时用 ASIN 拼亚马逊图床 */
export const resolveProductImage = (
    lookup: ProductImageLookup | null | undefined,
    opts: { sku?: string; asin?: string; productName?: string }
): string | null => {
    if (lookup) {
        const skuKeys = [opts.sku, opts.asin].filter(Boolean) as string[];
        for (const k of skuKeys) {
            const hit = lookup.bySku.get(normImageKey(k));
            if (hit) return hit;
        }
        // 父 ASIN 没有自己的主图：用本期销量最高的子体图，没有上传图时用该子体的亚马逊主图。
        if (opts.asin && lookup.parentChild) {
            const child = lookup.parentChild.get(normImageKey(opts.asin));
            if (child && normImageKey(child) !== normImageKey(opts.asin)) {
                const uploaded = lookup.bySku.get(normImageKey(child));
                if (uploaded) return uploaded;
                const childImage = amazonImageUrl(child);
                if (childImage) return childImage;
            }
        }
        if (opts.asin && lookup.byParent) {
            const parentHit = lookup.byParent.get(normImageKey(opts.asin));
            if (parentHit) return parentHit;
        }
        if (opts.productName) {
            const pn = normImageKey(opts.productName);
            if (pn && pn !== 'unknown' && pn !== '-') {
                const byName = lookup.byProductName.get(pn);
                if (byName) return byName;
                const bySkuAsName = lookup.bySku.get(pn);
                if (bySkuAsName) return bySkuAsName;
            }
        }
    }
    // 兜底：亚马逊图床（上传的对照表优先，其次按 ASIN 推断）
    return amazonImageUrl(opts.asin) || amazonImageUrl(opts.sku);
};

/** 从子表一行维度里解析图片（品名 / 子ASIN / 父ASIN 依次尝试） */
export const resolveProductImageFromDimensions = (
    lookup: ProductImageLookup | null | undefined,
    dimensions: Record<string, string>
): string | null => {
    if (!lookup) return null;
    return resolveProductImage(lookup, {
        productName: dimensions.product_name,
        sku: dimensions.child_asin,
        asin: dimensions.child_asin || dimensions.parent_asin,
    });
};

// --- Date Utilities ---

export const parseDate = (dateStr: string): Date => new Date(dateStr);

export const getDaysDiff = (start: Date, end: Date): number => {
  const diffTime = Math.abs(end.getTime() - start.getTime());
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1; // Inclusive
};

export const getDaysInMonth = (date: Date): number => {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
};

// Fixed: Use Local Time YYYY-MM-DD instead of UTC (toISOString) to prevent off-by-one errors
export const formatDate = (date: Date): string => {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const d = date.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
};

// --- 自然周（非 ISO）：周日起算；第 1 周为「含当年 1 月 1 日」的那一周（日～六）。例：2026 年第 15 周为 4.5–4.11，4.12 起为第 16 周。 ---

const MS_PER_DAY = 86400000;

/** 该日期所在「自然周」的周日 0 点（本地） */
export const startOfSundayWeekForDate = (d: Date): Date => {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - x.getDay());
    return x;
};

/** 某公历年的「第 1 周」起始周日（含 1 月 1 日的那一周的周日） */
export const firstSundayWeekOfCalendarYear = (year: number): Date => {
    return startOfSundayWeekForDate(new Date(year, 0, 1));
};

/** 判定日期属于哪一「周序号年」及第几周（周序号年与公历年在年末可能差 1） */
export const getBusinessWeekYearAndNumber = (d: Date): { weekYear: number; week: number } => {
    const sun = startOfSundayWeekForDate(d);
    const candidates = [d.getFullYear() - 1, d.getFullYear(), d.getFullYear() + 1];
    for (const tryY of candidates) {
        const fs = firstSundayWeekOfCalendarYear(tryY);
        const nf = firstSundayWeekOfCalendarYear(tryY + 1);
        if (sun.getTime() >= fs.getTime() && sun.getTime() < nf.getTime()) {
            const diff = Math.round((sun.getTime() - fs.getTime()) / MS_PER_DAY);
            return { weekYear: tryY, week: Math.floor(diff / 7) + 1 };
        }
    }
    const fs = firstSundayWeekOfCalendarYear(d.getFullYear());
    const diff = Math.round((sun.getTime() - fs.getTime()) / MS_PER_DAY);
    return { weekYear: d.getFullYear(), week: Math.max(1, Math.floor(diff / 7) + 1) };
};

/** 由 YYYY-MM-DD 得到周标签，如 2026-W15 */
export const formatBusinessWeekFromDateStr = (dateStr: string): string => {
    if (!dateStr || dateStr.length < 8) return 'Unknown';
    const p = dateStr.split('-').map(Number);
    const yy = p[0];
    const mm = p[1] || 1;
    const dd = p[2] || 1;
    const d = new Date(yy, mm - 1, dd);
    if (isNaN(d.getTime())) return 'Unknown';
    const { weekYear, week } = getBusinessWeekYearAndNumber(d);
    return `${weekYear}-W${String(week).padStart(2, '0')}`;
};

/* ------------------------------------------------------------------ *
 * 时间粒度：日 / 周 / 月
 * 三个粒度共用同一份日粒度行，聚合键与文案统一在这里生成，
 * 避免各组件各自写 `isWeekly ? ... : ...` 造成口径漂移。
 * ------------------------------------------------------------------ */

/** 行的聚合键：日 → 2026-10-23；周 → 2026-W43；月 → 2026-10 */
export const periodKeyOf = (dateStr: string, mode: PeriodMode): string => {
    if (!dateStr) return 'Unknown';
    if (mode === 'month') return dateStr.slice(0, 7);
    if (mode === 'week') return formatBusinessWeekFromDateStr(dateStr);
    return dateStr.slice(0, 10);
};

/** 量词：日 → 天；周 → 周；月 → 个月（「近12个月」读起来才顺） */
export const periodUnitLabel = (mode: PeriodMode): string => {
    if (mode === 'day') return '天';
    if (mode === 'week') return '周';
    return '个月';
};

/** 模式名：日度 / 周度 / 月度 */
export const periodModeName = (mode: PeriodMode): string => {
    if (mode === 'day') return '日度';
    if (mode === 'week') return '周度';
    return '月度';
};

/** 模式简称：日 / 周 / 月 */
export const periodModeShort = (mode: PeriodMode): string => {
    if (mode === 'day') return '日';
    if (mode === 'week') return '周';
    return '月';
};

/** 环比/同比标签：日环、周环、环（月度沿用旧文案） */
export const periodCompareLabel = (mode: PeriodMode, kind: 'mom' | 'yoy'): string => {
    if (mode === 'day') return kind === 'mom' ? '日环' : '日同';
    if (mode === 'week') return kind === 'mom' ? '周环' : '周同';
    return kind === 'mom' ? '环' : '同';
};

/** 某周序号年 + 周序号 → 该周周日～周六 */
export const getBusinessWeekRangeFromYearWeek = (weekYear: number, week: number): { start: Date; end: Date } => {    const first = firstSundayWeekOfCalendarYear(weekYear);
    const start = new Date(first);
    start.setDate(first.getDate() + (week - 1) * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { start, end };
};

/** 含指定日期的自然周（周日～周六） */
export const getBusinessWeekDateRange = (date: Date) => {
    const start = startOfSundayWeekForDate(date);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { start, end };
};

export const getBusinessWeekNumber = (d: Date): number => getBusinessWeekYearAndNumber(d).week;

/** @deprecated 历史命名：现为自然周（非 ISO），仍导出以免大范围改名 */
export const getISOWeekNumber = getBusinessWeekNumber;
export const getISOWeekDateRange = getBusinessWeekDateRange;

export const getCurrentWeekInfo = () => {
    const now = new Date();
    const { weekYear, week } = getBusinessWeekYearAndNumber(now);
    const { start, end } = getBusinessWeekDateRange(now);
    const fmt = (d: Date) => `${d.getMonth() + 1}.${d.getDate()}日`;
    const fmtCompact = (d: Date) => `${d.getMonth() + 1}.${d.getDate()}`;
    return {
        year: weekYear,
        week,
        rangeStr: `${fmt(start)}-${fmt(end)}`,
        rangeCompact: `${fmtCompact(start)}-${fmtCompact(end)}`
    };
};

export const isCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export const calculatePeriodDates = (startStr: string, endStr: string) => {
  // Use manual parsing to ensure we are working with Local Time midnight
  // Avoids new Date("YYYY-MM-DD") acting pulling standard UTC and shifting timezones
  const [sRaw, eRaw] = [startStr.split('-').map(Number), endStr.split('-').map(Number)];
  if (!isCalendarDate(startStr) || !isCalendarDate(endStr)) {
    // 非法输入兜底：回落到今天，避免 NaN 一路传下去
    const today = formatDate(new Date());
    return calculatePeriodDates(today, today);
  }
  let [sy, sm, sd] = sRaw;
  let [ey, em, ed] = eRaw;

  // 区间倒置（分享链接/手输）时先交换，避免 MoM / YoY 算出负数长度的对照区间
  if (sy * 10000 + sm * 100 + sd > ey * 10000 + em * 100 + ed) {
    [sy, ey] = [ey, sy];
    [sm, em] = [em, sm];
    [sd, ed] = [ed, sd];
  }

  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  
  // Smart Period Logic: Check if the selection is a "Full Natural Month" or "Multiple Full Months"
  // Criteria: Starts on Day 1 AND Ends on the last day of that month
  const endOfEndMonth = new Date(ey, em, 0).getDate();
  const isFullMonthSelection = sd === 1 && ed === endOfEndMonth;

  if (isFullMonthSelection) {
      // Calculate duration in months instead of milliseconds
      const monthsDuration = (ey - sy) * 12 + (em - sm) + 1;

      // --- Last Period (MoM) ---
      const lastStart = new Date(sy, sm - 1 - monthsDuration, 1);
      const lastEnd = new Date(lastStart.getFullYear(), lastStart.getMonth() + monthsDuration, 0);

      // --- Same Period Last Year (YoY) ---
      const yearStart = new Date(sy - 1, sm - 1, 1);
      const yearEnd = new Date(ey - 1, em, 0);

      return {
          current: { start, end },
          last: { start: lastStart, end: lastEnd },
          year: { start: yearStart, end: yearEnd },
      };
  }

  // --- Fallback: Arbitrary Range (Sliding Window) ---
  const durationDays = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);

  // Last Period: End date is Start - 1 day
  const prevPeriodEnd = new Date(start);
  prevPeriodEnd.setDate(start.getDate() - 1);
  const prevPeriodStart = new Date(prevPeriodEnd);
  prevPeriodStart.setDate(prevPeriodEnd.getDate() - durationDays);

  // YoY: Shift -1 Year
  const priorYear = (date: Date) => {
    const year = date.getFullYear() - 1;
    const month = date.getMonth();
    const day = Math.min(date.getDate(), new Date(year, month + 1, 0).getDate());
    return new Date(year, month, day);
  };
  const prevYearStart = priorYear(start);
  const prevYearEnd = priorYear(end);

  return {
    current: { start, end },
    last: { start: prevPeriodStart, end: prevPeriodEnd },
    year: { start: prevYearStart, end: prevYearEnd },
  };
};

/** 区间包含起止日。未知截止与尚未开始分别用 null 和 0。 */
export const getPeriodProgress = (start: Date, end: Date, cutoff?: string | null) => {
  if (!cutoff || !isCalendarDate(cutoff)) return { ratio: null, through: null };
  const dayIndex = (value: string) => Date.parse(value + 'T00:00:00Z') / 86400000;
  const first = dayIndex(formatDate(start));
  const last = dayIndex(formatDate(end));
  const covered = Math.min(last, dayIndex(cutoff));
  if (covered < first) return { ratio: 0, through: null };
  const through = covered === last ? end : new Date(cutoff + 'T00:00:00');
  return { ratio: (covered - first + 1) / (last - first + 1), through };
};

export const getAchievementRatio = (actual: number, target?: number | null): number | null =>
  typeof target === 'number' && target > 0 ? actual / target : null;

/** 比率指标距目标（百分点），如 actual=0.28 target=0.30 → "-2.0%" */
export const formatTargetGapPctPoints = (actual: number, target: number): string => {
  const gap = (actual - target) * 100;
  const sign = gap > 0 ? '+' : '';
  return `${sign}${gap.toFixed(1)}%`;
};

/** 按月汇总的目标桶（用于按天拆到周） */
export type MonthlyTargetBucket = {
  sales_quantity: number;
  sales_amount: number;
  gross_profit: number;
  ad_spend: number;
};

export const emptyMonthlyTargetBucket = (): MonthlyTargetBucket => ({
  sales_quantity: 0,
  sales_amount: 0,
  gross_profit: 0,
  ad_spend: 0,
});

const monthKeyFromDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

const daysInCalendarMonth = (year: number, monthIndex0: number) =>
  new Date(year, monthIndex0 + 1, 0).getDate();

/** 目标分摊取整：日/周目标直接四舍五入到整数，避免界面上出现长小数 */
const roundTarget = (value: number): number => Math.round(value);

/** 区间内每一天取「该自然月目标 ÷ 当月天数」再累加（跨月则分段） */
export const allocateTargetsForDateRange = (
  start: Date,
  end: Date,
  targetByMonth: Record<string, MonthlyTargetBucket>,
  round = true
): AggregatedData => {
  const agg = { ...initialAggregated };
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endTime = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  while (cursor.getTime() <= endTime) {
    const mk = monthKeyFromDate(cursor);
    const dim = daysInCalendarMonth(cursor.getFullYear(), cursor.getMonth());
    const tg = targetByMonth[mk] || emptyMonthlyTargetBucket();
    if (dim > 0) {
      agg.sales_quantity += tg.sales_quantity / dim;
      agg.sales_amount += tg.sales_amount / dim;
      agg.gross_profit += tg.gross_profit / dim;
      agg.ad_spend += tg.ad_spend / dim;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  // 日/周分摊会出现 32.2580645… 这种无限小数，按用户口径直接取整
  if (round) {
    agg.sales_quantity = roundTarget(agg.sales_quantity);
    agg.sales_amount = roundTarget(agg.sales_amount);
    agg.gross_profit = roundTarget(agg.gross_profit);
    agg.ad_spend = roundTarget(agg.ad_spend);
  }
  agg.gross_margin = agg.sales_amount > 0 ? agg.gross_profit / agg.sales_amount : 0;
  return agg;
};

/** 周度目标：按业务周键（如 2026-W28）从月目标按天拆分 */
export const allocateWeeklyTargetsFromMonths = (
  weekKey: string,
  targetByMonth: Record<string, MonthlyTargetBucket>
): AggregatedData => {
  const m = weekKey.match(/^(\d{4})-W(\d{1,2})$/i);
  if (!m) return { ...initialAggregated };
  const y = parseInt(m[1], 10);
  const w = parseInt(m[2], 10);
  const { start, end } = getBusinessWeekRangeFromYearWeek(y, w);
  return allocateTargetsForDateRange(start, end, targetByMonth);
};

/** 兼容趋势图旧字段名 {sq,sa,gp,ad} */
export const allocateWeeklyTargetsLegacy = (
  weekKey: string,
  targetByMonth: Record<string, { sq: number; sa: number; gp: number; ad: number }>
): { sq: number; sa: number; gp: number; ad: number } => {
  const mapped: Record<string, MonthlyTargetBucket> = {};
  Object.keys(targetByMonth).forEach((mk) => {
    const t = targetByMonth[mk];
    mapped[mk] = {
      sales_quantity: t.sq,
      sales_amount: t.sa,
      gross_profit: t.gp,
      ad_spend: t.ad,
    };
  });
  const a = allocateWeeklyTargetsFromMonths(weekKey, mapped);
  return {
    sq: a.sales_quantity,
    sa: a.sales_amount,
    gp: a.gross_profit,
    ad: a.ad_spend,
  };
};

/** 日度目标：按「YYYY-MM-DD」把当月月目标按天拆分（月目标 ÷ 当月天数） */
export const allocateDailyTargetsFromMonths = (
  dayKey: string,
  targetByMonth: Record<string, MonthlyTargetBucket>
): AggregatedData => {
  const match = dayKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return { ...initialAggregated };
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return allocateTargetsForDateRange(date, date, targetByMonth);
};

/** 日度目标（旧字段名 {sq,sa,gp,ad}），供趋势图使用 */
export const allocateDailyTargetsLegacy = (
  dayKey: string,
  targetByMonth: Record<string, { sq: number; sa: number; gp: number; ad: number }>
): { sq: number; sa: number; gp: number; ad: number } => {
  const mapped: Record<string, MonthlyTargetBucket> = {};
  Object.keys(targetByMonth).forEach((mk) => {
    const t = targetByMonth[mk];
    mapped[mk] = {
      sales_quantity: t.sq,
      sales_amount: t.sa,
      gross_profit: t.gp,
      ad_spend: t.ad,
    };
  });
  const a = allocateDailyTargetsFromMonths(dayKey, mapped);
  return {
    sq: a.sales_quantity,
    sa: a.sales_amount,
    gp: a.gross_profit,
    ad: a.ad_spend,
  };
};

const collectMonthsInRange = (start: Date, end: Date): Set<string> => {
  const set = new Set<string>();
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endTime = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  while (cursor.getTime() <= endTime) {
    set.add(monthKeyFromDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return set;
};

export const targetMatchesFilters = (t: TargetRow, filters: FilterState): boolean => {
  if (filters.countries.includes('__NONE__')) return false;
  if (filters.countries.length > 0 && !filters.countries.includes(t.country)) return false;

  if (!checkMultiValueMatch(t.brand, filters.brands)) return false;
  if (!checkMultiValueMatch(t.manager, filters.managers)) return false;
  if (!checkMultiValueMatch(t.shop_name, filters.shops)) return false;

  if (filters.subCategories.includes('__NONE__')) return false;
  if (filters.subCategories.length > 0 && !filters.subCategories.includes(t.sub_category)) return false;

  if (filters.parentAsins.includes('__NONE__')) return false;
  if (filters.parentAsins.length > 0 && !filters.parentAsins.includes(t.parent_asin)) return false;

  if (filters.childAsins.includes('__NONE__')) return false;
  if (filters.childAsins.length > 0 && !filters.childAsins.includes(t.child_asin)) return false;

  if (filters.productNames.includes('__NONE__')) return false;
  if (filters.productNames.length > 0) {
    if (!filters.productNames.includes(t.product_name)) return false;
  }
  if (!queryMatches({...t, asin: t.child_asin}, filters)) return false;

  return true;
};

/** 周度看板：当前筛选周的「周分摊月目标」 */
export const getWeeklyAllocatedTarget = (
  targets: TargetRow[],
  start: Date,
  end: Date,
  filters: FilterState,
  round = true
): AggregatedData => {
  const months = collectMonthsInRange(start, end);
  const byMonth: Record<string, MonthlyTargetBucket> = {};
  targets.forEach((t) => {
    if (!months.has(t.month)) return;
    if (!targetMatchesFilters(t, filters)) return;
    const cur = byMonth[t.month] || emptyMonthlyTargetBucket();
    cur.sales_quantity += t.sales_quantity_target;
    cur.sales_amount += t.sales_amount_target;
    cur.gross_profit += t.gross_profit_target;
    cur.ad_spend += t.ad_spend_target;
    byMonth[t.month] = cur;
  });
  return allocateTargetsForDateRange(start, end, byMonth, round);
};

/**
 * 日度看板：当前筛选日（或连续多日）的「日分摊月目标」。
 * 口径与周度完全一致——月目标 ÷ 当月天数，再按区间累加，跨月自动分段。
 */
export const getDailyAllocatedTarget = getWeeklyAllocatedTarget;

// --- Currency Utilities ---

const COUNTRY_CURRENCY_MAP: Record<string, { code: string, symbol: string, locale: string }> = {
    '美国': { code: 'USD', symbol: '$', locale: 'en-US' },
    'US': { code: 'USD', symbol: '$', locale: 'en-US' },
    '英国': { code: 'GBP', symbol: '£', locale: 'en-GB' },
    'UK': { code: 'GBP', symbol: '£', locale: 'en-GB' },
    '德国': { code: 'EUR', symbol: '€', locale: 'de-DE' },
    'DE': { code: 'EUR', symbol: '€', locale: 'de-DE' },
    '法国': { code: 'EUR', symbol: '€', locale: 'fr-FR' },
    'FR': { code: 'EUR', symbol: '€', locale: 'fr-FR' },
    '意大利': { code: 'EUR', symbol: '€', locale: 'it-IT' },
    'IT': { code: 'EUR', symbol: '€', locale: 'it-IT' },
    '西班牙': { code: 'EUR', symbol: '€', locale: 'es-ES' },
    'ES': { code: 'EUR', symbol: '€', locale: 'es-ES' },
    '加拿大': { code: 'CAD', symbol: 'C$', locale: 'en-CA' },
    'CA': { code: 'CAD', symbol: 'C$', locale: 'en-CA' },
    '墨西哥': { code: 'MXN', symbol: '$', locale: 'es-MX' },
    'MX': { code: 'MXN', symbol: '$', locale: 'es-MX' },
    '日本': { code: 'JPY', symbol: '¥', locale: 'ja-JP' },
    'JP': { code: 'JPY', symbol: '¥', locale: 'ja-JP' },
    '澳大利亚': { code: 'AUD', symbol: 'A$', locale: 'en-AU' },
    'AU': { code: 'AUD', symbol: 'A$', locale: 'en-AU' },
};

const getCurrencyInfo = (country: string = '美国') => {
    return COUNTRY_CURRENCY_MAP[country] || COUNTRY_CURRENCY_MAP['美国'];
};

export const getCurrencySymbol = (country: string = '美国'): string => {
    return getCurrencyInfo(country).symbol;
};

// --- Formatting ---
export const formatMoney = (amount: number | undefined, country: string = '美国'): string => {
    if (amount === undefined || amount === null) return getCurrencySymbol(country) + '0.00';
    const info = getCurrencyInfo(country);
    return new Intl.NumberFormat(info.locale, { style: 'currency', currency: info.code }).format(amount);
};

/** 毛利额、销售额：绝对值满 10 取整；小于 10 最多保留两位小数，避免小额被抹成 0 或 1。 */
export const salesProfitDigits = (amount: number): number =>
    Math.abs(amount) < 10 ? 2 : 0;

export const formatSalesProfitNumber = (amount: number): string =>
    new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: salesProfitDigits(amount),
    }).format(amount);

export const formatSalesProfitUsd = (amount: number, signed = false): string => {
    const sign = amount < 0 ? '−' : signed && amount > 0 ? '+' : '';
    return sign + '$' + formatSalesProfitNumber(Math.abs(amount));
};

export const formatMoneyNoDecimals = (amount: number | undefined, country: string = '美国'): string => {
    if (amount === undefined || amount === null) return getCurrencySymbol(country) + '0';
    const info = getCurrencyInfo(country);
    return new Intl.NumberFormat(info.locale, { 
        style: 'currency', 
        currency: info.code, 
        minimumFractionDigits: 0, 
        maximumFractionDigits: salesProfitDigits(amount)
    }).format(amount);
};

export const formatRMB = (amount: number | undefined): string => {
    if (amount === undefined || amount === null) return '¥0';
    return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(amount);
};

/** 库存成本沿用领星原币，不擅自标成美元或人民币。 */
export const formatInventoryCost = (amount: number | undefined): string => {
    if (amount === undefined || amount === null) return '—';
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(amount);
};

export const formatPrice = (amount: number | undefined, country: string = '美国'): string => {
    return formatMoney(amount, country);
};

export const formatNumber = (num: number | undefined): string => {
    if (num === undefined || num === null) return '0';
    // 计数类一律取整：日/周分摊目标不再出现 32.258 这种小数
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(num);
};

export const formatPercent = (num: number | undefined | null): string => {
    if (num === undefined || num === null) return '0.00%';
    return Number.isFinite(num) ? (num * 100).toFixed(2) + '%' : '—';
};

// --- Amazon Link Utilities ---

const MARKETPLACE_DOMAINS: Record<string, string> = {
    // North America
    'US': 'https://www.amazon.com',
    '美国': 'https://www.amazon.com',
    'USA': 'https://www.amazon.com',
    'CA': 'https://www.amazon.ca',
    'Canada': 'https://www.amazon.ca',
    '加拿大': 'https://www.amazon.ca',
    'MX': 'https://www.amazon.com.mx',
    'Mexico': 'https://www.amazon.com.mx',
    '墨西哥': 'https://www.amazon.com.mx',
    
    // Europe
    'UK': 'https://www.amazon.co.uk',
    '英国': 'https://www.amazon.co.uk',
    'GB': 'https://www.amazon.co.uk',
    'United Kingdom': 'https://www.amazon.co.uk',
    'DE': 'https://www.amazon.de',
    '德国': 'https://www.amazon.de',
    'Germany': 'https://www.amazon.de',
    'Deutschland': 'https://www.amazon.de',
    'FR': 'https://www.amazon.fr',
    '法国': 'https://www.amazon.fr',
    'France': 'https://www.amazon.fr',
    'IT': 'https://www.amazon.it',
    'Italy': 'https://www.amazon.it',
    '意大利': 'https://www.amazon.it',
    'ES': 'https://www.amazon.es',
    'Spain': 'https://www.amazon.es',
    '西班牙': 'https://www.amazon.es',
    'NL': 'https://www.amazon.nl',
    'Netherlands': 'https://www.amazon.nl',
    '荷兰': 'https://www.amazon.nl',
    'SE': 'https://www.amazon.se',
    'Sweden': 'https://www.amazon.se',
    '瑞典': 'https://www.amazon.se',
    'PL': 'https://www.amazon.pl',
    'Poland': 'https://www.amazon.pl',
    '波兰': 'https://www.amazon.pl',
    'BE': 'https://www.amazon.com.be',
    'Belgium': 'https://www.amazon.com.be',
    '比利时': 'https://www.amazon.com.be',
    'TR': 'https://www.amazon.com.tr',
    'Turkey': 'https://www.amazon.com.tr',
    '土耳其': 'https://www.amazon.com.tr',

    // APAC & Others (Just in case)
    'JP': 'https://www.amazon.co.jp',
    'Japan': 'https://www.amazon.co.jp',
    '日本': 'https://www.amazon.co.jp',
    'AU': 'https://www.amazon.com.au',
    'Australia': 'https://www.amazon.com.au',
    '澳大利亚': 'https://www.amazon.com.au',
    
    // Fallback
    'Unknown': 'https://www.amazon.com'
};

export const getAmazonProductLink = (asin: string, country: string = 'US'): string => {
    let domain = MARKETPLACE_DOMAINS['US']; 
    const countryKey = Object.keys(MARKETPLACE_DOMAINS).find(k => k.toLowerCase() === country.trim().toLowerCase());
    if (countryKey) {
        domain = MARKETPLACE_DOMAINS[countryKey];
    }
    return `${domain}/dp/${asin}`;
};


// --- Filtering ---

// Enhanced: Case Insensitive Matching for Filters
const checkMultiValueMatch = (rowValue: string, activeFilters: string[]): boolean => {
    if (activeFilters.includes('__NONE__')) return false; 
    if (activeFilters.length === 0) return true;
    if (!rowValue) return false;
    if (activeFilters.includes(rowValue)) return true;
    
    const parts = rowValue.split(/[,，/]/).map(s => s.trim().toLowerCase());
    return parts.some(part => activeFilters.some(f => f.toLowerCase() === part));
};

const rowCoverageEnd = (row: DataRow, cutoff: string, defaultGranularity: PeriodMode) => {
  const granularity = row.granularity ?? defaultGranularity;
  if (granularity === "day") return row.date;
  const start = new Date(row.date + "T00:00:00");
  const end = granularity === "month"
    ? new Date(start.getFullYear(), start.getMonth() + 1, 0)
    : new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  const naturalEnd = formatDate(end);
  return cutoff && cutoff < naturalEnd ? cutoff : naturalEnd;
};

export const rowWithinPeriod = (row: DataRow, period: { end: Date }, cutoff: string, granularity: PeriodMode): boolean => {
  const end = rowCoverageEnd(row, cutoff, granularity);
  return row.date <= end && end <= formatDate(period.end) && (!cutoff || row.date <= cutoff);
};

/** Check coverage before dimension filtering so a quiet product does not look like a missing sync day. */
export const hasPeriodCoverage = (rows: DataRow[], start: Date, end: Date, cutoff: string, granularity: PeriodMode): boolean => {
  const from = formatDate(start);
  const through = formatDate(end);
  const ends = new Map<string, string>();
  const seen=new Set<string>();
  for (const row of rows) {
    if (row.date < from || row.date > through) continue;
    const key=(row.granularity||granularity)+row.date;
    if(seen.has(key))continue;
    seen.add(key);
    const coveredEnd = rowCoverageEnd(row, cutoff, granularity);
    if (coveredEnd > through || coveredEnd < row.date) continue;
    if (coveredEnd > (ends.get(row.date) ?? "")) ends.set(row.date, coveredEnd);
  }
  const nextDay = (date: string) => new Date(Date.parse(date + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  let expected = from;
  for (const [first, last] of [...ends].sort(([a], [b]) => a.localeCompare(b))) {
    if (first > expected) return false;
    if (last >= expected) expected = nextDay(last);
  }
  return expected > through;
};

export type ScopedRow = Pick<DataRow,'country'|'shop_name'|'brand'|'manager'|'sub_category'|'parent_asin'|'child_asin'|'product_name'|'date'> & {asin?:string;sku?:string;msku?:string};
export const queryMatches = (row: {child_asin?:string;asin?:string;parent_asin?:string;product_name?:string;sku?:string;msku?:string}, filters: FilterState) => {
  const needle = (filters.query || '').trim().toLowerCase();
  if (!needle) return true;
  const field = filters.queryField || 'asin';
  const fuzzy = filters.queryFuzzy !== false;
  const values = field === 'parent' ? [row.parent_asin]
    : field === 'name' ? [row.product_name]
    : field === 'sku' ? [row.sku, row.msku]
    : [row.child_asin, row.asin];
  return values.some(value => {
    const text = String(value || '').trim().toLowerCase();
    return fuzzy ? text.includes(needle) : text === needle;
  });
};
export const filterData = (data: DataRow[], period: { start: Date; end: Date }, filters: FilterState) => filterScopedRows(data,period,filters);
export const filterScopedRows = <T extends ScopedRow>(data: T[], period: { start: Date; end: Date }, filters: FilterState): T[] => {
  const startDateStr = formatDate(period.start);
  const endDateStr = formatDate(period.end);

  return data.filter(row => {
    // 1. Date Filter
    if (row.date < startDateStr || row.date > endDateStr) return false;

    // 2. Dimension Filters with Multi-Value Support & Case Insensitivity
    if (filters.countries.includes('__NONE__')) return false;
    if (filters.countries.length > 0 && !filters.countries.includes(row.country)) return false;
    
    if (!checkMultiValueMatch(row.brand, filters.brands)) return false;
    if (!checkMultiValueMatch(row.manager, filters.managers)) return false;
    if (!checkMultiValueMatch(row.shop_name, filters.shops)) return false;
    
    if (filters.subCategories.includes('__NONE__')) return false;
    if (filters.subCategories.length > 0 && !filters.subCategories.includes(row.sub_category)) return false;
    
    if (filters.parentAsins.includes('__NONE__')) return false;
    if (filters.parentAsins.length > 0 && !filters.parentAsins.includes(row.parent_asin)) return false;
    
    if (filters.childAsins.includes('__NONE__')) return false;
    if (filters.childAsins.length > 0 && !filters.childAsins.includes(row.child_asin)) return false;
    
    if (filters.productNames.includes('__NONE__')) return false;
    if (filters.productNames.length > 0 && !filters.productNames.includes(row.product_name)) return false;
    if (!queryMatches(row, filters)) return false;
    
    return true;
  });
};

export const filterInventoryData = (data: InventoryRow[], filters: FilterState): InventoryRow[] => {
    return data.filter(row => {
        if (filters.countries.includes('__NONE__')) return false;
        if (!checkMultiValueMatch(row.country, filters.countries)) return false;
        
        // Use the Case Insensitive Matcher
        if (!checkMultiValueMatch(row.brand, filters.brands)) return false;
        if (!checkMultiValueMatch(row.manager, filters.managers)) return false;
        if (!checkMultiValueMatch(row.shop_name, filters.shops)) return false;
        
        if (filters.subCategories.includes('__NONE__')) return false;
        if (filters.subCategories.length > 0 && !filters.subCategories.includes(row.category_2)) return false;
        
        if (filters.parentAsins.includes('__NONE__')) return false;
        if (filters.parentAsins.length > 0 && !filters.parentAsins.includes(row.parent_asin)) return false;
        
        if (filters.childAsins.includes('__NONE__')) return false;
        if (filters.childAsins.length > 0 && !filters.childAsins.includes(row.asin)) return false;
        
        if (filters.productNames.includes('__NONE__')) return false;
        if (filters.productNames.length > 0 && !filters.productNames.includes(row.product_name)) return false;
        if (!queryMatches({...row, child_asin: row.asin}, filters)) return false;
        
        return true;
    });
};

// --- Enrichment Logic (Strict Mode: Do NOT map from Performance) ---
export const enrichTargetData = (targets: TargetRow[], performance: DataRow[]): TargetRow[] => {
    // NOTE: User explicitly requested to rely on Target Table data ONLY and not match against Performance table.
    
    return targets.map(t => {
        // Force 'All' to 'Unknown' to prevent invisible filter issues
        const cleanBrand = t.brand === 'All' ? 'Unknown' : (t.brand || 'Unknown');
        const cleanShop = t.shop_name === 'All' ? 'Unknown' : (t.shop_name || 'Unknown');
        const cleanManager = t.manager === 'All' ? 'Unknown' : (t.manager || 'Unknown');
        const cleanCountry = t.country === 'All' ? 'Unknown' : (t.country || 'Unknown');

        return {
            ...t,
            brand: cleanBrand,
            shop_name: cleanShop,
            country: cleanCountry,
            manager: cleanManager,
            parent_asin: t.parent_asin || 'Unknown',
            sub_category: t.sub_category || 'Unknown'
        };
    });
};

// --- Aggregation Constants ---

export const initialAggregated: AggregatedData = {
    sales_quantity: 0,
    sales_amount: 0,
    gross_profit: 0,
    fba_sellable_qty: 0,
    sessions: 0,
    first_mile_cost: 0,
    procurement_cost: 0,
    storage_fee: 0,
    fba_fee: 0,
    refund_cost: 0,
    platform_commission: 0,
    ad_spend: 0,
    ad_sales: 0,
    ad_orders: 0,
    sp_spend: 0,
    sp_sales: 0,
    sd_spend: 0,
    sd_sales: 0,
    sb_spend: 0,
    sb_sales: 0,
    sbv_spend: 0,
    sbv_sales: 0,
    impressions: 0,
    clicks: 0,
    natural_orders: 0,
    natural_clicks: 0,
    gross_margin: 0,
    avg_ticket: 0,
    review_count: 0,
    average_rating: 0,
    fba_international_fee: 0
};

export const initialInventoryAggregated: InventoryAggregated = {
    fba_total_qty: 0,
    fba_total_cost: 0,
    age_0_30_qty: 0,
    age_0_30_cost: 0,
    age_31_60_qty: 0,
    age_31_60_cost: 0,
    age_61_90_qty: 0,
    age_61_90_cost: 0,
    age_91_180_qty: 0,
    age_91_180_cost: 0,
    age_181_270_qty: 0,
    age_181_270_cost: 0,
    age_271_330_qty: 0,
    age_271_330_cost: 0,
    age_331_365_qty: 0,
    age_331_365_cost: 0,
    age_365_plus_qty: 0,
    age_365_plus_cost: 0,
    awd_total_qty: 0,
    awd_total_cost: 0
};

// --- Aggregation Logic ---

/**
 * 毛利修正：把 FBA 国际运费加回毛利。
 *
 * 背景：领星「订单利润」里，FBA 国际运费（shared_fba_international_inbound_fee）已经含在头程费用里，
 * 但计算毛利时又扣了一次，导致订单毛利偏低。勾选修正后，逐行把该费用的绝对值加回 gross_profit，
 * 后续所有聚合、趋势、达成率都会自动用修正后的值。
 */
export const applyFbaFeeCorrection = <T extends Pick<DataRow,'gross_profit'|'fba_international_fee'>>(rows: T[], enabled: boolean): T[] => {
    if (!enabled) return rows;
    return rows.map((row) => {
        const fee = Math.abs(Number(row.fba_international_fee) || 0);
        if (!fee) return row;
        return { ...row, gross_profit: Number(row.gross_profit || 0) + fee };
    });
};

/**
 * 服务端聚合结果 → 前端使用的 AggregatedData（补上派生比率）。
 *
 * 服务端聚合（aggregate_range_f）返回的是领星原值，不含前端「毛利修正」的开关键，
 * 所以勾选修正时必须在这里同样把 FBA 国际运费加回 gross_profit，
 * 否则首屏走服务端聚合、明细到达后走本地聚合，毛利额会跳变一个运费的量。
 */
export const aggregatedFromCloud = (agg: Record<string, unknown> | null | undefined, addBackFbaFee = false): AggregatedData => {
    const source = (agg || {}) as Record<string, number>;
    const salesAmount = Number(source.sales_amount) || 0;
    const salesQuantity = Number(source.sales_quantity) || 0;
    const fbaFee = addBackFbaFee ? Math.abs(Number(source.fba_international_fee) || 0) : 0;
    const grossProfit = (Number(source.gross_profit) || 0) + fbaFee;
    const merged = { ...initialAggregated };
    for (const key of Object.keys(merged) as (keyof AggregatedData)[]) {
        const value = Number(source[key as string]);
        if (Number.isFinite(value)) (merged as unknown as Record<string, number>)[key as string] = value;
    }
    // 循环会用服务端原值覆盖 gross_profit，这里必须把修正后的值写回去
    merged.gross_profit = grossProfit;
    merged.gross_margin = salesAmount > 0 ? grossProfit / salesAmount : 0;
    merged.avg_ticket = salesQuantity > 0 ? salesAmount / salesQuantity : 0;
    merged.average_rating = Number(source.rating) || 0;
    merged.review_count = Number(source.review_count) || 0;
    return merged;
};

export const aggregateData = (rows: DataRow[]): AggregatedData => {    const agg = { ...initialAggregated };
    let ratingSum = 0;
    let ratingCount = 0;
    const latest = new Map<string, DataRow>();

    rows.forEach(row => {
        agg.sales_quantity += row.sales_quantity;
        agg.sales_amount += row.sales_amount;
        agg.gross_profit += row.gross_profit;
        
        agg.sessions += row.sessions;
        agg.first_mile_cost += row.first_mile_cost;
        agg.procurement_cost += row.procurement_cost;
        agg.storage_fee += row.storage_fee;
        agg.fba_fee += row.fba_fee;
        agg.refund_cost += row.refund_cost;
        agg.platform_commission += row.platform_commission;
        agg.ad_spend += row.ad_spend;
        agg.ad_sales += row.ad_sales;
        agg.ad_orders += row.ad_orders;
        agg.sp_spend += row.sp_spend;
        agg.sp_sales += row.sp_sales;
        agg.sd_spend += row.sd_spend;
        agg.sd_sales += row.sd_sales;
        agg.sb_spend += row.sb_spend;
        agg.sb_sales += row.sb_sales;
        agg.sbv_spend += row.sbv_spend;
        agg.sbv_sales += row.sbv_sales;
        agg.impressions += row.impressions;
        agg.clicks += row.clicks;
        agg.natural_orders += row.natural_orders;
        agg.natural_clicks += row.natural_clicks;
        agg.fba_international_fee = (agg.fba_international_fee || 0) + (row.fba_international_fee || 0);
        
        if(row.sessions_status !== 'cost_only'){
            const id = row.country+'|'+row.shop_name+'|'+(row.child_asin||row.id);
            if ((latest.get(id)?.date ?? '') <= row.date) latest.set(id,row);
        }
    });
    // Ratings, reviews and stock are snapshots, never daily flows.
    const countedPools=new Set<string>();
    latest.forEach(row=>{
        if (row.rating > 0 && row.review_count > 0) {
            ratingSum += row.rating * row.review_count; 
            ratingCount += row.review_count;
        }
        agg.review_count += row.review_count || 0;
        agg.fba_sellable_qty += row.fba_sellable_qty || 0;
        for(const pool of row.stockPools||[]){
            if(countedPools.has(pool.key))agg.fba_sellable_qty-=pool.qty;
            countedPools.add(pool.key);
        }
    });
    
    agg.gross_margin = agg.sales_amount > 0 ? agg.gross_profit / agg.sales_amount : 0;
    agg.avg_ticket = agg.sales_quantity > 0 ? agg.sales_amount / agg.sales_quantity : 0;
    agg.average_rating = ratingCount > 0 ? ratingSum / ratingCount : 0;

    return agg;
};

/** 库龄分桶（与领星库龄报表一致）：从 age_raw 里的键推断每个分桶的数量 */
const AGE_RANGES: { field: string; min: number; max: number }[] = [
    { field: 'age_0_30', min: 0, max: 30 },
    { field: 'age_31_60', min: 31, max: 60 },
    { field: 'age_61_90', min: 61, max: 90 },
    { field: 'age_91_180', min: 91, max: 180 },
    { field: 'age_181_270', min: 181, max: 270 },
    { field: 'age_271_330', min: 271, max: 330 },
    { field: 'age_331_365', min: 331, max: 365 },
    { field: 'age_365_plus', min: 366, max: 100000 },
];

function ageBucketsOf(ageRaw: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    for (const range of AGE_RANGES) out[range.field] = 0;
    if (!ageRaw || typeof ageRaw !== 'object') return out;
    for (const [key, value] of Object.entries(ageRaw as Record<string, unknown>)) {
        // 同步时已归一成 age_0_30 这类键，直接取
        if (AGE_RANGES.some(range => range.field === key)) {
            out[key] += Number(value) || 0;
            continue;
        }
        const numbers = key.match(/\d+/g);
        if (!numbers || numbers.length === 0) continue;
        const lower = Number(numbers[0]);
        const bucket = AGE_RANGES.find(range => lower >= range.min && lower <= range.max);
        if (!bucket) continue;
        out[bucket.field] += Number(value) || 0;
    }
    return out;
}

/**
 * 云端库存快照（fact_inventory）→ 前端库存行。
 * 只填「表格 3」用得到的字段，其余给 0，避免把类型搞得过于庞杂。
 */
export const cloudInventoryToRows = (raw: Record<string, unknown>[]): InventoryRow[] => (
    raw.map(row => {
        const num = (key: string) => Number(row[key]) || 0;
        const text = (key: string) => (row[key] === null || row[key] === undefined ? '' : String(row[key]));
        const buckets = ageBucketsOf(row.age_raw);
        const detail=(row.age_raw as {detail?:Record<string,unknown>})?.detail;
        const quotedUnit = num('unit_cost');
        const fulfillable = num('fulfillable');
        const reserved = num('reserved');
        const inboundShipped = num('inbound_shipped');
        const inboundReceiving = num('inbound_receiving');
        const inboundWorking = num('inbound_working');
        const researching = num('researching');
        const unsellable = num('unsellable');
        // 领星有时不返回 total_onhand_quantity：用各状态相加兜底，避免「FBA 总库存」空白
        const componentTotal = fulfillable + reserved + inboundShipped + inboundReceiving + inboundWorking + researching + unsellable;
        const totalOnhand = num('total_onhand') || componentTotal;
        const totalCost = num('total_cost') || totalOnhand * quotedUnit;
        // 只有总成本时，按本条库存的平均单位成本估算状态与库龄金额。
        const unitCost = quotedUnit || (totalOnhand>0 ? totalCost/totalOnhand : 0);
        const cost=(field:string,qty:number)=>Number(detail?.[field])||qty*unitCost;
        const missingTotal = row.total_onhand==null && !componentTotal && row.fulfillable==null;
        const ageFields: Record<string, number> = {};
        for (const range of AGE_RANGES) {
            ageFields[`${range.field}_qty`] = buckets[range.field];
            ageFields[`${range.field}_cost`] = cost(range.field+'_cost',buckets[range.field]);
        }
        return {
            missing_fields: [
                ...(missingTotal ? ['fba_total_qty','fba_total_cost'] : []),
                ...(!row.age_raw || !Object.values(buckets).some(v=>v>0) ? ['age'] : []),
                ...(row.fulfillable==null ? ['fba_sellable_qty'] : []),
                ...(row.inbound_shipped==null ? ['fba_inbound_shipped_qty'] : []),
                ...(row.inbound_receiving==null ? ['fba_inbound_receiving_qty'] : []),
                ...(row.unsellable==null ? ['fba_unsellable_qty'] : []),
            ],
            parent_asin: text('parent_asin'),
            warehouse: 'FBA',
            shop_name: text('shop_name'),
            asin: text('asin'),
            msku: text('msku'),
            fnsku: text('fnsku'),
            sku: text('msku'),
            product_name: text('product_name'),
            spu: '',
            style: '',
            attribute: '',
            category_1: '',
            category_2: text('category_2') || text('sub_category') || String(detail?.category_2||''),
            category_3: '',
            brand: text('brand'),
            manager: text('manager'),
            country: text('country'),
            fba_total_qty: totalOnhand,
            fba_total_cost: totalCost,
            fba_available_qty: fulfillable,
            fba_available_cost: fulfillable * unitCost,
            fba_sellable_qty: fulfillable,
            fba_sellable_cost: cost('fba_sellable_cost',fulfillable),
            fbm_sellable_qty: 0,
            fbm_sellable_cost: 0,
            fba_reserved_qty: reserved,
            fba_reserved_cost: cost('fba_reserved_cost',reserved),
            fba_transferring_qty: inboundWorking,
            fba_transferring_cost: inboundWorking * unitCost,
            fba_inbound_working_qty: inboundWorking,
            fba_inbound_shipped_qty: inboundShipped,
            fba_inbound_shipped_cost: cost('fba_inbound_shipped_cost',inboundShipped),
            fba_inbound_receiving_qty: inboundReceiving,
            fba_inbound_receiving_cost: cost('fba_inbound_receiving_cost',inboundReceiving),
            fba_pending_qty: inboundShipped + inboundReceiving,
            fba_pending_cost: (inboundShipped + inboundReceiving) * unitCost,
            fba_unsellable_qty: unsellable,
            fba_unsellable_cost: cost('fba_unsellable_cost',unsellable),
            ...ageFields,
            awd_total_qty: 0,
            awd_total_cost: 0,
            pic_url: text('pic_url'),
        } as unknown as InventoryRow;
    })
);

export const aggregateInventoryData = (rows: InventoryRow[]): InventoryAggregated => {
    const agg = { ...initialInventoryAggregated };
    rows.forEach(r => {
        agg.fba_total_qty += r.fba_total_qty;
        agg.fba_total_cost += r.fba_total_cost;
        agg.age_0_30_qty += r.age_0_30_qty;
        agg.age_0_30_cost += r.age_0_30_cost;
        agg.age_31_60_qty += r.age_31_60_qty;
        agg.age_31_60_cost += r.age_31_60_cost;
        agg.age_61_90_qty += r.age_61_90_qty;
        agg.age_61_90_cost += r.age_61_90_cost;
        agg.age_91_180_qty += r.age_91_180_qty;
        agg.age_91_180_cost += r.age_91_180_cost;
        agg.age_181_270_qty += r.age_181_270_qty;
        agg.age_181_270_cost += r.age_181_270_cost;
        agg.age_271_330_qty += r.age_271_330_qty;
        agg.age_271_330_cost += r.age_271_330_cost;
        agg.age_331_365_qty += r.age_331_365_qty;
        agg.age_331_365_cost += r.age_331_365_cost;
        agg.age_365_plus_qty += r.age_365_plus_qty;
        agg.age_365_plus_cost += r.age_365_plus_cost;
        agg.awd_total_qty += r.awd_total_qty;
        agg.awd_total_cost += r.awd_total_cost;
    });
    return agg;
};

/**
 * 多条「业绩已聚合行」在指标上相加（子表：父 ASIN 折叠时汇总其下多子 ASIN 行；与主表求总逻辑一致）
 */
export const sumAggregatedData = (list: AggregatedData[]): AggregatedData => {
    if (list.length === 0) return { ...initialAggregated };
    const acc: AggregatedData = { ...initialAggregated };
    let totalRatingScore = 0;
    let totalReviewCountForRating = 0;
    for (const d of list) {
        acc.sales_quantity += d.sales_quantity;
        acc.sales_amount += d.sales_amount;
        acc.gross_profit += d.gross_profit;
        acc.fba_sellable_qty += d.fba_sellable_qty;
        acc.sessions += d.sessions;
        acc.first_mile_cost += d.first_mile_cost;
        acc.procurement_cost += d.procurement_cost;
        acc.storage_fee += d.storage_fee;
        acc.fba_fee += d.fba_fee;
        acc.refund_cost += d.refund_cost;
        acc.platform_commission += d.platform_commission;
        acc.ad_spend += d.ad_spend;
        acc.ad_sales += d.ad_sales;
        acc.ad_orders += d.ad_orders;
        acc.sp_spend += d.sp_spend;
        acc.sp_sales += d.sp_sales;
        acc.sd_spend += d.sd_spend;
        acc.sd_sales += d.sd_sales;
        acc.sb_spend += d.sb_spend;
        acc.sb_sales += d.sb_sales;
        acc.sbv_spend += d.sbv_spend;
        acc.sbv_sales += d.sbv_sales;
        acc.impressions += d.impressions;
        acc.clicks += d.clicks;
        acc.natural_orders += d.natural_orders;
        acc.natural_clicks += d.natural_clicks;
        acc.fba_international_fee = (acc.fba_international_fee || 0) + (d.fba_international_fee || 0);
        acc.review_count += d.review_count;
        if (d.average_rating > 0 && d.review_count > 0) {
            totalRatingScore += d.average_rating * d.review_count;
            totalReviewCountForRating += d.review_count;
        }
    }
    acc.gross_margin = acc.sales_amount ? acc.gross_profit / acc.sales_amount : 0;
    acc.avg_ticket = acc.sales_quantity ? acc.sales_amount / acc.sales_quantity : 0;
    acc.average_rating = totalReviewCountForRating > 0 ? totalRatingScore / totalReviewCountForRating : 0;
    return acc;
};

/** 多条 FBA 库存已聚合行相加 */
export const sumInventoryAggregated = (list: InventoryAggregated[]): InventoryAggregated => {
    if (list.length === 0) return { ...initialInventoryAggregated };
    return list.reduce((a, c) => {
        const n = { ...a };
        (Object.keys(n) as Array<keyof InventoryAggregated>).forEach((k) => {
            n[k] = (a[k] as number) + (c[k] as number);
        });
        return n;
    }, { ...initialInventoryAggregated });
};

export const getTargetForSelection = (
    targets: TargetRow[],
    start: Date,
    end: Date,
    filters: FilterState,
    pacingRatio: number = 1
): AggregatedData => {
    const sStr = formatDate(start).substring(0, 7);
    const eStr = formatDate(end).substring(0, 7);
    
    const agg = { ...initialAggregated };

    const filteredTargets = targets.filter(t => {
        if (t.month < sStr || t.month > eStr) return false;
        
        // Handle __NONE__ case and Case Insensitive Matching
        if (filters.countries.includes('__NONE__')) return false;
        if (filters.countries.length > 0 && !filters.countries.includes(t.country)) return false;
        
        // Use checkMultiValueMatch helper for fuzzy logic if needed, or simple insensitive check
        // Re-implementing simplified logic here for performance
        if (filters.brands.includes('__NONE__')) return false;
        if (filters.brands.length > 0) {
             const tBrand = (t.brand || '').toLowerCase();
             if (!filters.brands.some(f => f.toLowerCase() === tBrand)) return false;
        }
        
        if (filters.managers.includes('__NONE__')) return false;
        if (filters.managers.length > 0) {
             const tVal = (t.manager || '').toLowerCase();
             if (!filters.managers.some(f => f.toLowerCase() === tVal)) return false;
        }
        
        if (filters.shops.includes('__NONE__')) return false;
        if (filters.shops.length > 0) {
             const tVal = (t.shop_name || '').toLowerCase();
             if (!filters.shops.some(f => f.toLowerCase() === tVal)) return false;
        }
        
        if (filters.subCategories.includes('__NONE__')) return false;
        if (filters.subCategories.length > 0 && !filters.subCategories.includes(t.sub_category)) return false;
        
        if (filters.parentAsins.includes('__NONE__')) return false;
        if (filters.parentAsins.length > 0 && !filters.parentAsins.includes(t.parent_asin)) return false;
        
        if (filters.childAsins.includes('__NONE__')) return false;
        if (filters.childAsins.length > 0 && !filters.childAsins.includes(t.child_asin)) return false;
        
        if (filters.productNames.includes('__NONE__')) return false;
        if (filters.productNames.length > 0 && !filters.productNames.includes(t.product_name)) return false;
        if (!queryMatches({...t, asin: t.child_asin}, filters)) return false;
        
        return true;
    });

    filteredTargets.forEach(t => {
         agg.sales_quantity += t.sales_quantity_target;
         agg.sales_amount += t.sales_amount_target;
         agg.gross_profit += t.gross_profit_target;
         agg.ad_spend += t.ad_spend_target;
    });

    if (pacingRatio !== 1) {
        agg.sales_quantity *= pacingRatio;
        agg.sales_amount *= pacingRatio;
        agg.gross_profit *= pacingRatio;
        agg.ad_spend *= pacingRatio;
    }
    
    agg.gross_margin = agg.sales_amount > 0 ? agg.gross_profit / agg.sales_amount : 0;
    return agg;
};

export const analyzeDataCompleteness = (current: DataRow[], last: DataRow[], year: DataRow[], periods: any) => {
    const warnings: string[] = [];
    if (current.length === 0) warnings.push("当前时间段无数据");
    if (last.length === 0) warnings.push("环比(上期)数据缺失");
    if (year.length === 0) warnings.push("同比(去年)数据缺失");
    
    return {
        validPeriods: {
            current: current.length > 0,
            last: last.length > 0,
            year: year.length > 0
        },
        warnings
    };
};

// New: Check for Missing Targets in Range
export const analyzeTargetCompleteness = (targetData: TargetRow[], start: Date, end: Date): string[] => {
    const warnings: string[] = [];
    if (targetData.length === 0) return warnings; 

    // Get unique months in target data
    const availableMonths = new Set(targetData.map(t => t.month));

    // Iterate selection
    let curr = new Date(start.getFullYear(), start.getMonth(), 1);
    const endTime = new Date(end.getFullYear(), end.getMonth(), 1).getTime();

    const missingMonths: string[] = [];

    // Safety break loop
    let loops = 0;
    while (curr.getTime() <= endTime && loops < 60) {
        const y = curr.getFullYear();
        const m = (curr.getMonth() + 1).toString().padStart(2, '0');
        const monthStr = `${y}-${m}`;

        if (!availableMonths.has(monthStr)) {
            missingMonths.push(monthStr);
        }
        curr.setMonth(curr.getMonth() + 1);
        loops++;
    }

    if (missingMonths.length > 0) {
        // Formatting the message
        if (missingMonths.length > 3) {
             warnings.push(`缺失目标数据: ${missingMonths.slice(0, 3).join(', ')}...等${missingMonths.length}个月`);
        } else {
             warnings.push(`缺失目标数据: ${missingMonths.join(', ')}`);
        }
    }
    return warnings;
};

export const groupDataByDimension = (
    current: DataRow[], 
    last: DataRow[], 
    year: DataRow[], 
    dimensions: (keyof DataRow | 'year_month')[]
) => {
    const groups: Record<string, { 
        dimensions: Record<string, string>, 
        currentRows: DataRow[], 
        lastRows: DataRow[], 
        yearRows: DataRow[] 
    }> = {};

    const getKey = (row: DataRow) => {
        return dimensions.map(d => {
            if (d === 'year_month') return row.date.substring(0, 7);
            return row[d] || 'Unknown';
        }).join('|||');
    };

    const process = (rows: DataRow[], type: 'current' | 'last' | 'year') => {
        rows.forEach(r => {
            const key = getKey(r);
            if (!groups[key]) {
                const dimObj: Record<string, string> = {};
                dimensions.forEach(d => {
                    if (d === 'year_month') dimObj[d] = r.date.substring(0, 7);
                    else dimObj[d] = String(r[d] || 'Unknown');
                });
                groups[key] = {
                    dimensions: dimObj,
                    currentRows: [],
                    lastRows: [],
                    yearRows: []
                };
            }
            if (type === 'current') groups[key].currentRows.push(r);
            else if (type === 'last') groups[key].lastRows.push(r);
            else groups[key].yearRows.push(r);
        });
    };

    process(current, 'current');
    process(last, 'last');
    process(year, 'year');

    return Object.keys(groups).map(key => {
        const g = groups[key];
        const sampleRow = g.currentRows[0] || g.lastRows[0] || g.yearRows[0];
        const sampleCountry = sampleRow ? sampleRow.country : 'US';
        
        return {
            compositeKey: key,
            dimensions: g.dimensions,
            current: aggregateData(g.currentRows),
            last: g.lastRows.length ? aggregateData(g.lastRows) : null,
            year: g.yearRows.length ? aggregateData(g.yearRows) : null,
            sampleCountry
        };
    }).sort((a, b) => b.current.sales_amount - a.current.sales_amount);
};

export const groupTargetsByDimension = (
    targets: TargetRow[],
    dimensions: (keyof TargetRow | 'year_month')[],
    start: Date,
    end: Date,
    pacingRatio: number
): Map<string, AggregatedData> => {
    const map = new Map<string, AggregatedData>();
    const sStr = formatDate(start).substring(0, 7);
    const eStr = formatDate(end).substring(0, 7);

    targets.forEach(t => {
        if (t.month >= sStr && t.month <= eStr) {
            const keyParts = dimensions.map(d => {
                if (d === 'year_month') return t.month;
                return (t as any)[d] || 'Unknown';
            });
            const key = keyParts.join('|||');
            
            let existing = map.get(key);
            if (!existing) {
                existing = { ...initialAggregated };
                map.set(key, existing);
            }
            
            existing.sales_quantity += t.sales_quantity_target;
            existing.sales_amount += t.sales_amount_target;
            existing.gross_profit += t.gross_profit_target;
            existing.ad_spend += t.ad_spend_target;
        }
    });

    if (pacingRatio !== 1) {
        for (const val of map.values()) {
            val.sales_quantity *= pacingRatio;
            val.sales_amount *= pacingRatio;
            val.gross_profit *= pacingRatio;
            val.ad_spend *= pacingRatio;
            val.gross_margin = val.sales_amount > 0 ? val.gross_profit / val.sales_amount : 0;
        }
    } else {
         for (const val of map.values()) {
            val.gross_margin = val.sales_amount > 0 ? val.gross_profit / val.sales_amount : 0;
        }
    }

    return map;
};

/** 周度子表：按维度匹配月目标后，再按当前周期（或行内年周）按天拆成周目标 */
/**
 * 按「时间粒度 + 其他维度」拆分目标：每个时间桶拿到「该桶内每天应摊的月目标」之和。
 * - week：桶键 2026-W43，按自然周（周日～周六）累加
 * - day：桶键 2026-10-23，就是当天的日分摊目标
 * 不含 year_month 维度时，整段区间累加成一个目标（与分组键 otherKey 对应）。
 */
export const groupAllocatedTargetsByDimension = (
    targets: TargetRow[],
    dimensions: (keyof TargetRow | 'year_month')[],
    start: Date,
    end: Date,
    mode: PeriodMode,
    round = true
): Map<string, AggregatedData> => {
    const map = new Map<string, AggregatedData>();
    const months = collectMonthsInRange(start, end);
    const hasPeriodDim = dimensions.includes('year_month');
    const otherDims = dimensions.filter((d) => d !== 'year_month');

    // otherKey -> month -> bucket
    const byOtherKeyMonth = new Map<string, Record<string, MonthlyTargetBucket>>();

    targets.forEach((t) => {
        if (!months.has(t.month)) return;

        const otherKey = otherDims.map((d) => String((t as any)[d] || 'Unknown')).join('|||');
        let monthMap = byOtherKeyMonth.get(otherKey);
        if (!monthMap) {
            monthMap = {};
            byOtherKeyMonth.set(otherKey, monthMap);
        }
        const cur = monthMap[t.month] || emptyMonthlyTargetBucket();
        cur.sales_quantity += t.sales_quantity_target;
        cur.sales_amount += t.sales_amount_target;
        cur.gross_profit += t.gross_profit_target;
        cur.ad_spend += t.ad_spend_target;
        monthMap[t.month] = cur;
    });

    /** 周期内每个桶的键与日期范围（跨月时由 allocateTargetsForDateRange 自动分段） */
    const buckets: { key: string; rangeStart: Date; rangeEnd: Date }[] = [];
    if (hasPeriodDim) {
        const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
        const endTime = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
        const seen = new Set<string>();
        while (cursor.getTime() <= endTime) {
            const dateStr = formatDate(cursor);
            const key = periodKeyOf(dateStr, mode);
            if (!seen.has(key)) {
                seen.add(key);
                if (mode === 'day') {
                    buckets.push({ key, rangeStart: new Date(cursor), rangeEnd: new Date(cursor) });
                } else if (mode === 'month') {
                    const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
                    const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
                    buckets.push({ key, rangeStart: monthStart, rangeEnd: monthEnd });
                } else {
                    const match = /^(\d{4})-W(\d{1,2})$/.exec(key);
                    const weekYear = match ? Number(match[1]) : NaN;
                    const weekNo = match ? Number(match[2]) : NaN;
                    const { start: ws, end: we } = getBusinessWeekRangeFromYearWeek(weekYear, weekNo);
                    buckets.push({ key, rangeStart: ws, rangeEnd: we });
                }
            }
            cursor.setDate(cursor.getDate() + 1);
        }
    }

    byOtherKeyMonth.forEach((monthMap, otherKey) => {
        if (!hasPeriodDim) {
            map.set(otherKey, allocateTargetsForDateRange(start, end, monthMap, round));
            return;
        }

        buckets.forEach(({ key, rangeStart, rangeEnd }) => {
            const allocated = allocateTargetsForDateRange(
                round ? rangeStart : new Date(Math.max(rangeStart.getTime(), start.getTime())),
                round ? rangeEnd : new Date(Math.min(rangeEnd.getTime(), end.getTime())),
                monthMap,
                round
            );
            const parts = dimensions.map((d) => {
                if (d === 'year_month') return key;
                const idx = otherDims.indexOf(d);
                return idx >= 0 ? otherKey.split('|||')[idx] : 'Unknown';
            });
            map.set(parts.join('|||'), allocated);
        });
    });

    return map;
};

/** 周度看板：周键 + 其他维度的目标拆分（groupAllocatedTargetsByDimension 的周度封装） */
export const groupWeeklyTargetsByDimension = (
    targets: TargetRow[],
    dimensions: (keyof TargetRow | 'year_month')[],
    start: Date,
    end: Date
): Map<string, AggregatedData> => groupAllocatedTargetsByDimension(targets, dimensions, start, end, 'week');

export const groupInventoryByDimension = (
    rows: InventoryRow[],
    dimensions: string[]
) => {
    const groups: Record<string, { 
        dimensions: Record<string, string>, 
        rows: InventoryRow[] 
    }> = {};

    rows.forEach(r => {
        const keyParts = dimensions.map(d => {
            if (d === 'sub_category') return r.category_2 || 'Unknown';
            if (d === 'child_asin') return r.asin || 'Unknown';
            return (r as any)[d] || 'Unknown';
        });
        const key = keyParts.join('|||');

        if (!groups[key]) {
             const dimObj: Record<string, string> = {};
             dimensions.forEach((d, i) => {
                 dimObj[d] = keyParts[i];
             });
             groups[key] = { dimensions: dimObj, rows: [] };
        }
        groups[key].rows.push(r);
    });

    return Object.keys(groups).map(key => {
        const g = groups[key];
        const sampleRow = g.rows[0];
        return {
            compositeKey: key,
            dimensions: g.dimensions,
            current: aggregateInventoryData(g.rows),
            sampleCountry: sampleRow ? sampleRow.country : 'US'
        };
    }).sort((a, b) => b.current.fba_total_cost - a.current.fba_total_cost);
};

/** 同一 ASIN 在不同店铺可能分属不同品牌和负责人。原表字段优先，缺值才补。 */
export function assignInventory(rows:InventoryRow[], sales:DataRow[]) {
  const norm = (s?:string) => (s||'').trim().toUpperCase();
  const valid = (s?:string) => s && !/^(?:UNKNOWN|未归属|未分配|-)$/i.test(s.trim()) ? s.trim() : '';
  const key = (shop:string, asin:string) => JSON.stringify([norm(shop),norm(asin)]);
  const exact = new Map<string,DataRow>();
  const parents = new Map<string, DataRow|null>();
  for (const r of sales) {
    if (!r.shop_name || !r.child_asin || r.sessions_status==='cost_only') continue;
    const k = key(r.shop_name,r.child_asin);
    if ((exact.get(k)?.date||'')<=r.date) exact.set(k,r);
  }
  for (const r of exact.values()) {
    if(!valid(r.parent_asin))continue;
    const k=key(r.shop_name,r.parent_asin), p=parents.get(k);
    if(p===undefined) parents.set(k,r);
    else if(p && (p.brand!==r.brand || p.manager!==r.manager || p.country!==r.country || p.sub_category!==r.sub_category)) parents.set(k,null);
  }
  const countries=new Map<string,string>();
  for(const r of exact.values())if(valid(r.country))countries.set(norm(r.shop_name),r.country);
  return rows.map(item=>{
    const shops=inventoryShops(item.shop_name);
    const hits=shops.map(shop=>exact.get(key(shop,item.asin))||parents.get(key(shop,item.parent_asin)));
    const values=(field:keyof DataRow)=>[...new Set(hits.map(h=>valid(h?.[field] as string)).filter(Boolean))];
    const single=(field:keyof DataRow)=>{const v=values(field);return v.length===1?v[0]:''};
    const sites=[...new Set(shops.map(shop=>countries.get(norm(shop))).filter(Boolean))];
    return {...item,manager:valid(item.manager)||values('manager').join(',')||'未归属',
      brand:valid(item.brand)||single('brand')||'未归属',
      country:(shops.length>1?sites.join(','):'')||valid(item.country)||sites[0]||'未归属',
      category_2:valid(item.category_2)||single('sub_category')||'',
      parent_asin:valid(item.parent_asin)||single('parent_asin')||'',
      product_name:valid(item.product_name)||single('product_name')||''};
  });
}

export const inventoryShops=(value:string)=>[...new Set((value||'').split(/[,，]/).map(v=>v.trim()).filter(Boolean))];

/** 业绩和目标本身没有 SKU，按库存快照把 SKU/MSKU 补到对应子体上，方便按 SKU 搜索。 */
export function attachSku<T extends {child_asin?:string;asin?:string;shop_name?:string;sku?:string;msku?:string}>(rows:T[], stock:InventoryRow[]): T[] {
    const norm=(value?:string)=>(value||'').trim().toUpperCase();
    const byAsin=new Map<string,{sku:string;msku:string}>();
    const byShop=new Map<string,{sku:string;msku:string}>();
    for(const item of stock){
        const sku=(item.sku||'').trim();
        const msku=(item.msku||item.sku||'').trim();
        if(!sku && !msku) continue;
        const rec={sku:sku||msku,msku:msku||sku};
        const asin=norm(item.asin);
        if(asin && !byAsin.has(asin)) byAsin.set(asin,rec);
        for(const shop of inventoryShops(item.shop_name)){
            const key=JSON.stringify([norm(shop),asin]);
            if(asin && !byShop.has(key)) byShop.set(key,rec);
        }
    }
    return rows.map(row=>{
        if(row.sku || row.msku) return row;
        const asin=norm(row.child_asin||row.asin);
        const hit=inventoryShops(row.shop_name||'').map(shop=>byShop.get(JSON.stringify([norm(shop),asin]))).find(Boolean)||byAsin.get(asin);
        return hit?{...row,sku:hit.sku,msku:hit.msku}:row;
    });
}

/** 欧洲大陆站点共用德国仓；英国仓独立。合计时同一仓只能计一次。 */
const PAN_EU_COUNTRIES=new Set(['德国','法国','意大利','西班牙','荷兰','比利时','瑞典','波兰','爱尔兰','奥地利']);
const SITE_SUFFIX=/-(US|CA|MX|BR|UK|GB|DE|FR|IT|ES|NL|BE|SE|PL|IE|AT|TR|AU|JP)$/i;
const SUFFIX_COUNTRY:Record<string,string>={
    US:'美国',CA:'加拿大',MX:'墨西哥',BR:'巴西',UK:'英国',GB:'英国',DE:'德国',FR:'法国',IT:'意大利',
    ES:'西班牙',NL:'荷兰',BE:'比利时',SE:'瑞典',PL:'波兰',IE:'爱尔兰',AT:'奥地利',TR:'土耳其',AU:'澳大利亚',JP:'日本'
};
const inventoryCountry=(row:Pick<InventoryRow,'country'|'shop_name'>)=>{
    const named=(row.country||'').split(/[,，]/).map(v=>v.trim()).find(v=>v&&!/^(Unknown|未归属|未分配|-)$/i.test(v));
    if(named)return named;
    const suffix=(row.shop_name||'').match(SITE_SUFFIX);
    return suffix?SUFFIX_COUNTRY[suffix[1].toUpperCase()]||'':'';
};
const shopFamily=(shop:string)=>(shop||'').replace(SITE_SUFFIX,'').trim()||shop;
export const isPanEuWarehouse=(row:Pick<InventoryRow,'country'|'shop_name'>)=>{
    const countries=(row.country||'').split(/[,，]/).map(v=>v.trim()).filter(Boolean);
    if(countries.some(c=>PAN_EU_COUNTRIES.has(c)))return true;
    return PAN_EU_COUNTRIES.has(inventoryCountry(row));
};
export function collapseEuSharedInventory(rows:InventoryRow[]){
    const kept:InventoryRow[]=[];
    const groups=new Map<string,InventoryRow[]>();
    for(const row of rows){
        if(!isPanEuWarehouse(row) || inventoryShops(row.shop_name).length>1){
            kept.push(row);
            continue;
        }
        const key=JSON.stringify([shopFamily(row.shop_name), (row.asin||'').trim().toUpperCase(),
            (row.msku||row.sku||'').trim().toUpperCase(), (row.fnsku||'').trim().toUpperCase()]);
        const list=groups.get(key);
        if(list)list.push(row); else groups.set(key,[row]);
    }
    for(const list of groups.values()){
        if(list.length===1){kept.push(list[0]);continue}
        const preferred=[...list].sort((a,b)=>Number(inventoryCountry(b)==='德国')-Number(inventoryCountry(a)==='德国'))[0];
        const shops=[...new Set(list.flatMap(r=>inventoryShops(r.shop_name)))].sort();
        const countries=[...new Set(list.map(inventoryCountry).filter(Boolean))];
        const ordered=countries.includes('德国')?['德国',...countries.filter(c=>c!=='德国').sort()]:[...countries].sort();
        kept.push({...preferred,shop_name:shops.join(','),country:ordered.join(',')||preferred.country});
    }
    return kept;
}

export function applyStockSnapshot(sales:DataRow[],stock:InventoryRow[]) {
  const key=(shop:string,asin:string)=>JSON.stringify([shop.trim().toUpperCase(),asin.trim().toUpperCase()]);
  const quantities=new Map<string,number>();
  const pools=new Map<string,{key:string;qty:number}[]>();
  for(const [index,r] of stock.entries()){
    if(!r.shop_name || !r.asin || r.missing_fields?.includes('fba_sellable_qty') || !Number.isFinite(r.fba_sellable_qty) || r.fba_sellable_qty<0)continue;
    const shops=inventoryShops(r.shop_name);
    for(const shop of shops){
      const k=key(shop,r.asin);
      if(shops.length>1){
        const refs=pools.get(k)||[];
        refs.push({key:String(index),qty:r.fba_sellable_qty});
        pools.set(k,refs);
      }else quantities.set(k,(quantities.get(k)||0)+r.fba_sellable_qty);
    }
  }
  return sales.map(r=>{
    if(!r.shop_name||!r.child_asin||r.sessions_status==='cost_only')return r;
    const k=key(r.shop_name,r.child_asin);
    const qty=quantities.get(k),stockPools=pools.get(k);
    if(qty==null&&!stockPools)return r;
    const total=(qty??0)+(stockPools||[]).reduce((sum,p)=>sum+p.qty,0);
    return {...r,fba_sellable_qty:total,stock_missing:false,stockFromInventory:true,stockPools};
  });
}

export type PeriodRange = {start:Date;end:Date};
export const rangeDays = (r:PeriodRange) => 1+(Date.parse(formatDate(r.end))-Date.parse(formatDate(r.start)))/86400000;
export function alignedRange(current:PeriodRange,base:PeriodRange,through:Date|null) {
  if(!through || through<current.start)return null;
  if(through>=current.end)return base;
  const days=rangeDays({start:current.start,end:through});
  if(days>rangeDays(base))return null;
  const end=new Date(base.start);
  end.setDate(end.getDate()+days-1);
  return {start:base.start,end};
}
export function compareAmount(value:number,base:number|null,days=1,baseDays=1) {
  if(!Number.isFinite(value)||base==null||!Number.isFinite(base)||!days||!baseDays||base===0)return null;
  const prior=base/baseDays;
  return (value/days-prior)/Math.abs(prior);
}
