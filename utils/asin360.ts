import type { DataRow } from '../types';

export type Asin360Kind = 'int' | 'sales' | 'money' | 'price' | 'pct' | 'rating';
export type Asin360FieldId =
    | 'sales_quantity' | 'sales_amount' | 'avg_price' | 'order_quantity' | 'sessions' | 'page_views'
    | 'cvr' | 'quantity_cvr' | 'ad_cvr' | 'natural_cvr' | 'cpc' | 'ctr' | 'acoas' | 'ad_order_share'
    | 'ad_spend' | 'ad_sales' | 'ad_orders' | 'impressions' | 'clicks' | 'acos' | 'asoas' | 'roas'
    | 'natural_clicks' | 'natural_orders' | 'gross_profit' | 'gross_margin' | 'refund_cost'
    | 'first_mile_cost' | 'fba_fee' | 'storage_fee' | 'procurement_cost' | 'platform_commission'
    | 'fba_sellable_qty' | 'rating' | 'review_count'
    | 'sp_spend' | 'sp_sales' | 'sd_spend' | 'sd_sales' | 'sb_spend' | 'sb_sales' | 'sbv_spend' | 'sbv_sales';

export type Asin360Field = {
    id: Asin360FieldId;
    label: string;
    group: string;
    kind: Asin360Kind;
};

export const ASIN360_COLUMNS_KEY = 'telos-asin360-columns';
export const ASIN360_LAST_KEY = 'telos-asin360-last';

export const ASIN360_FIELDS: Asin360Field[] = [
    { id: 'sales_quantity', label: '销量', group: '常用', kind: 'int' },
    { id: 'sales_amount', label: '销售额', group: '常用', kind: 'sales' },
    { id: 'avg_price', label: '销售均价', group: '常用', kind: 'price' },
    { id: 'cvr', label: 'CVR', group: '常用', kind: 'pct' },
    { id: 'ad_cvr', label: '广告CVR', group: '常用', kind: 'pct' },
    { id: 'natural_cvr', label: '自然CVR', group: '常用', kind: 'pct' },
    { id: 'cpc', label: 'CPC', group: '常用', kind: 'price' },
    { id: 'ctr', label: 'CTR', group: '常用', kind: 'pct' },
    { id: 'acoas', label: 'ACoAS', group: '常用', kind: 'pct' },
    { id: 'ad_order_share', label: '广告订单量占比', group: '常用', kind: 'pct' },
    { id: 'order_quantity', label: '订单量', group: '销售', kind: 'int' },
    { id: 'sessions', label: 'Sessions', group: '销售', kind: 'int' },
    { id: 'page_views', label: '页面浏览量', group: '销售', kind: 'int' },
    { id: 'quantity_cvr', label: '销量CVR', group: '销售', kind: 'pct' },
    { id: 'ad_spend', label: '广告花费', group: '广告', kind: 'money' },
    { id: 'ad_sales', label: '广告销售额', group: '广告', kind: 'money' },
    { id: 'ad_orders', label: '广告订单量', group: '广告', kind: 'int' },
    { id: 'impressions', label: '展示', group: '广告', kind: 'int' },
    { id: 'clicks', label: '点击', group: '广告', kind: 'int' },
    { id: 'acos', label: 'ACOS', group: '广告', kind: 'pct' },
    { id: 'asoas', label: 'ASoAS', group: '广告', kind: 'pct' },
    { id: 'roas', label: 'ROAS', group: '广告', kind: 'price' },
    { id: 'natural_clicks', label: '自然点击量', group: '广告', kind: 'int' },
    { id: 'natural_orders', label: '自然订单量', group: '广告', kind: 'int' },
    { id: 'sp_spend', label: 'SP广告费', group: '广告', kind: 'money' },
    { id: 'sp_sales', label: 'SP广告销售额', group: '广告', kind: 'money' },
    { id: 'sd_spend', label: 'SD广告费', group: '广告', kind: 'money' },
    { id: 'sd_sales', label: 'SD广告销售额', group: '广告', kind: 'money' },
    { id: 'sb_spend', label: 'SB广告费', group: '广告', kind: 'money' },
    { id: 'sb_sales', label: 'SB广告销售额', group: '广告', kind: 'money' },
    { id: 'sbv_spend', label: 'SBV广告费', group: '广告', kind: 'money' },
    { id: 'sbv_sales', label: 'SBV广告销售额', group: '广告', kind: 'money' },
    { id: 'gross_profit', label: '毛利额', group: '利润', kind: 'sales' },
    { id: 'gross_margin', label: '毛利率', group: '利润', kind: 'pct' },
    { id: 'refund_cost', label: '退款金额', group: '利润', kind: 'money' },
    { id: 'first_mile_cost', label: '头程费用', group: '利润', kind: 'money' },
    { id: 'fba_fee', label: 'FBA费用', group: '利润', kind: 'money' },
    { id: 'storage_fee', label: '仓储费用', group: '利润', kind: 'money' },
    { id: 'procurement_cost', label: '采购费用', group: '利润', kind: 'money' },
    { id: 'platform_commission', label: '佣金费用', group: '利润', kind: 'money' },
    { id: 'fba_sellable_qty', label: 'FBA可售', group: '库存评价', kind: 'int' },
    { id: 'rating', label: '评分', group: '库存评价', kind: 'rating' },
    { id: 'review_count', label: '评论数', group: '库存评价', kind: 'int' },
];

