import type { DataRow } from '../types';
const isUnlistedAsin = (value?: string) => {
    const text = String(value ?? '').trim();
    return !text || text === '-' || text === '—' || text === '__UNASSIGNED__';
};

/**
 * 诊断异常卡。
 *
 * 按一个维度把本期和对比期放在一起比：
 *   负责人 / 二级类目×站点 / 父体
 * 毛利明显变差 → 异常差；明显变好 → 异常好。
 * 金额太小的波动不进卡片，避免把噪声当成异常。
 */

export type AnomalyDimension = 'manager' | 'categorySite' | 'parent';
export type AnomalyPolarity = 'bad' | 'good';
export type CompareKind = '环比' | '同比';

export type AnomalyFocus = {
    managers?: string;
    subCategories?: string;
    countries?: string;
    parentAsins?: string;
};

export type AnomalyCard = {
    id: string;
    dimension: AnomalyDimension;
    polarity: AnomalyPolarity;
    title: string;
    subtitle: string;
    compareLabel: CompareKind;
    imageAsin: string;
    productName: string;
    reason: string;
    focus: AnomalyFocus;
    profit: number;
    profitDelta: number;
    profitRate: number | null;
    sales: number;
    salesRate: number | null;
    margin: number;
    marginDelta: number | null;
    units: number;
    unitsRate: number | null;
};

export type AnomalyBoard = {
    compareLabel: CompareKind | null;
    cards: AnomalyCard[];
    unmatched?:number;
    /** 没有对比期时告诉界面为什么是空的 */
    emptyReason: string | null;
};

const safe = (value: number | null | undefined) => (Number.isFinite(Number(value)) ? Number(value) : 0);

const rate = (current: number, base: number): number | null => {
    if (!Number.isFinite(base) || Math.abs(base) < 1e-9) return null;
    return (current - base) / Math.abs(base);
};

type Totals = {
    sales: number;
    profit: number;
    units: number;
    name: string;
    nameSales: number;
    imageAsin: string;
    imageSales: number;
    manager: string;
    category: string;
    country: string;
    countrySales: number;
    parent: string;
};

const blank = (): Totals => ({
    sales: 0,
    profit: 0,
    units: 0,
    name: '',
    nameSales: -1,
    imageAsin: '',
    imageSales: -1,
    manager: '',
    category: '',
    country: '',
    countrySales: -1,
    parent: '',
});

const absorb = (bucket: Totals, row: DataRow) => {
    const sales = safe(row.sales_amount);
    const name = (row.product_name || '').trim();
    const child = (row.child_asin || '').trim();
    const country = (row.country || '').trim();
    bucket.sales += sales;
    bucket.profit += safe(row.gross_profit);
    bucket.units += safe(row.sales_quantity);
    if (sales >= bucket.nameSales && name) {
        bucket.name = name;
        bucket.nameSales = sales;
    }
    if (sales >= bucket.imageSales && child) {
        bucket.imageAsin = child;
        bucket.imageSales = sales;
    }
    if (sales >= bucket.countrySales && country) {
        bucket.country = country;
        bucket.countrySales = sales;
    }
    if (!bucket.manager) bucket.manager = (row.manager || '').trim();
    if (!bucket.category) bucket.category = (row.sub_category || '').trim();
    if (!bucket.parent) bucket.parent = (row.parent_asin || child).trim();
};

const keyOf = (dimension: AnomalyDimension, row: DataRow): string => {
    if (dimension === 'manager') return (row.manager || '').trim() || '未分配';
    if (dimension === 'categorySite') {
        const category = (row.sub_category || '').trim() || '未分类';
        const country = (row.country || '').trim() || '未知站点';
        return `${category}||${country}`;
    }
    return JSON.stringify([row.country,(row.parent_asin || row.child_asin || '').trim() || '未识别父体']);
};

const marginOf = (sales: number, profit: number) => (sales > 0 ? profit / sales : 0);

const money = (value: number) => {
    const abs = Math.abs(value);
    const text = abs >= 10000 ? `${(value / 10000).toFixed(1)}万`
        : abs < 10 ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
        : Math.round(value).toLocaleString('zh-CN');
    return text;
};