export const DEFAULT_ASIN360_FIELDS: Asin360FieldId[] = [
    'sales_quantity', 'sales_amount', 'avg_price', 'cvr', 'ad_cvr', 'natural_cvr',
    'cpc', 'ctr', 'acoas', 'ad_order_share',
];

const FIELD_IDS = new Set(ASIN360_FIELDS.map(field => field.id));
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const blank = (value?: string) => {
    const text = String(value ?? '').trim();
    return !text || ['-', '—', 'Unknown', '__UNASSIGNED__', '未知', '未分配'].includes(text);
};
const num = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};
const divide = (a: number, b: number) => b ? a / b : null;

export type Asin360Child = {
    asin: string;
    name: string;
    sku?: string;
    msku?: string;
    sales: number;
};

export type Asin360Parent = {
    id: string;
    country: string;
    shop: string;
    sid?: string;
    parent: string;
    name: string;
    sales: number;
    children: Asin360Child[];
    search: string;
};

export type Asin360Day = {
    date: string;
    weekday: string;
    sales_quantity: number;
    sales_amount: number;
    order_quantity: number | null;
    sessions: number;
    page_views: number | null;
    ad_spend: number;
    ad_sales: number;
    ad_orders: number;
    impressions: number;
    clicks: number;
    natural_clicks: number;
    natural_orders: number;
    gross_profit: number;
    refund_cost: number;
    first_mile_cost: number;
    fba_fee: number;
    storage_fee: number;
    procurement_cost: number;
    platform_commission: number;
    fba_sellable_qty: number;
    rating: number | null;
    review_count: number;
    sp_spend: number;
    sp_sales: number;
    sd_spend: number;
    sd_sales: number;
    sb_spend: number;
    sb_sales: number;
    sbv_spend: number;
    sbv_sales: number;
    trafficReady: boolean;
    adsReady: boolean;
    ordersReady: boolean;
};

export function asin360Weekday(date: string) {
    const [year, month, day] = date.split('-').map(Number);
    return WEEKDAYS[new Date(year, month - 1, day).getDay()] || '';
}

export function isAsin360Daily(rows: DataRow[], grain?: string) {
    if (grain === 'day') return rows.length > 0;
    return rows.length > 0 && rows.every(row => row.granularity === 'day');
}

export function readAsin360Columns(raw: string | null | undefined): Asin360FieldId[] {
    try {
        const parsed = JSON.parse(raw || 'null');
        if (!Array.isArray(parsed)) return [...DEFAULT_ASIN360_FIELDS];
        const next = parsed.filter((id): id is Asin360FieldId => FIELD_IDS.has(id));
        return next.length ? [...new Set(next)] : [...DEFAULT_ASIN360_FIELDS];
    } catch {
        return [...DEFAULT_ASIN360_FIELDS];
    }
}

export function asin360Parents(rows: DataRow[]): Asin360Parent[] {
    const parents = new Map<string, Asin360Parent>();
    const children = new Map<string, Map<string, Asin360Child>>();
    for (const row of rows) {
        if (blank(row.child_asin)) continue;
        const parentAsin = blank(row.parent_asin) ? row.child_asin : row.parent_asin.trim();
        const id = JSON.stringify([row.country, row.shop_name, row.sid || '', parentAsin]);
        let parent = parents.get(id);
        if (!parent) {
            parent = {
                id, country: row.country, shop: row.shop_name, sid: row.sid, parent: parentAsin,
                name: row.product_name || parentAsin, sales: 0, children: [], search: '',
            };
            parents.set(id, parent);
            children.set(id, new Map());
        }
        parent.sales += num(row.sales_amount);
        const bag = children.get(id)!;
        const child = bag.get(row.child_asin) || {
            asin: row.child_asin, name: row.product_name || row.child_asin, sku: row.sku, msku: row.msku, sales: 0,
        };
        child.sales += num(row.sales_amount);
        if (row.product_name) child.name = row.product_name;
        if (row.sku) child.sku = row.sku;
        if (row.msku) child.msku = row.msku;
        bag.set(row.child_asin, child);
    }
    return [...parents.values()].map(parent => {
        parent.children = [...(children.get(parent.id)?.values() || [])].sort((a, b) => b.sales - a.sales || a.asin.localeCompare(b.asin));
        parent.name = parent.children[0]?.name || parent.name;
        parent.search = [parent.parent, parent.name, parent.shop, parent.country,
            ...parent.children.flatMap(child => [child.asin, child.name, child.sku, child.msku])].join(' ').toLowerCase();
        return parent;
    }).sort((a, b) => b.sales - a.sales || a.parent.localeCompare(b.parent));
}

export function filterAsin360Parents(parents: Asin360Parent[], query: string) {
    const needle = query.trim().toLowerCase();
    if (!needle) return parents;
    return parents.filter(parent => parent.search.includes(needle));
}

export function pickAsin360Hit(parents: Asin360Parent[], query: string) {
    const needle = query.trim().toUpperCase();
    if (!needle) return null;
    const childHits = parents.flatMap(parent => parent.children
        .filter(child => child.asin.toUpperCase() === needle)
        .map(child => ({ parent, child: child.asin })));
    if (childHits.length === 1) return childHits[0];
    const parentHits = parents.filter(parent => parent.parent.toUpperCase() === needle);
    if (parentHits.length === 1) return { parent: parentHits[0], child: '' };
    return null;
}

export function selectAsin360Rows(rows: DataRow[], parent: Asin360Parent, child = '') {
    return rows.filter(row =>
        row.country === parent.country && row.shop_name === parent.shop &&
        String(row.sid || '') === String(parent.sid || '') &&
        (blank(row.parent_asin) ? row.child_asin : row.parent_asin) === parent.parent &&
        (!child || row.child_asin === child));
}

const trafficOk = (row: DataRow) =>
    row.sessions_status !== 'pending' && row.sessions_status !== 'missing' && !row.traffic_conflict &&
    Number.isFinite(row.sessions) && (row.sessions > 0 || (row.sessions === 0 && row.sessions_status === 'reported' && !row.sales_quantity && !(row.order_quantity || 0)));