const signedPct = (value: number | null) => {
    if (value === null) return '';
    return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(0)}%`;
};

function reasonFor(input: {
    polarity: AnomalyPolarity;
    compareLabel: CompareKind;
    profitDelta: number;
    profitRate: number | null;
    salesRate: number | null;
    marginDelta: number | null;
    currentSales: number;
    baseSales: number;
    currentProfit: number;
    baseProfit: number;
}): string {
    const { polarity, compareLabel, profitDelta, profitRate, salesRate, marginDelta, currentSales, baseSales, currentProfit, baseProfit } = input;
    const profitText = `${profitDelta >= 0 ? '多' : '少'}了 ${money(Math.abs(profitDelta))}`;
    if (baseSales >= 80 && currentSales < 1) return `对比期有销售，本期归零，毛利${profitText}`;
    if (currentSales >= 80 && baseSales < 1) return `对比期几乎没有销售，本期新贡献毛利 ${money(currentProfit)}`;
    if (baseProfit > 0 && currentProfit < 0) return `毛利由盈转亏，${compareLabel}${profitText}`;
    if (polarity === 'bad') {
        if (marginDelta !== null && marginDelta <= -0.04 && (profitRate === null || profitRate > -0.15)) {
            return `毛利率下滑 ${(Math.abs(marginDelta) * 100).toFixed(1)} 个点，毛利${profitText}`;
        }
        if (salesRate !== null && salesRate <= -0.2) return `销量/销售额下滑 ${signedPct(salesRate)}，毛利${compareLabel}${profitText}`;
        return `毛利${compareLabel} ${signedPct(profitRate) || '明显下滑'}，${profitText}`;
    }
    if (marginDelta !== null && marginDelta >= 0.04 && (salesRate === null || salesRate < 0.2)) {
        return `毛利率提升 ${(marginDelta * 100).toFixed(1)} 个点，毛利${profitText}`;
    }
    if (salesRate !== null && salesRate >= 0.2) return `放量 ${signedPct(salesRate)} 且利润跟上，毛利${profitText}`;
    return `毛利${compareLabel} ${signedPct(profitRate) || '明显提升'}，${profitText}`;
}

function judge(current: Totals, base: Totals, compareLabel: CompareKind, floor: number): { polarity: AnomalyPolarity; reason: string } | null {
    const profitDelta = current.profit - base.profit;
    const profitRate = rate(current.profit, base.profit);
    const salesRate = rate(current.sales, base.sales);
    const unitsRate = rate(current.units, base.units);
    const currentMargin = marginOf(current.sales, current.profit);
    const baseMargin = marginOf(base.sales, base.profit);
    const marginDelta = (current.sales > 0 && base.sales > 0) ? currentMargin - baseMargin : null;
    const scale = Math.max(current.sales, base.sales);
    if (scale < 80 && Math.abs(profitDelta) < floor) return null;

    const turnedLoss = base.profit > 20 && current.profit < 0 && profitDelta <= -floor * 0.5;
    const vanished = base.sales >= 150 && current.sales < 1 && profitDelta < 0;
    const emerged = current.sales >= 150 && base.sales < 1 && current.profit >= floor * 0.6;
    const bad =
        turnedLoss || vanished ||
        (profitRate !== null && profitRate <= -0.15 && profitDelta <= -floor) ||
        (marginDelta !== null && marginDelta <= -0.04 && profitDelta <= -floor * 0.6 && scale >= 200) ||
        (salesRate !== null && salesRate <= -0.25 && profitDelta <= -floor);
    const good =
        emerged ||
        (profitRate !== null && profitRate >= 0.18 && profitDelta >= floor) ||
        (marginDelta !== null && marginDelta >= 0.04 && profitDelta >= floor * 0.6 && scale >= 200) ||
        (salesRate !== null && salesRate >= 0.25 && profitDelta >= floor);

    let polarity: AnomalyPolarity | null = null;
    if (bad && good) polarity = profitDelta >= 0 ? 'good' : 'bad';
    else if (bad) polarity = 'bad';
    else if (good) polarity = 'good';
    if (!polarity) return null;
    if (polarity === 'good' && profitDelta < 0 && !emerged) return null;
    if (polarity === 'bad' && profitDelta > 0 && !turnedLoss) return null;

    return {
        polarity,
        reason: reasonFor({
            polarity,
            compareLabel,
            profitDelta,
            profitRate,
            salesRate: salesRate ?? unitsRate,
            marginDelta,
            currentSales: current.sales,
            baseSales: base.sales,
            currentProfit: current.profit,
            baseProfit: base.profit,
        }),
    };
}

function present(dimension: AnomalyDimension, key: string, current: Totals): { title: string; subtitle: string; focus: AnomalyFocus } {
    if (dimension === 'manager') {
        return { title: key, subtitle: '负责人', focus: { managers: key } };
    }
    if (dimension === 'categorySite') {
        const [category, country] = key.split('||');
        return {
            title: `${category} × ${country}`,
            subtitle: '二级类目 × 站点',
            focus: { subCategories: category, countries: country },
        };
    }
    const parent = current.parent || key;
    const place = current.country ? ` · ${current.country}` : '';
    return {
        title: current.name || parent,
        subtitle: `父体 ${parent}${place}`,
        focus: { parentAsins: parent, countries: current.country },
    };
}

export function buildAnomalyCards(input: {
    dimension: AnomalyDimension;
    currentRows: DataRow[];
    lastRows?: DataRow[];
    yearRows?: DataRow[];
    limit?: number;
}): AnomalyBoard {
    const lastRows = input.lastRows || [];
    const yearRows = input.yearRows || [];
    const baseline = lastRows.length ? lastRows : yearRows;
    const compareLabel: CompareKind | null = lastRows.length ? '环比' : yearRows.length ? '同比' : null;
    if (!compareLabel || !baseline.length) {
        return { compareLabel: null, cards: [], emptyReason: '没有上一期或去年同期，暂时判断不了谁异常。' };
    }

    const currentMap = new Map<string, Totals>();
    const baseMap = new Map<string, Totals>();
    let portfolio = 0;
    for (const row of input.currentRows) {
        if (isUnlistedAsin(row.child_asin)) continue;
        const key = keyOf(input.dimension, row);
        const bucket = currentMap.get(key) || blank();
        absorb(bucket, row);
        currentMap.set(key, bucket);
        portfolio += Math.abs(safe(row.gross_profit));
    }
    for (const row of baseline) {
        if (isUnlistedAsin(row.child_asin)) continue;
        const key = keyOf(input.dimension, row);
        const bucket = baseMap.get(key) || blank();
        absorb(bucket, row);
        baseMap.set(key, bucket);
    }

    const floor = Math.max(40, portfolio * 0.012);
    const cards: AnomalyCard[] = [];
    let unmatched=0;
    for (const key of new Set([...currentMap.keys(), ...baseMap.keys()])) {
        if(!currentMap.has(key)||!baseMap.has(key)){unmatched++;continue}
        const current = currentMap.get(key) || blank();
        const base = baseMap.get(key) || blank();
        const judged = judge(current, base, compareLabel, floor);
        if (!judged) continue;
        const view = present(input.dimension, key, current.name ? current : base);
        const profitDelta = current.profit - base.profit;
        cards.push({
            id: `${input.dimension}:${key}`,
            dimension: input.dimension,
            polarity: judged.polarity,
            title: view.title,
            subtitle: view.subtitle,
            compareLabel,
            imageAsin: current.imageAsin || base.imageAsin,
            productName: current.name || base.name,
            reason: judged.reason,
            focus: view.focus,
            profit: current.profit,
            profitDelta,
            profitRate: rate(current.profit, base.profit),
            sales: current.sales,
            salesRate: rate(current.sales, base.sales),
            margin: marginOf(current.sales, current.profit),
            marginDelta: (current.sales > 0 && base.sales > 0) ? marginOf(current.sales, current.profit) - marginOf(base.sales, base.profit) : null,
            units: current.units,
            unitsRate: rate(current.units, base.units),
        });
    }

    cards.sort((a, b) => Math.abs(b.profitDelta) - Math.abs(a.profitDelta));
    const limit = input.limit ?? 48;
    return { compareLabel, unmatched, cards: cards.slice(0, limit), emptyReason: null };
}