function emptyDay(date: string): Asin360Day {
    return {
        date, weekday: asin360Weekday(date),
        sales_quantity: 0, sales_amount: 0, order_quantity: 0, sessions: 0, page_views: 0,
        ad_spend: 0, ad_sales: 0, ad_orders: 0, impressions: 0, clicks: 0,
        natural_clicks: 0, natural_orders: 0, gross_profit: 0, refund_cost: 0,
        first_mile_cost: 0, fba_fee: 0, storage_fee: 0, procurement_cost: 0, platform_commission: 0,
        fba_sellable_qty: 0, rating: null, review_count: 0,
        sp_spend: 0, sp_sales: 0, sd_spend: 0, sd_sales: 0, sb_spend: 0, sb_sales: 0, sbv_spend: 0, sbv_sales: 0,
        trafficReady: true, adsReady: true, ordersReady: true,
    };
}

function addRow(day: Asin360Day, row: DataRow, rating: { weighted: number; weight: number; plain: number; count: number }) {
    day.sales_quantity += num(row.sales_quantity);
    day.sales_amount += num(row.sales_amount);
    day.gross_profit += num(row.gross_profit);
    day.refund_cost += Math.abs(num(row.refund_cost));
    day.first_mile_cost += num(row.first_mile_cost);
    day.fba_fee += num(row.fba_fee);
    day.storage_fee += num(row.storage_fee);
    day.procurement_cost += num(row.procurement_cost);
    day.platform_commission += num(row.platform_commission);
    day.ad_spend += num(row.ad_spend);
    day.ad_sales += num(row.ad_sales);
    day.ad_orders += num(row.ad_orders);
    day.impressions += num(row.impressions);
    day.clicks += num(row.clicks);
    day.natural_clicks += Math.max(0, num(row.natural_clicks));
    day.natural_orders += num(row.natural_orders);
    day.sp_spend += num(row.sp_spend);
    day.sp_sales += num(row.sp_sales);
    day.sd_spend += num(row.sd_spend);
    day.sd_sales += num(row.sd_sales);
    day.sb_spend += num(row.sb_spend);
    day.sb_sales += num(row.sb_sales);
    day.sbv_spend += num(row.sbv_spend);
    day.sbv_sales += num(row.sbv_sales);
    day.fba_sellable_qty += num(row.fba_sellable_qty);
    day.review_count = Math.max(day.review_count, num(row.review_count));
    if (row.order_quantity == null) {
        day.ordersReady = false;
        day.order_quantity = null;
    } else if (day.order_quantity != null) day.order_quantity += num(row.order_quantity);
    if (row.page_views == null) day.page_views = day.page_views == null ? null : day.page_views;
    else day.page_views = (day.page_views || 0) + num(row.page_views);
    if (row.sessions_status !== 'cost_only') {
        day.sessions += num(row.sessions);
        day.trafficReady &&= trafficOk(row);
    }
    day.adsReady &&= !row.ads_missing;
    if (row.rating > 0) {
        const weight = Math.max(num(row.sales_quantity), 0);
        rating.weighted += row.rating * (weight || 1);
        rating.weight += weight || 1;
        rating.plain += row.rating;
        rating.count += 1;
    }
}

function finishDay(day: Asin360Day, rating: { weighted: number; weight: number }) {
    day.rating = rating.weight ? rating.weighted / rating.weight : null;
    return day;
}

export function buildAsin360Days(rows: DataRow[]) {
    const groups = new Map<string, { day: Asin360Day; rating: { weighted: number; weight: number; plain: number; count: number } }>();
    for (const row of rows) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
        let group = groups.get(row.date);
        if (!group) {
            group = { day: emptyDay(row.date), rating: { weighted: 0, weight: 0, plain: 0, count: 0 } };
            groups.set(row.date, group);
        }
        addRow(group.day, row, group.rating);
    }
    const days = [...groups.values()]
        .map(({ day, rating }) => finishDay(day, rating))
        .sort((a, b) => b.date.localeCompare(a.date));
    const total = emptyDay('');
    total.weekday = '';
    total.trafficReady = days.length > 0;
    total.adsReady = days.length > 0;
    total.ordersReady = days.length > 0;
    total.order_quantity = 0;
    total.page_views = 0;
    const rating = { weighted: 0, weight: 0, plain: 0, count: 0 };
    for (const day of days) {
        total.sales_quantity += day.sales_quantity;
        total.sales_amount += day.sales_amount;
        total.gross_profit += day.gross_profit;
        total.refund_cost += day.refund_cost;
        total.first_mile_cost += day.first_mile_cost;
        total.fba_fee += day.fba_fee;
        total.storage_fee += day.storage_fee;
        total.procurement_cost += day.procurement_cost;
        total.platform_commission += day.platform_commission;
        total.ad_spend += day.ad_spend;
        total.ad_sales += day.ad_sales;
        total.ad_orders += day.ad_orders;
        total.impressions += day.impressions;
        total.clicks += day.clicks;
        total.natural_clicks += day.natural_clicks;
        total.natural_orders += day.natural_orders;
        total.sp_spend += day.sp_spend;
        total.sp_sales += day.sp_sales;
        total.sd_spend += day.sd_spend;
        total.sd_sales += day.sd_sales;
        total.sb_spend += day.sb_spend;
        total.sb_sales += day.sb_sales;
        total.sbv_spend += day.sbv_spend;
        total.sbv_sales += day.sbv_sales;
        total.sessions += day.sessions;
        if (day.order_quantity == null) {
            total.ordersReady = false;
            total.order_quantity = null;
        } else if (total.order_quantity != null) total.order_quantity += day.order_quantity;
        if (day.page_views == null) total.page_views = null;
        else if (total.page_views != null) total.page_views += day.page_views;
        total.trafficReady &&= day.trafficReady;
        total.adsReady &&= day.adsReady;
        total.ordersReady &&= day.ordersReady;
        if (day.rating != null) {
            const weight = Math.max(day.sales_quantity, 1);
            rating.weighted += day.rating * weight;
            rating.weight += weight;
        }
    }
    const last = days[0];
    total.fba_sellable_qty = last?.fba_sellable_qty || 0;
    total.review_count = last?.review_count || 0;
    total.rating = rating.weight ? rating.weighted / rating.weight : last?.rating ?? null;
    return { days, total };
}

export function asin360Value(day: Asin360Day, field: Asin360FieldId): number | null {
    switch (field) {
        case 'avg_price': return divide(day.sales_amount, day.sales_quantity);
        case 'cvr': return day.trafficReady && day.ordersReady && day.order_quantity != null ? divide(day.order_quantity, day.sessions) : null;
        case 'quantity_cvr': return day.trafficReady ? divide(day.sales_quantity, day.sessions) : null;
        case 'ad_cvr': return day.adsReady ? divide(day.ad_orders, day.clicks) : null;
        case 'natural_cvr': return day.trafficReady ? divide(day.natural_orders, day.natural_clicks) : null;
        case 'cpc': return day.adsReady ? divide(day.ad_spend, day.clicks) : null;
        case 'ctr': return day.adsReady ? divide(day.clicks, day.impressions) : null;
        case 'acoas': return divide(day.ad_spend, day.sales_amount);
        case 'ad_order_share': return day.ordersReady && day.order_quantity != null ? divide(day.ad_orders, day.order_quantity) : null;
        case 'acos': return day.adsReady ? divide(day.ad_spend, day.ad_sales) : null;
        case 'asoas': return divide(day.ad_sales, day.sales_amount);
        case 'roas': return day.adsReady ? divide(day.ad_sales, day.ad_spend) : null;
        case 'gross_margin': return divide(day.gross_profit, day.sales_amount);
        case 'sessions': return day.trafficReady ? day.sessions : null;
        case 'page_views': return day.trafficReady ? day.page_views : null;
        case 'order_quantity': return day.ordersReady ? day.order_quantity : null;
        case 'natural_clicks': return day.trafficReady ? day.natural_clicks : null;
        case 'natural_orders': return day.natural_orders;
        case 'rating': return day.rating;
        default: return day[field];
    }
}
